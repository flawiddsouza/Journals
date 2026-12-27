import { describe, expect, it, vi } from 'vitest'
import { askUncrossed, noteListChange } from './pageListAnswers.js'

const later = () => {
    let resolve, reject
    const promise = new Promise((yes, no) => ([resolve, reject] = [yes, no]))
    return { promise, resolve, reject }
}
const settled = () => new Promise((resolve) => setTimeout(resolve))

describe('askUncrossed', () => {
    it('asks once when nothing is being changed', async () => {
        const ask = vi.fn().mockResolvedValue('list')
        expect(await askUncrossed(ask)).toBe('list')
        expect(ask).toHaveBeenCalledTimes(1)
    })

    it('waits for a change under way, also one that fails', async () => {
        const change = later()
        noteListChange('put', '/pages/name/1', change.promise)
        const ask = vi.fn().mockResolvedValue('list')
        const answer = askUncrossed(ask)
        await settled()
        expect(ask).not.toHaveBeenCalled()
        change.reject(new Error('offline'))
        expect(await answer).toBe('list')
    })

    it('asks again when a change started meanwhile', async () => {
        const first = later()
        const ask = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue('new')
        const answer = askUncrossed(ask)
        const change = later()
        noteListChange('post', '/duplicate-page/1', change.promise)
        first.resolve('old')
        await settled()
        expect(ask).toHaveBeenCalledTimes(1)
        change.resolve()
        expect(await answer).toBe('new')
    })

    it('waits for a change that starts while it waits for another', async () => {
        const [first, second] = [later(), later()]
        noteListChange('put', '/pages/name/1', first.promise)
        const ask = vi.fn().mockResolvedValue('list')
        const answer = askUncrossed(ask)
        noteListChange('delete', '/pages/12', second.promise)
        first.resolve()
        await settled()
        expect(ask).not.toHaveBeenCalled()
        second.resolve()
        expect(await answer).toBe('list')
    })

    it('shows a list that is not on screen yet at once, and again after the change', async () => {
        const change = later()
        noteListChange('post', '/duplicate-page/1', change.promise)
        const show = vi.fn()
        const answer = askUncrossed(vi.fn().mockResolvedValueOnce('old').mockResolvedValue('new'), show)
        await settled()
        expect(show.mock.calls).toEqual([['old']])
        change.resolve()
        expect(await answer).toBe('new')
        expect(show).toHaveBeenCalledTimes(1)
    })

    it('does not wait for the text of a page, a search or a list', async () => {
        const never = new Promise(() => {})
        noteListChange('put', '/pages/12', never)
        noteListChange('post', '/pages/search', never)
        noteListChange('get', '/pages/info/12', never)
        expect(await askUncrossed(async () => 'list')).toBe('list')
    })
})
