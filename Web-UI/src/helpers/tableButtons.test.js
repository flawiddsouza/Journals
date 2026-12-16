import { describe, expect, it, vi } from 'vitest'

vi.mock('./fetchPlus.js', () => ({ default: { headers: {} }, refreshLogin: vi.fn() }))
vi.mock('../../config.js', () => ({ baseURL: 'http://api.test' }))

const { describeButtonResult, runTableButton, runnableButtons } = await import('./tableButtons.js')

describe('runTableButton', () => {
    it('changes only the rows the script picks and keeps the others as they were', async () => {
        const rows = [{ Task: 'a', Status: '' }, { Task: 'b', Status: 'done' }, { Task: 'c', Status: '' }]
        const result = await runTableButton(
            `for (const row of rows) if (!row.Status) row.Status = 'todo'
             rows.push({ Task: 'd', Status: 'todo' })`,
            rows,
        )
        expect(result.rows.map((row) => row.Status)).toEqual(['todo', 'done', 'todo', 'todo'])
        expect(result.rows[1]).toBe(rows[1])
        expect(result).toMatchObject({ added: 1, changed: 2, removed: 0 })
        expect(rows[0].Status).toBe('')
    })

    it('reports nothing changed and gives back the same rows', async () => {
        const rows = [{ A: '1' }]
        const result = await runTableButton("rows[0].A = '1'", rows)
        expect(result).toMatchObject({ added: 0, changed: 0, removed: 0 })
        expect(result.rows[0]).toBe(rows[0])
    })

    it('rejects with the error the script threw', async () => {
        await expect(runTableButton("throw new Error('no service')", [])).rejects.toThrow('no service')
    })
})

describe('describeButtonResult', () => {
    it('names each kind of change with its count', () => {
        expect(describeButtonResult({ added: 1, changed: 3, removed: 0 })).toBe('Added 1 row, changed 3 rows')
        expect(describeButtonResult({ added: 0, changed: 0, removed: 2 })).toBe('Removed 2 rows')
        expect(describeButtonResult({ added: 0, changed: 0, removed: 0 })).toBe('No rows changed')
    })
})

describe('runnableButtons', () => {
    it('leaves out buttons with no script yet', () => {
        expect(runnableButtons([{ id: '1', label: 'A', script: ' ' }, { id: '2', label: 'B', script: 'rows' }]).map((b) => b.id)).toEqual(['2'])
        expect(runnableButtons(undefined)).toEqual([])
    })
})
