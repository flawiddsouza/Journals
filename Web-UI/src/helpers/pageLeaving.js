// Nothing typed may be lost by leaving. Page types save a moment after the last
// change, so a page that closes sends what is waiting at once: when another
// page is opened, when the tab is hidden, and when it is closed or loaded again.

import { onDestroy } from 'svelte'

// A request marked keepalive outlives its tab. The browser takes only this many
// bytes of them at a time, for all requests under way together.
const KEEPALIVE_BYTES = 64 * 1024
let bytesUnderWay = 0

// What would be lost if the tab closed now.
const held = new Set()
const handOvers = new Set()
const flushes = new Set()
let listening = false

/** Marks something as lost if the tab closed now, until the function it returns
 *  is called. With `isWorthAsking` false it marks nothing: a save that only
 *  keeps the place a person scrolled to is no reason to ask them anything. */
export function holdLeaving(isWorthAsking = true) {
    if (!isWorthAsking) return () => {}
    const hold = {}
    held.add(hold)
    return () => held.delete(hold)
}

/** Room for `body` in a keepalive request. Null when it does not fit, and when
 *  there is no connection, since it would fail with nobody left to tell. Call the
 *  function it returns once the answer has been read to its end, which is when
 *  the browser counts the request as over. */
export function takeKeepalive(body) {
    const free = KEEPALIVE_BYTES - bytesUnderWay
    if (body.length > free || navigator.onLine === false) return null
    const bytes = new TextEncoder().encode(body).length
    if (bytes > free) return null
    bytesUnderWay += bytes
    return () => (bytesUnderWay -= bytes)
}

function listen() {
    if (listening) return
    listening = true
    const handOver = ({ type }) => {
        const closing = type !== 'visibilitychange'
        if (!closing && document.visibilityState !== 'hidden') return
        handOvers.forEach((run) => run(closing))
    }
    const flushAll = ({ type }) => {
        if (type === 'visibilitychange' && document.visibilityState !== 'hidden') return
        flushes.forEach((flush) => flush())
    }
    // A listener for each step: the browser settles promises between two of
    // them, so what an editor hands over is there when it is to be sent. On a
    // phone a tab is hidden before it is closed, and nothing else is told.
    for (const [target, type] of [[document, 'visibilitychange'], [window, 'pagehide'], [window, 'beforeunload']]) {
        target.addEventListener(type, handOver)
        target.addEventListener(type, flushAll)
    }
    // Whatever is held now is too big for keepalive or waits for an answer, and
    // only the person can wait for it.
    window.addEventListener('beforeunload', (event) => {
        if (!held.size) return
        event.preventDefault()
        event.returnValue = ''
    })
}

/** Calls `run(closing)` before the tab goes away, or is only hidden, for an
 *  editor to hand over the text it still keeps to itself. Returns a function
 *  that stops it. */
export function onLeaving(run) {
    listen()
    handOvers.add(run)
    return () => handOvers.delete(run)
}

/**
 * `save`, called `wait` ms after the last call, and at once when the page is
 * left. For use while a component is set up. A call after the component is gone,
 * from an editor that hands its text over late, saves at once.
 */
export function saveSoon(save, wait) {
    let timer = null
    let args = []
    let gone = false

    const flush = () => {
        if (timer === null) return
        clearTimeout(timer)
        timer = null
        save(...args)
    }
    listen()
    flushes.add(flush)
    onDestroy(() => {
        flush()
        gone = true
        flushes.delete(flush)
    })

    return (...argsNow) => {
        args = argsNow
        if (gone) return save(...args)
        clearTimeout(timer)
        timer = setTimeout(flush, wait)
    }
}
