// Buttons under a Table: each runs its own script on the rows, and what the
// script changed is applied at once, as one undo step.

import { runRowsScript } from './integrations.js'
import { applyRowDiff, diffRows } from './rowDiff.js'

export const newTableButton = () => ({ id: crypto.randomUUID(), label: '', script: '' })

/** The buttons a table shows: only those with a script, as Pull shows only
 *  once it has one. */
export const runnableButtons = (buttons) => (buttons ?? []).filter((button) => button.script?.trim())

/**
 * Runs a button's script on a copy of the rows and resolves to
 *   { rows, added, changed, removed }
 * where rows is what the table becomes. A row the script left as it was is
 * the table's own object, so undo and the cells on screen keep track of it.
 */
export async function runTableButton(script, rows, makeClient) {
    const proposed = await runRowsScript(script, rows, makeClient)
    const changes = diffRows(rows, proposed)
    const counts = { added: 0, changed: 0, removed: 0 }
    for (const change of changes) {
        if (change.type === 'add') counts.added++
        else if (change.type === 'change') counts.changed++
        else if (change.type === 'remove') counts.removed++
    }
    const taken = new Set(changes.filter((change) => change.type !== 'same'))
    return { rows: applyRowDiff(changes, taken), ...counts }
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

/** What a press did, in words: "Added 1 row, changed 3 rows" or "No rows changed". */
export function describeButtonResult({ added, changed, removed }) {
    const parts = []
    if (added) parts.push(`added ${plural(added, 'row')}`)
    if (changed) parts.push(`changed ${plural(changed, 'row')}`)
    if (removed) parts.push(`removed ${plural(removed, 'row')}`)
    if (!parts.length) return 'No rows changed'
    const text = parts.join(', ')
    return text[0].toUpperCase() + text.slice(1)
}
