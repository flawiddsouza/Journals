import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const onDestroys = []
vi.mock('svelte', () => ({ onDestroy: (run) => onDestroys.push(run) }))

const eventTarget = () => {
    const listeners = []
    return {
        addEventListener: (type, run) => listeners.push([type, run]),
        fire: async (type) => {
            const event = { type, asked: false, preventDefault: () => (event.asked = true) }
            for (const [name, run] of listeners) {
                if (name !== type) continue
                run(event)
                // A browser settles promises between two listeners.
                for (let i = 0; i < 20; i++) await Promise.resolve()
            }
            return event
        },
    }
}

let leaving, page, win
const leave = () => onDestroys.splice(0).forEach((run) => run())

beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    page = Object.assign(eventTarget(), { visibilityState: 'visible' })
    win = eventTarget()
    vi.stubGlobal('document', page)
    vi.stubGlobal('window', win)
    leaving = await import('./pageLeaving.js')
})

afterEach(() => {
    onDestroys.length = 0
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('saveSoon', () => {
    it('saves once, a while after the last change', () => {
        const save = vi.fn()
        const saveLater = leaving.saveSoon(save, 500)
        saveLater('a')
        vi.advanceTimersByTime(400)
        saveLater('b')
        vi.advanceTimersByTime(499)
        expect(save).not.toHaveBeenCalled()
        vi.advanceTimersByTime(1)
        expect(save.mock.calls).toEqual([['b']])
        leave()
        expect(save).toHaveBeenCalledTimes(1)
    })

    it('saves at once when the page is left, and what an editor hands over later too', () => {
        const save = vi.fn()
        const saveLater = leaving.saveSoon(save, 500)
        saveLater('typed')
        leave()
        expect(save.mock.calls).toEqual([['typed']])
        saveLater('last words')
        expect(save.mock.calls).toEqual([['typed'], ['last words']])
        vi.advanceTimersByTime(1000)
        expect(save).toHaveBeenCalledTimes(2)
    })

    it.each(['pagehide', 'beforeunload', 'visibilitychange'])('saves at once on %s', async (type) => {
        const save = vi.fn()
        leaving.saveSoon(save, 500)('typed')
        page.visibilityState = 'hidden'
        await (type === 'visibilitychange' ? page : win).fire(type)
        expect(save.mock.calls).toEqual([['typed']])
    })
})

describe('closing the tab', () => {
    it('asks nothing when all is saved or on its way', async () => {
        leaving.saveSoon(() => {}, 500)('typed')
        expect((await win.fire('beforeunload')).asked).toBe(false)
    })

    it('asks while something would be lost', async () => {
        leaving.onLeaving(() => {})
        const release = leaving.holdLeaving()
        expect((await win.fire('beforeunload')).asked).toBe(true)
        release()
        expect((await win.fire('beforeunload')).asked).toBe(false)
    })

    it('sends what an editor hands over last, in one save with what was waiting', async () => {
        const save = vi.fn()
        const saveLater = leaving.saveSoon(save, 500)
        saveLater('typed')
        leaving.onLeaving(() => Promise.resolve().then(() => Promise.resolve()).then(() => saveLater('last words')))
        expect((await win.fire('beforeunload')).asked).toBe(false)
        expect(save.mock.calls).toEqual([['last words']])
    })

    it('sends nothing early when the tab is shown again', async () => {
        const save = vi.fn()
        leaving.saveSoon(save, 500)('typed')
        await page.fire('visibilitychange')
        expect(save).not.toHaveBeenCalled()
    })
})

describe('takeKeepalive', () => {
    it('gives out 64 KiB at a time, counted in bytes', () => {
        const giveBack = leaving.takeKeepalive('x'.repeat(64 * 1024))
        expect(giveBack).toBeTypeOf('function')
        expect(leaving.takeKeepalive('x')).toBe(null)
        giveBack()
        expect(leaving.takeKeepalive('é'.repeat(32 * 1024 + 1))).toBe(null)
        expect(leaving.takeKeepalive('é'.repeat(32 * 1024))).toBeTypeOf('function')
    })

    it('gives nothing without a connection, so that closing the tab asks', () => {
        vi.stubGlobal('navigator', { onLine: false })
        expect(leaving.takeKeepalive('x')).toBe(null)
    })
})
