import { describe, expect, test } from 'bun:test'
import { evaluateScript, runButtonScript, type ScriptTarget } from './evaluate'
import type { TableDocument } from './tableDoc'

const doc: TableDocument = {
  columns: [
    { name: 'Amount', type: '' },
    { name: 'Double', type: 'Computed', expression: "return dbl(Number(item['Amount']))" },
    { name: 'Next', type: '' },
  ],
  items: [{ Amount: '1' }, { Amount: '2' }, { Amount: '3' }],
  customFunctions: 'function dbl(x){return x*2}',
  stats: { widgets: [{ id: 'w', title: 't', type: 'stat', expression: 'return 1' }] },
}

const outputs = (target: ScriptTarget, code: string, column: string | null = 'Amount') =>
  evaluateScript(doc, target, code, column).sample.map((s) => s.output)

describe('sandbox', () => {
  // Each root is a way to reach a Function constructor. If any of them belongs
  // to the host realm, the function it builds can see process.env.
  const roots = [
    'items.constructor.constructor',
    'item.constructor.constructor',
    'this.constructor.constructor',
    'globalThis.constructor.constructor',
    'columnName.constructor.constructor',
    'console.log.constructor',
    '__input.constructor.constructor',
    'JSON.parse.constructor',
    '(function(){ return this })().constructor.constructor',
  ]
  const probe = (root: string) =>
    `throw new Error('got:' + ${root}('return typeof process')())`

  for (const root of roots) {
    test(`${root} cannot reach process`, () => {
      const result = evaluateScript(doc, 'computed', probe(root), 'Amount')
      expect(result.errors[0]?.message).toBe('got:undefined')
    })
  }

  test('the startup script cannot reach process either', () => {
    const result = evaluateScript(doc, 'startup', probe('rows.constructor.constructor'), null)
    expect(result.errors[0]?.message).toBe('got:undefined')
  })

  test('a script that never finishes is reported, not hung on', () => {
    const result = evaluateScript(doc, 'computed', 'while(true){}', 'Amount', { timeoutMs: 200 })
    expect(result.timedOut).toBe(true)
    expect(result.rowsEvaluated).toBe(0)
  })

  test('nor is one that leaves the endless part for after it returns', () => {
    for (const code of ['Promise.resolve().then(() => { for (;;) {} }); return 1', '(async () => { await null; for (;;) {} })(); return 1']) {
      const result = evaluateScript(doc, 'computed', code, 'Amount', { timeoutMs: 200 })
      expect(result.timedOut).toBe(true)
    }
  })
})

describe('harness matches the app', () => {
  test('reading a computed column yields its computed value', () => {
    expect(outputs('computed', "return item['Double'] + 1", 'Next')).toEqual(['3', '5', '7'])
  })

  test('a candidate is its column from then on, so a cycle through it reads null as in the app', () => {
    // Double reads Amount. Making Amount computed from Double closes a loop.
    expect(outputs('computed', "return item['Double'] + 1", 'Amount')).toEqual(['1', '1', '1'])
  })

  test('Object.prototype methods on a row are not mistaken for columns', () => {
    expect(outputs('computed', "return String(item.hasOwnProperty('Amount'))")).toEqual([
      'true',
      'true',
      'true',
    ])
  })

  test('totals see enriched rows and the helpers', () => {
    expect(outputs('total', "return items.reduce((a, r) => a + r['Double'], 0)")).toEqual(['12'])
  })

  test('stats widgets do not get customFunctions', () => {
    expect(outputs('statsWidget', 'return typeof dbl', null)).toEqual(['undefined'])
  })

  // items is a Proxy, and for..of, spread and Array.from read its
  // Symbol.iterator before any index. The app runs these, so refusing them
  // here would refuse a script that works.
  test('for..of walks the rows, enriched, in every target that gets items', () => {
    const forOf = "let out = ''; for (const r of items) out += r['Double']; return out"
    expect(outputs('computed', forOf, 'Next')).toEqual(['246', '246', '246'])
    expect(outputs('total', forOf)).toEqual(['246'])
    expect(outputs('statsWidget', forOf, null)).toEqual(['246'])
  })

  test('spread and Array.from too', () => {
    expect(outputs('total', 'return [...items].length')).toEqual(['3'])
    expect(outputs('total', "return Array.from(items, (r) => r['Double']).join('-')")).toEqual(['2-4-6'])
  })

  test('rows reached by iteration are counted as dependencies', () => {
    const cost = (code: string) => evaluateScript(doc, 'total', code, 'Amount').cost.dependencyEntries
    // Three rows read once each, the same as reaching them by index.
    expect(cost("let n = 0; for (const r of items) n += Number(r['Amount']); return n")).toBe(
      cost("let n = 0; for (let i = 0; i < items.length; i++) n += Number(items[i]['Amount']); return n"),
    )
  })

  test('the startup script works on a copy of the rows', () => {
    expect(outputs('startup', "rows.push({ Amount: '9' })", null)).toEqual(['rows after script: 4'])
    expect(doc.items).toHaveLength(3)
  })

  test('a pull script may await, and a dry run only compiles it', () => {
    const result = evaluateScript(doc, 'pull', "const a = await integration('X').get('/'); rows.push(a)", null)
    expect(result.compiled).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.sample[0]?.output).toContain('only Pull in the app runs it')
    expect(evaluateScript(doc, 'pull', 'rows.push(', null).compiled).toBe(false)
  })
})

describe('failures', () => {
  test('a syntax error is a result, not an exception', () => {
    const result = evaluateScript(doc, 'computed', 'return (', 'Amount')
    expect(result.compiled).toBe(false)
    expect(result.errors[0]?.message).toStartWith('does not compile')
  })

  test('helpers that do not compile are caught', () => {
    expect(evaluateScript(doc, 'customFns', 'function (', null).compiled).toBe(false)
    expect(evaluateScript(doc, 'customFns', 'function ok(){}', null).compiled).toBe(true)
  })

  test('throwing on every row is countable as such', () => {
    const result = evaluateScript(doc, 'computed', 'return nope()', 'Amount')
    expect(result.threw).toBe(result.rowsEvaluated)
    expect(result.errors[0]?.rowIndex).toBe(0)
  })
})

describe('cost', () => {
  const big: TableDocument = {
    columns: [{ name: 'Amount' }, { name: 'Run' }],
    items: Array.from({ length: 200 }, (_, i) => ({ Amount: String(i) })),
  }

  test('a running total that rereads every earlier row is flagged', () => {
    const code = "return items.slice(0, rowIndex + 1).reduce((a, r) => a + Number(r['Amount']), 0)"
    expect(evaluateScript(big, 'computed', code, 'Run').cost.growsWithRowIndex).toBe(true)
  })

  test('a per-row expression is not', () => {
    const result = evaluateScript(big, 'computed', "return Number(item['Amount']) * 2", 'Run')
    expect(result.cost.growsWithRowIndex).toBe(false)
    expect(result.cost.dependencyEntries).toBe(200)
  })
})

describe('button scripts (runButtonScript)', () => {
  const table: TableDocument = {
    columns: [{ name: 'Task' }, { name: 'Status' }],
    items: [{ Task: 'a', Status: '' }, { Task: 'b', Status: 'done' }],
  }

  test('runs on a copy, awaits, and gives back the rows as the script left them', () => {
    const outcome = runButtonScript(table, "await null; for (const r of rows) if (!r.Status) r.Status = 'todo'")
    expect(outcome.rows).toEqual([{ Task: 'a', Status: 'todo' }, { Task: 'b', Status: 'done' }])
    expect(table.items[0]!.Status).toBe('')
  })

  test('a dry run says what a press would change', () => {
    const result = evaluateScript(table, 'button', "rows[0].Status = 'x'; rows.push({ Task: 'c' })", null)
    expect(result.sample[0]?.output).toBe('would add 1, change 1 and remove 0 rows, leaving 3')
    expect(result.threw).toBe(0)
  })

  test('a script that calls an integration is reported as such, even when it catches the refusal', () => {
    const outcome = runButtonScript(table, "try { await integration('GitHub').get('/') } catch {} rows.length = 0")
    expect(outcome.calledIntegration).toBe(true)
    const result = evaluateScript(table, 'button', "await integration('GitHub').get('/')", null)
    expect(result.sample[0]?.output).toContain('only a press in the app runs it')
    expect(result.threw).toBe(0)
  })

  test('errors, non-rows, compile failures and endless scripts are reported', () => {
    expect(runButtonScript(table, "throw new Error('nope')").error).toBe('nope')
    expect(runButtonScript(table, 'rows.push(5)').error).toContain('not a row object')
    expect(runButtonScript(table, 'rows.push(').compiled).toBe(false)
    expect(runButtonScript(table, 'rows.push(', { compileOnly: true }).compiled).toBe(false)
    expect(runButtonScript(table, 'rows.push(1)', { compileOnly: true }).rows).toBeNull()
    expect(runButtonScript(table, 'for (;;) {}', { timeoutMs: 200 }).timedOut).toBe(true)
    expect(runButtonScript(table, 'await null; for (;;) {}', { timeoutMs: 200 }).timedOut).toBe(true)
    expect(runButtonScript(table, 'await new Promise(() => {})').timedOut).toBe(true)
  })

  test('replacing the harness state cannot slip non-rows past the check', () => {
    const outcome = runButtonScript(table, 'globalThis.__state = { compiled: true, finished: true, rows: [5] }; await new Promise(() => {})')
    expect(outcome.rows).toBeNull()
    expect(outcome.error).toContain('not a row object')
    expect(runButtonScript(table, "globalThis.__state = { finished: true, rows: 'x' }").rows).toBeNull()
  })

  test('a script that needs the browser says it only runs in the app', () => {
    expect(runButtonScript(table, "await fetch('/x')").error).toBe('fetch is not defined. If that is a browser feature such as fetch or setTimeout, the script only runs when the button is pressed in the app')
    expect(runButtonScript(table, "throw new Error('nope')").error).toBe('nope')
  })

  test('cannot reach process', () => {
    const outcome = runButtonScript(table, "throw new Error('got:' + rows.constructor.constructor('return typeof process')())")
    expect(outcome.error).toBe('got:undefined')
  })
})
