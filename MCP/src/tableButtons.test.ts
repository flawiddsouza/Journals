import { describe, expect, test } from 'bun:test'
import { editButtons, rowsAfterPress } from './tableButtons'
import type { TableDocument } from './tableDoc'

const table = (): TableDocument => ({
  columns: [{ name: 'Task' }, { name: 'Total', type: 'Computed', expression: 'return 1' }],
  items: [],
  buttons: [
    { id: 'a', label: 'First', script: 'rows' },
    { id: 'b', label: 'Second', script: '' },
  ],
})

describe('editButtons', () => {
  test('updates, removes, adds before a button and orders', () => {
    const doc = table()
    let n = 0
    const summary = editButtons(doc, {
      update: [{ button: 'a', label: ' Renamed ', script: 'rows.length = 0' }],
      remove: ['b'],
      add: [{ label: 'New', before: 'a' }],
    }, () => `new${++n}`)
    expect(doc.buttons).toEqual([
      { id: 'new1', label: 'New', script: '' },
      { id: 'a', label: 'Renamed', script: 'rows.length = 0' },
    ])
    expect(summary).toEqual({ buttons: [{ id: 'new1', label: 'New' }, { id: 'a', label: 'Renamed' }], added: ['new1'], removed: ['b'] })
    editButtons(doc, { order: ['a', 'new1'] })
    expect(doc.buttons!.map((b) => b.id)).toEqual(['a', 'new1'])
  })

  test('a bad batch changes nothing and names the buttons there are', () => {
    const doc = table()
    expect(() => editButtons(doc, { remove: ['a'], update: [{ button: 'x', label: 'y' }] })).toThrow('a (First), b (Second)')
    expect(doc.buttons).toHaveLength(2)
    expect(() => editButtons(doc, { add: [{ label: '  ' }] })).toThrow("can't be empty")
    expect(() => editButtons(doc, { order: ['a'] })).toThrow('every button exactly once')
    expect(() => editButtons(doc, { add: [{ label: 'x' }], order: ['a', 'b'] })).toThrow('same batch')
    expect(() => editButtons(doc, {})).toThrow('Nothing to change')
  })

  test('a table without buttons yet gains the key', () => {
    const doc: TableDocument = { columns: [], items: [] }
    editButtons(doc, { add: [{ label: 'Go', script: 'rows' }] }, () => 'id')
    expect(doc.buttons).toEqual([{ id: 'id', label: 'Go', script: 'rows' }])
  })
})

describe('rowsAfterPress', () => {
  test('a press that removes every row leaves one empty row of stored columns', () => {
    expect(rowsAfterPress(table(), [])).toEqual([{ Task: '' }])
    expect(rowsAfterPress(table(), [{ Task: 'x' }])).toEqual([{ Task: 'x' }])
  })
})
