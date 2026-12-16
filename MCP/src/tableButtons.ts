import { CodecError } from './lines/inline'
import { type TableButton, type TableDocument } from './tableDoc'

/**
 * Adding, changing, removing and ordering the buttons under a Table page, as
 * the Buttons section of Configure Table does (Table.svelte addTableButton,
 * moveTableButton, deleteTableButton). The app shows a button only once it has
 * a script (helpers/tableButtons.js runnableButtons).
 */

export type ButtonEdit = {
  update?: { button: string; label?: string; script?: string }[]
  remove?: string[]
  add?: { label: string; script?: string; before?: string }[]
  order?: string[]
}

const buttonsOf = (doc: TableDocument) => doc.buttons ?? []

function checkLabel(label: string): string {
  const clean = label.trim()
  if (!clean) throw new CodecError("A button label can't be empty")
  if (/[\r\n]/.test(clean)) throw new CodecError('A button label is one line')
  return clean
}

const describeButtons = (doc: TableDocument) => {
  const held = buttonsOf(doc)
  return held.length ? held.map((b) => `${b.id} (${b.label || 'no label'})`).join(', ') : 'no buttons yet'
}

/** The button with this id, or a refusal naming the ones there are. */
export function findButton(doc: TableDocument, id: string): TableButton {
  const button = buttonsOf(doc).find((b) => b.id === id)
  if (!button) throw new CodecError(`No button with id ${id}. This table has: ${describeButtons(doc)}`)
  return button
}

/**
 * Applies one batch to the document in place: updates first, then removals,
 * then new buttons, then the order. `update`, `remove` and `before` name
 * buttons by the id get_table_config shows. `order` names them as the batch
 * leaves them, and cannot be given alongside `add`, whose ids are minted here.
 */
export function editButtons(
  doc: TableDocument,
  edit: ButtonEdit,
  newId: () => string = () => crypto.randomUUID(),
): { buttons: { id: string; label: string }[]; added: string[]; removed: string[] } {
  const update = edit.update ?? []
  const remove = [...new Set(edit.remove ?? [])]
  const add = edit.add ?? []
  if (!update.length && !remove.length && !add.length && !edit.order) {
    throw new CodecError('Nothing to change: pass update, remove, add or order')
  }

  // Worked out on a copy, so a batch that fails half way changes nothing.
  const next: TableButton[] = JSON.parse(JSON.stringify(buttonsOf(doc)))
  const find = (id: string) => {
    const button = next.find((b) => b.id === id)
    if (!button) throw new CodecError(`No button with id ${id}. This table has: ${describeButtons(doc)}`)
    return button
  }

  for (const { button: id, label, script } of update) {
    const button = find(id)
    if (label !== undefined) button.label = checkLabel(label)
    if (script !== undefined) button.script = script
  }

  const removed: string[] = []
  for (const id of remove) {
    find(id)
    next.splice(next.findIndex((b) => b.id === id), 1)
    removed.push(id)
  }

  if (edit.order && add.length) {
    throw new CodecError(
      'order cannot name a button added in the same batch, because its id is given here and this batch is refused whole. Place a new button with before, or add it first and order in a second call.',
    )
  }

  const added: string[] = []
  for (const { label, script, before } of add) {
    const button: TableButton = { id: newId(), label: checkLabel(label), script: script ?? '' }
    const at = before === undefined ? next.length : next.indexOf(find(before))
    next.splice(at, 0, button)
    added.push(button.id)
  }

  if (edit.order) {
    const ids = next.map((b) => b.id)
    const same = edit.order.length === ids.length && new Set(edit.order).size === ids.length && edit.order.every((id) => ids.includes(id))
    if (!same) throw new CodecError(`order has to list every button exactly once. After this change the buttons are: ${ids.join(', ') || 'none'}`)
    next.sort((a, b) => edit.order!.indexOf(a.id) - edit.order!.indexOf(b.id))
  }

  doc.buttons = next
  return { buttons: next.map((b) => ({ id: b.id, label: b.label })), added, removed }
}

/** The rows a press leaves, as the app keeps them: a table left with no rows
 *  gets one empty row to type in, as deleting its last row does
 *  (Table.svelte applyButtonRows). */
export function rowsAfterPress(doc: TableDocument, rows: Record<string, string>[]): Record<string, string>[] {
  if (rows.length) return rows
  return [Object.fromEntries(doc.columns.filter((c) => c.type !== 'Computed').map((c) => [c.name, '']))]
}
