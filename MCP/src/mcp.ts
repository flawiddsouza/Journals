import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { registerDocTools } from './docTools'
import { registerFileTools } from './fileTools'
import { registerHistoryTools } from './historyTools'
import { registerIntegrationTools } from './integrationTools'
import { evaluateScript, runButtonScript, type ScriptTarget } from './evaluate'
import { countRowChanges } from './rowKinds'
import { editButtons, findButton, rowsAfterPress } from './tableButtons'
import { registerMiniAppTools } from './miniAppTools'
import { SCOPES } from './oauth'
import { registerPageTools } from './pageTools'
import { registerTableRowTools } from './tableRowTools'
import {
  chooseSample,
  profileColumn,
  startupHint,
  type TableDocument,
} from './tableDoc'
import { WIDGET_OPTIONS, editWidgets } from './tableStats'
import {
  ToolError,
  assertWritable,
  loadTable,
  mutates,
  pageSchema,
  readOnly,
  revisionSchema,
  run,
  savePage,
  writeDenied,
} from './toolkit'

/**
 * The MCP server. The Table script tools are registered here; the rest live in
 * pageTools.ts, tableRowTools.ts, docTools.ts, miniAppTools.ts, historyTools.ts and fileTools.ts.
 * Conventions follow streaks-and-todo/src/mcp.ts: snake_case names, zod
 * schemas, annotation hints.
 */

const TARGETS = [
  'computed',
  'total',
  'colStyle',
  'rowStyle',
  'startup',
  'pull',
  'button',
  'customFns',
  'statsWidget',
] as const

/**
 * Runtime contracts, quoted from Table.svelte:1468-1505 and
 * TableStats.svelte:39-41 rather than paraphrased. They are what the in-app
 * panel already tells a model, and they are the authoritative description of
 * each field's arity and return value.
 */
const CONTRACTS: Record<ScriptTarget, string> = {
  computed:
    "Runs as new Function('items','rowIndex','item','columnName', customFunctions + code), once per visible cell. Return the computed display value as a string, number or HTML. Read-only; no DOM access. Reach other columns via item['Other Column Name']; computed columns resolve to their computed value when read, so one computed column can build on another.",
  total:
    "Runs as new Function('items','rowIndex','item','columnName', customFunctions + code) with rowIndex and item both null. items is enriched, so each row already carries its computed column values. Iterate items and read row['ColName']. Return the footer content.",
  colStyle:
    "Runs as new Function('items','rowIndex','item','columnName', customFunctions + code), once per visible cell. item is enriched. The cell value is item[columnName]. Return an inline CSS string, for example 'color: red; font-weight: bold'.",
  rowStyle:
    "Runs as new Function('items','rowIndex','item', customFunctions + code), once per visible row. Note there is no columnName parameter. item is enriched. Return an inline CSS string.",
  startup:
    "Runs once on load as new Function('rows', code). Mutate the rows array to add, update or remove rows. Return nothing. No network access. The app saves the rows back when the script changed them, so a mutation persists and opening the page is enough to move its revision on.",
  pull:
    "Runs when the person presses Pull in the app, as an async function (rows, integration), so await works. rows is a copy of the table's rows: mutate it to add, update or remove rows, and return nothing. integration(name) is a client for a service the person saved under Integrations, with get(path), delete(path), post(path, body), put(path, body) and patch(path, body); path is relative to the integration's base address, or a full address under it such as a pagination link. Each resolves to { status, ok, headers, body, text(), json(), arrayBuffer(), blob() }, where body is the text, and throws on a non-2xx status. A request body may be a string, bytes (an ArrayBuffer, a typed array, a Blob or a File) or an object, which is sent as JSON. The integration adds its own secret headers. The app shows the diff of rows and saves only what the person keeps, so skip rows already in the table rather than adding them again. A dry run here only compiles it.",
  button:
    "A button under the table, made with edit_table_buttons. Runs when the person presses it, as an async function (rows, integration), so await works, with the same rows and integration(name) as a pull script. The script decides which rows to fill or update: mutate rows in place and return nothing. What it changes is applied at once, with no review, as one step the person can undo, so leave rows it should not touch as they are. A dry run here runs it on a copy and reports how many rows it would add, change and remove, except a script that calls integrations, which only compiles here. press_table_button presses it. Here it runs as plain JavaScript, so one that uses a browser feature such as fetch or setTimeout runs only when the person presses it in the app.",
  customFns:
    'Prepended to every computed, total, colStyle and rowStyle expression on the page. Define pure helpers only, no side effects on load. Note it is NOT prepended to stats widget expressions.',
  statsWidget:
    "Runs as new Function('items', expression) with enriched items, so each row carries its computed column values. customFunctions is NOT in scope here, unlike every other target, though computed columns it feeds still use them. A 'stat' widget returns a scalar; 'bar', 'line' and 'pie' return { labels: string[], values: number[] }.",
}

const CELL_HTML_NOTE =
  "Table cell values are HTML strings, not plain values. Derive text with String(v ?? '').replace(/<[^>]*>/g, '').trim() before comparing or parsing."

const targetSchema = z.enum(TARGETS).describe('Which script field. contracts in get_table_config describes each')
const columnSchema = z
  .string()
  .optional()
  .describe("Column name, required for computed, total and colStyle; ignored otherwise")
/** The widths the app offers, from the one list tableStats.ts keeps. */
const colSpanSchema = z.literal([...WIDGET_OPTIONS.colSpan])

const widgetSchema = z
  .string()
  .optional()
  .describe('Stats widget id from get_table_config, required to save a statsWidget. A dry run may leave it out, to check a candidate for a widget edit_table_stats has not made yet')

function resolveTarget(
  doc: TableDocument,
  target: ScriptTarget,
  column: string | undefined,
  widgetId: string | undefined,
  forWrite = true,
): { columnName: string | null; current: string } {
  if (target === 'rowStyle') return { columnName: null, current: doc.rowStyle ?? '' }
  if (target === 'startup') return { columnName: null, current: doc.startupScript ?? '' }
  if (target === 'pull') return { columnName: null, current: doc.pullScript ?? '' }
  if (target === 'customFns') return { columnName: null, current: doc.customFunctions ?? '' }
  if (target === 'button') {
    // A dry run needs no button, so a script can be checked before one exists.
    if (!forWrite) return { columnName: null, current: '' }
    throw new ToolError("A button's script is saved with edit_table_buttons, which also gives it a label and a place.")
  }

  if (target === 'statsWidget') {
    // The expression is called with items alone, so a dry run needs no widget:
    // a candidate can be checked before edit_table_stats makes one to hold it.
    if (!widgetId) {
      if (!forWrite) return { columnName: null, current: '' }
      throw new ToolError('Saving a statsWidget needs a widgetId, from get_table_config. Make the widget with edit_table_stats first.')
    }
    const widget = doc.stats?.widgets?.find((w) => w.id === widgetId)
    if (!widget) throw new ToolError(`No stats widget with id ${widgetId}. This table has: ${doc.stats?.widgets?.map((w) => `${w.id} (${w.title})`).join(', ') || 'no widgets yet'}`)
    return { columnName: null, current: widget.expression ?? '' }
  }

  if (!column) throw new ToolError(`${target} needs a column`)
  const found = doc.columns.find((c) => c.name === column)
  if (!found) {
    throw new ToolError(
      `No column named ${column}. This page has: ${doc.columns.map((c) => c.name).join(', ')}`,
    )
  }
  if (target === 'computed') return { columnName: column, current: found.expression ?? '' }
  if (target === 'colStyle') return { columnName: column, current: found.style ?? '' }
  return { columnName: column, current: doc.totals?.[column] ?? '' }
}

/** Applies a script to the document in place. */
function applyScript(
  doc: TableDocument,
  target: ScriptTarget,
  code: string,
  column: string | undefined,
  widgetId: string | undefined,
): void {
  if (target === 'rowStyle') return void (doc.rowStyle = code)
  if (target === 'startup') return void (doc.startupScript = code)
  if (target === 'pull') return void (doc.pullScript = code)
  if (target === 'customFns') return void (doc.customFunctions = code)
  if (target === 'button') throw new ToolError("A button's script is saved with edit_table_buttons")
  if (target === 'statsWidget') {
    const widget = doc.stats?.widgets?.find((w) => w.id === widgetId)
    if (!widget) throw new ToolError(`No stats widget with id ${widgetId}`)
    widget.expression = code
    return
  }
  const found = doc.columns.find((c) => c.name === column)
  if (!found) throw new ToolError(`No column named ${column}`)
  if (target === 'computed') {
    found.expression = code
    // A column only computes once its type says so (Table.svelte:1670).
    found.type = 'Computed'
    return
  }
  if (target === 'colStyle') return void (found.style = code)
  doc.totals = { ...(doc.totals ?? {}), [column!]: code }
}

/** Every target whose code has customFunctions prepended, so a customFns edit
 *  can be checked against everything it feeds. */
function dependentsOf(doc: TableDocument): {
  target: ScriptTarget
  column: string | null
  code: string
}[] {
  const out: { target: ScriptTarget; column: string | null; code: string }[] = []
  for (const column of doc.columns) {
    if (column.expression) out.push({ target: 'computed', column: column.name, code: column.expression })
    if (column.style) out.push({ target: 'colStyle', column: column.name, code: column.style })
  }
  for (const [name, code] of Object.entries(doc.totals ?? {})) {
    if (code) out.push({ target: 'total', column: name, code })
  }
  if (doc.rowStyle) out.push({ target: 'rowStyle', column: null, code: doc.rowStyle })
  return out
}

// Tool output numbers rows from 1, as get_table_rows and the app do. Inside a
// script rowIndex counts from 0, so it is that number - 1. A message about the
// whole script, not one row, has no row.
const ROW_NOTE = 'Rows are numbered from 1, as get_table_rows numbers them; inside a script, rowIndex is that number - 1.'
const rowOf = (rowIndex: number) => (rowIndex >= 0 ? rowIndex + 1 : null)
const withRow = <T extends { rowIndex: number }>({ rowIndex, ...rest }: T) => ({ row: rowOf(rowIndex), ...rest })

function buildServer(username: string, scopes: string[], origin: string) {
  const server = new McpServer(
    { name: 'journals', version: '0.1.0' },
    {
      instructions: [
        'Reads and edits pages in a Journals notebook. Find a page id with search_pages, by name or by what the page says, or with list_pages narrowed by type, section or name. Which tools apply depends on the page type reported. create_page makes a new page in a section from list_sections; rename_page, move_page and delete_page manage it, and a deleted page goes to the recycle bin.',
        'FlatPage, FlatPageV2 and TaskList: get_page shows the page as numbered lines, edit_page replaces or inserts lines.',
        'Files and images on any page: create_file_upload mints a link to send a file to, and its response carries the markup to insert; list_page_files and create_file_download read them back.',
        'MiniApp: get_mini_app, then set_mini_app_files for the code and set_mini_app_data for what the app has stored.',
        'Table: get_table_rows reads the data, edit_table_rows changes it, edit_table_columns shapes the columns, edit_table_stats the stat cards and charts, and edit_table_buttons the buttons under the table, which press_table_button presses. For the JavaScript behind a table, get_table_config shows every script on the page plus per-column profiles. Always evaluate_table_script before set_table_script: it runs the candidate against the real rows and reports both the output and the cost, which is the only way to catch an expression that is correct but degrades the page.',
        'Integrations are saved services that pull scripts and Mini Apps call by name: list_integrations, create_integration, update_integration and delete_integration manage them, call_integration shows what a service answers, and revoke_integration_grant takes one away from a Mini App.',
        'Every save needs the revision from the matching get tool and is refused if the page changed since, in the app or anywhere else, so read again after a refusal. Each save writes a page history entry: get_page_history shows what a save changed, and restore_page_history puts an earlier version back.',
        CELL_HTML_NOTE,
      ].join(' '),
    },
  )

  const canWrite = scopes.includes(SCOPES.write)

  server.registerTool(
    'get_table_config',
    {
      title: 'Read a table\'s scripts and column profiles',
      description: [
        'The whole logic graph for one Table page: every column with its type, expression and style, plus totals, rowStyle, startupScript, pullScript, buttons (each with its id, label and script), customFunctions and stats widgets.',
        'Also returns a profile per column (distinct counts, inferred kind, how many values fail to parse) and a deliberately chosen sample of rows, including the empty, longest and unparseable ones.',
        'It returns a sample, not the data: use get_table_rows to read rows. For writing a script the profile answers more than the rows would.',
        'contracts says, per script target, how the app calls the script and what it has to return. Read it before writing one.',
        ROW_NOTE,
        CELL_HTML_NOTE,
      ].join(' '),
      inputSchema: z.object({ page: pageSchema }),
      annotations: readOnly,
    },
    async ({ page }) =>
      run(async () => {
        const { info, doc, revision } = await loadTable(username, page)
        const profiles = doc.columns.map((c) => profileColumn(c, doc.items))
        return {
          page: { id: info.id, name: info.name },
          revision,
          rowCount: doc.items.length,
          columns: doc.columns,
          totals: doc.totals ?? {},
          widths: doc.widths ?? {},
          rowStyle: doc.rowStyle ?? '',
          startupScript: doc.startupScript ?? '',
          pullScript: doc.pullScript ?? '',
          buttons: doc.buttons ?? [],
          customFunctions: doc.customFunctions ?? '',
          note: doc.note ?? '',
          statsWidgets: doc.stats?.widgets ?? [],
          profiles,
          sample: chooseSample(doc.columns, doc.items, profiles).map(withRow),
          contracts: CONTRACTS,
        }
      }),
  )

  server.registerTool(
    'evaluate_table_script',
    {
      title: 'Dry run a script against the real rows',
      description: [
        'Compiles a candidate script and runs it over the page\'s actual rows. Saves nothing.',
        'Reports what it produced (distinct outputs with counts, a row sample, every error with its row) and what it cost (wall time, dependency entries registered, and whether per-row cost grows with rowIndex).',
        'That last flag is the point: an expression like items.slice(0, rowIndex).reduce(...) returns correct numbers while registering O(n squared) dependency entries, which degrades the page as you scroll. Nothing in the app surfaces this.',
        'Run this before every set_table_script. How each target is called and what it has to return is under contracts in get_table_config.',
        ROW_NOTE + ' An error about the whole script has row null.',
      ].join(' '),
      inputSchema: z.object({
        page: pageSchema,
        target: targetSchema,
        code: z.string().describe('The full candidate script, not a diff'),
        column: columnSchema,
        widgetId: widgetSchema,
        rows: z
          .array(z.number().int())
          .optional()
          .describe('Specific rows to report individually, numbered from 1 as get_table_rows numbers them'),
      }),
      annotations: readOnly,
    },
    async ({ page, target, code, column, widgetId, rows }) =>
      run(async () => {
        const { doc } = await loadTable(username, page)
        resolveTarget(doc, target, column, widgetId, false)
        const result = evaluateScript(doc, target, code, column ?? null, { rows: rows?.map((row) => row - 1) })
        return { ...result, errors: result.errors.map(withRow), sample: result.sample.map(withRow) }
      }),
  )

  server.registerTool(
    'set_table_script',
    {
      title: 'Save a script to a table',
      description: [
        'Writes one script field to the page. Evaluates it first and refuses if it does not compile or throws on every row, unless force is set.',
        'When target is customFns, re-evaluates every computed column, total, column style and row style on the page, because those all have customFunctions prepended. Renaming a helper otherwise breaks other cells silently.',
        'Pass the revision from get_table_config. A stale revision is rejected so a browser edit cannot be clobbered.',
        'Each save writes a page history entry, so the change is undoable from the app.',
      ].join(' '),
      inputSchema: z.object({
        page: pageSchema,
        target: targetSchema,
        code: z.string().describe('The full replacement script, not a diff'),
        revision: revisionSchema,
        column: columnSchema,
        widgetId: widgetSchema,
        force: z
          .boolean()
          .optional()
          .describe(
            'Save even though the script fails to compile, throws on every row, or breaks a dependent. Does not bypass the revision check, and does not allow a script that times out.',
          ),
      }),
      annotations: mutates,
    },
    async ({ page, target, code, revision, column, widgetId, force }) => {
      if (!canWrite) return writeDenied
      return run(async () => {
        const loaded = await loadTable(username, page)
        assertWritable(loaded, revision, startupHint(loaded.doc))
        const { doc } = loaded
        resolveTarget(doc, target, column, widgetId)

        const check = evaluateScript(doc, target, code, column ?? null, {})
        // A timeout has to be fatal on its own: it reports rowsEvaluated 0 with
        // one error, so the "threw on every row" test below never catches it
        // and a runaway expression would save silently.
        // A timeout is refused outright, force or not. A script that throws
        // fails fast and shows an error in the cell; one that never finishes
        // hangs the tab, and page history is reached from that page's own
        // menu, so the obvious way back needs the page to render.
        if (check.timedOut) {
          throw new ToolError(
            `Not saved: ${check.errors[0]?.message ?? 'the script did not finish in time'}. A script that does not terminate would make the page unopenable, so this is refused even with force.`,
          )
        }
        const reason = !check.compiled
          ? 'the script does not compile'
          : // >= and not ===: a run the harness could not finish reports one
            // error over zero rows, and that must not read as a pass.
            check.threw > 0 && check.threw >= check.rowsEvaluated
            ? 'the script threw on every row'
            : null
        if (reason && !force) {
          throw new ToolError(
            `Not saved: ${reason}. First error: ${check.errors[0]?.message ?? 'unknown'}. Pass force to save anyway.`,
          )
        }

        applyScript(doc, target, code, column, widgetId)

        // customFunctions is shared state: everything it feeds has to be
        // re-checked against the new helpers, not just the helpers themselves.
        const broke: { target: string; column: string | null; message: string }[] = []
        if (target === 'customFns') {
          for (const dependent of dependentsOf(doc)) {
            // A sanity check, not a full evaluation: a short cap and a short
            // timeout each, or a page with several heavy scripts would spend
            // the default 5s on every one of them before this tool returns.
            const outcome = evaluateScript(doc, dependent.target, dependent.code, dependent.column, {
              rowCap: 200,
              timeoutMs: 1500,
            })
            if (!outcome.compiled || outcome.timedOut || outcome.threw === outcome.rowsEvaluated) {
              broke.push({
                target: dependent.target,
                column: dependent.column,
                message: outcome.errors[0]?.message ?? 'unknown',
              })
            }
          }
          if (broke.length && !force) {
            throw new ToolError(
              `Not saved: these now fail with the new helpers: ${JSON.stringify(broke)}. Pass force to save anyway.`,
            )
          }
        }

        const saved = await savePage(username, loaded, JSON.stringify(doc))
        return {
          saved: true,
          revision: saved,
          target,
          column: column ?? null,
          evaluation: {
            compiled: check.compiled,
            rowsEvaluated: check.rowsEvaluated,
            threw: check.threw,
            cost: check.cost,
          },
          dependentsBroken: broke,
        }
      })
    },
  )

  server.registerTool(
    'edit_table_stats',
    {
      title: "Add, change, remove and reorder a table's stats widgets",
      description: [
        "One batch of changes to the stat cards and charts under a Table page's Stats tab: update changes existing widgets, remove deletes them with their expressions, add creates them, order puts them in sequence. They apply in that order and a bad id refuses the whole batch.",
        'update, remove and before name widgets by the id get_table_config reports; order names them as the batch leaves them and has to list every widget. A new widget is given its id here, which is not known until the call returns, so place one with before rather than ordering it in the same batch.',
        "An expression is checked the way set_table_script checks one and is refused if it does not compile or throws, unless force is set. A widget may be made without one and given it later. What an expression is called with, and what each type has to return, is under contracts in get_table_config.",
        "align applies to a 'stat' widget only; the app drops it from a chart. colSpan is the width: 2 is a third, 3 a half, 4 two thirds, 6 the full row.",
      ].join(' '),
      inputSchema: z.object({
        page: pageSchema,
        revision: revisionSchema,
        update: z
          .array(
            z.object({
              widget: z.string().describe('Widget id from get_table_config'),
              title: z.string().optional(),
              type: z.enum(WIDGET_OPTIONS.type).optional(),
              colSpan: colSpanSchema.optional(),
              align: z.enum(WIDGET_OPTIONS.align).optional().describe("'stat' widgets only"),
              expression: z.string().optional().describe('The full replacement expression, not a diff'),
            }),
          )
          .optional(),
        remove: z.array(z.string()).optional().describe('Widget ids to delete, with their expressions'),
        add: z
          .array(
            z.object({
              title: z.string().describe('Heading shown above the widget'),
              type: z.enum(WIDGET_OPTIONS.type),
              colSpan: colSpanSchema.optional().describe('Default 2, a third of the row'),
              align: z.enum(WIDGET_OPTIONS.align).optional().describe("'stat' widgets only. Default left"),
              expression: z.string().optional().describe('Leave out to add the widget empty and fill it later'),
              before: z.string().optional().describe('Insert above this widget id. Default: at the end'),
            }),
          )
          .optional(),
        order: z.array(z.string()).optional().describe('Every widget id, in the order they should appear'),
        force: z.boolean().optional().describe('Save even though an expression fails to compile or throws. Does not allow one that never finishes, and does not bypass the revision check'),
      }),
      annotations: { ...mutates, destructiveHint: true, idempotentHint: false },
    },
    async ({ page, revision, update, remove, add, order, force }) => {
      if (!canWrite) return writeDenied
      return run(async () => {
        const loaded = await loadTable(username, page)
        assertWritable(loaded, revision, startupHint(loaded.doc))
        const summary = editWidgets(loaded.doc, { update, remove, add, order })

        // Checked after the batch lands, so a widget made and filled in one
        // call is checked as saved, and one whose type changed is too.
        const failed: { widget: string; title: string; message: string }[] = []
        if (update?.length || add?.length) {
          for (const widget of loaded.doc.stats?.widgets ?? []) {
            const touched = update?.some((u) => u.widget === widget.id) || summary.added.includes(widget.id)
            // Optional as resolveTarget reads it: the document is parsed, not
            // validated, so a widget without an expression is a shape to survive.
            if (!touched || !widget.expression?.trim()) continue
            const outcome = evaluateScript(loaded.doc, 'statsWidget', widget.expression, null, { timeoutMs: 1500 })
            // As in set_table_script: a script that never finishes is refused
            // outright. One that throws shows an error in the widget; one that
            // hangs takes the page it is reached from with it.
            if (outcome.timedOut) {
              throw new ToolError(
                `Not saved: the expression for ${widget.title} did not finish in time. A widget that does not terminate would make the page unopenable, so this is refused even with force.`,
              )
            }
            if (!outcome.compiled || outcome.threw > 0) {
              failed.push({ widget: widget.id, title: widget.title, message: outcome.errors[0]?.message ?? 'unknown' })
            }
          }
          if (failed.length && !force) {
            // By title: nothing is saved, so the id of a widget this batch was
            // adding belongs to a widget that will not exist.
            const named = failed.map((f) => `${f.title}: ${f.message}`).join('; ')
            throw new ToolError(`Not saved: ${named}. Pass force to save anyway.`)
          }
        }

        const saved = await savePage(username, loaded, JSON.stringify(loaded.doc))
        return { saved: true, revision: saved, ...summary, expressionsFailing: failed }
      })
    },
  )

  server.registerTool(
    'edit_table_buttons',
    {
      title: 'Add, change, remove and reorder the buttons under a table',
      description: [
        "One batch of changes to the buttons under a Table page. Pressing a button runs its script on the rows and the app applies what it changed at once. update changes a button's label or script, remove deletes buttons with their scripts, add creates them, order puts them in sequence. They apply in that order and a bad id refuses the whole batch.",
        'update, remove and before name buttons by the id get_table_config reports. order names them as the batch leaves them and has to list every button. A new button is given its id here, so place one with before rather than ordering it in the same batch.',
        'The app shows a button only once it has a script. How a script is called is under contracts.button in get_table_config. Dry run a script with evaluate_table_script, target button, first. A script that does not compile is refused unless force is set.',
        'Removing a button leaves the rows as they are.',
      ].join(' '),
      inputSchema: z.object({
        page: pageSchema,
        revision: revisionSchema,
        update: z
          .array(
            z.object({
              button: z.string().describe('Button id from get_table_config'),
              label: z.string().optional().describe('The text on the button, one line'),
              script: z.string().optional().describe('The full replacement script, not a diff'),
            }),
          )
          .optional(),
        remove: z.array(z.string()).optional().describe('Button ids to delete, with their scripts'),
        add: z
          .array(
            z.object({
              label: z.string().describe('The text on the button, one line'),
              script: z.string().optional().describe('Leave out to add the button empty and fill it later. It shows in the app once it has one'),
              before: z.string().optional().describe('Insert before this button id. Default: at the end'),
            }),
          )
          .optional(),
        order: z.array(z.string()).optional().describe('Every button id, in the order they should appear'),
        force: z.boolean().optional().describe('Save even though a script does not compile. Does not bypass the revision check'),
      }),
      annotations: { ...mutates, destructiveHint: true, idempotentHint: false },
    },
    async ({ page, revision, update, remove, add, order, force }) => {
      if (!canWrite) return writeDenied
      return run(async () => {
        const loaded = await loadTable(username, page)
        assertWritable(loaded, revision, startupHint(loaded.doc))
        const summary = editButtons(loaded.doc, { update, remove, add, order })

        // Compiled only: running a script here would press the button.
        const failing: { button: string; label: string; message: string }[] = []
        for (const button of loaded.doc.buttons ?? []) {
          const touched = update?.some((u) => u.button === button.id && u.script !== undefined) || summary.added.includes(button.id)
          if (!touched || !button.script.trim()) continue
          const outcome = runButtonScript(loaded.doc, button.script, { compileOnly: true })
          if (!outcome.compiled) failing.push({ button: button.id, label: button.label, message: outcome.error ?? 'unknown' })
        }
        if (failing.length && !force) {
          // By label: nothing is saved, so a button this batch was adding has no id.
          throw new ToolError(`Not saved: ${failing.map((f) => `${f.label || 'a button with no label'}: ${f.message}`).join('; ')}. Pass force to save anyway.`)
        }

        const saved = await savePage(username, loaded, JSON.stringify(loaded.doc))
        return { saved: true, revision: saved, ...summary, scriptsFailing: failing }
      })
    },
  )

  server.registerTool(
    'press_table_button',
    {
      title: 'Press a button under a table',
      description: [
        "Does what pressing the button in the app does: runs its script on the page's rows and saves what it changed, as one save with a page history entry. Reports how many rows were added, changed and removed. When nothing changed, nothing is saved.",
        'A script that calls integration() cannot run here, since only the app reaches integrations. That is refused with nothing saved: ask the person to press it in the app, or make the change with edit_table_rows.',
        'Dry run first with evaluate_table_script, target button, and the button\'s script, to see what a press would change.',
      ].join(' '),
      inputSchema: z.object({
        page: pageSchema,
        revision: revisionSchema,
        button: z.string().describe('Button id from get_table_config'),
      }),
      annotations: { ...mutates, destructiveHint: true, idempotentHint: false },
    },
    async ({ page, revision, button: buttonId }) => {
      if (!canWrite) return writeDenied
      return run(async () => {
        const loaded = await loadTable(username, page)
        assertWritable(loaded, revision, startupHint(loaded.doc))
        const button = findButton(loaded.doc, buttonId)
        if (!button.script.trim()) {
          throw new ToolError(`${button.label || 'This button'} has no script yet, so the app does not show it. Give it one with edit_table_buttons.`)
        }
        const outcome = runButtonScript(loaded.doc, button.script)
        if (outcome.calledIntegration && !outcome.timedOut) {
          throw new ToolError(`Not pressed: ${button.label || 'this button'} calls integration(), which only the app can reach. Ask the person to press it in the app, or make the same change with edit_table_rows.`)
        }
        if (!outcome.rows) {
          throw new ToolError(`Not pressed: the script failed: ${outcome.error ?? 'unknown'}. Nothing was saved.`)
        }
        const counts = countRowChanges(loaded.doc.items, outcome.rows)
        if (!counts.added && !counts.changed && !counts.removed) {
          return { saved: false, revision: loaded.revision, ...counts, rowCount: loaded.doc.items.length, note: 'No rows changed, so nothing was saved.' }
        }
        loaded.doc.items = rowsAfterPress(loaded.doc, outcome.rows)
        const saved = await savePage(username, loaded, JSON.stringify(loaded.doc))
        return { saved: true, revision: saved, ...counts, rowCount: loaded.doc.items.length }
      })
    },
  )

  registerPageTools(server, { username, canWrite })
  registerHistoryTools(server, { username, canWrite })
  registerTableRowTools(server, { username, canWrite })
  registerDocTools(server, { username, canWrite })
  registerMiniAppTools(server, { username, canWrite })
  registerFileTools(server, { username, canWrite, origin })
  registerIntegrationTools(server, { username, canWrite })
  return server
}

/** One handler for the process; a fresh McpServer per request, for the user
 *  the verified token names. */
export function createTablesMcp() {
  const handler = createMcpHandler(
    (ctx) => {
      const username = ctx.authInfo?.extra?.username
      if (typeof username !== 'string') throw new Error('Missing user for MCP')
      const origin = ctx.authInfo?.extra?.origin
      if (typeof origin !== 'string') throw new Error('Missing origin for MCP')
      return buildServer(username, ctx.authInfo?.scopes ?? [], origin)
    },
    {
      legacy: 'stateless',
      onerror: (err: unknown) => console.error('MCP error:', err),
    },
  )
  return {
    fetch: (request: Request, identity: { username: string; scopes: string[]; origin: string }) =>
      handler.fetch(request, {
        authInfo: {
          token: request.headers.get('authorization')?.replace(/^Bearer /i, '') ?? '',
          clientId: '',
          scopes: identity.scopes,
          extra: { username: identity.username, origin: identity.origin },
        },
      }),
  }
}
