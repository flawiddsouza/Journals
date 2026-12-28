// An open page that was saved somewhere else, on another device, in another
// tab or by an agent over MCP, is loaded again in place, so the person does not
// go on editing an old copy whose saves the API would refuse.
//
// It is loaded again only when nothing typed here can still be waiting to be
// saved. Page types save a moment after the last change, and a copy taken out
// from under such a save would lose it. So the page waits until the person has
// left it alone for QUIET_MS. A save that does go out from the old copy carries
// the old revision, and the API refuses it with the usual notice.

import fetchPlus from './fetchPlus.js'
import { holdLine, topLineOf } from './keepTopLine.js'
import { changedElsewhere } from './pageRevisions.js'

// How often an open page asks, while the tab is in view. A tab coming back into
// view, or the window back into focus, asks at once.
export const CHECK_EVERY_MS = 10_000
// Longer than the longest wait before a page type saves a change (Excalidraw,
// 700 ms), so a quiet page has nothing left to save.
export const QUIET_MS = 1_000

// Anything that can change a page: typing, pasting, dropping, a press that
// drags or ticks something, scrolling a sheet or drawing whose view is saved,
// and messages from embedded editors (draw.io, Mini Apps), whose own input
// this document never sees.
const ACTIVITY_EVENTS = ['keydown', 'input', 'compositionstart', 'paste', 'cut', 'drop', 'pointerdown', 'wheel', 'scroll']

let lastActivityAt = -Infinity
let listening = false
let forms = 0

/** Keeps an open page from being loaded again until the function it returns is
 *  called. For a form whose answer goes into the text, such as a link: loading
 *  the page again takes away the place it was opened from. */
export function holdOutsideChanges() {
    forms++
    return () => {
        forms--
        // What the form puts in is saved a moment later, like typing.
        lastActivityAt = Date.now()
    }
}

function noteActivity(event) {
    // The click that brings the window back into focus is the person arriving,
    // not editing. Reloading then is the point.
    if (event.type === 'pointerdown' && !document.hasFocus()) return
    lastActivityAt = Date.now()
}

function noteMessage(event) {
    if (event.source && event.source !== window) lastActivityAt = Date.now()
}

function listen() {
    if (listening) return
    listening = true
    // Capture, so a handler that stops the event still lets it be seen, and
    // scroll, which does not bubble, is seen too.
    ACTIVITY_EVENTS.forEach((type) => window.addEventListener(type, noteActivity, { capture: true, passive: true }))
    window.addEventListener('message', noteMessage)
}

/**
 * Starts watching `pageId` and calls `reload()` when it was saved somewhere
 * else and the person is not in the middle of changing it. Returns a function
 * that stops watching.
 */
export function watchForOutsideChanges(pageId, reload, fetchRevision = () => fetchPlus.get(`/pages/revision/${pageId}`)) {
    listen()
    let stopped = false
    let checking = false
    let timer = null

    const schedule = (ms) => {
        clearTimeout(timer)
        if (!stopped) timer = setTimeout(check, ms)
    }

    async function check() {
        if (stopped || checking) return
        // A hidden tab asks again when it is shown.
        if (document.visibilityState === 'hidden') return
        if (forms) return schedule(QUIET_MS)
        const quietFor = Date.now() - lastActivityAt
        if (quietFor < QUIET_MS) return schedule(QUIET_MS - quietFor)

        checking = true
        const startedAt = Date.now()
        let changed = false
        try {
            changed = await changedElsewhere(pageId, fetchRevision)
        } catch {
            // Offline, signed out or the page is gone: nothing to load. The
            // next check asks again.
        }
        checking = false
        if (stopped) return
        if (changed && !forms && lastActivityAt < startedAt) {
            reload()
        } else if (changed) {
            // The person started on the page while it was asking. Their
            // change is saved against the old copy and refused, or, once they
            // stop, the next check loads the page.
            return schedule(QUIET_MS)
        }
        schedule(CHECK_EVERY_MS)
    }

    const checkNow = () => schedule(0)
    const onVisibility = () => {
        if (document.visibilityState === 'visible') checkNow()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', checkNow)
    window.addEventListener('online', checkNow)
    schedule(CHECK_EVERY_MS)

    return () => {
        stopped = true
        clearTimeout(timer)
        document.removeEventListener('visibilitychange', onVisibility)
        window.removeEventListener('focus', checkNow)
        window.removeEventListener('online', checkNow)
    }
}

// Where an element sits under `root`, as child positions, so the matching
// element of content drawn again can be found.
function pathFrom(root, element) {
    const path = []
    for (let node = element; node !== root; node = node.parentElement) {
        path.unshift(Array.prototype.indexOf.call(node.parentElement.children, node))
    }
    return path
}

const follow = (root, path) => path.reduce((node, index) => node && node.children[index], root)

/** Where `page` and everything in it, the page type's own scrollers included,
 *  is scrolled to. */
export const scrollPlaces = (page) => ({
    // The page and its content also when they stand at their start, as a table
    // drawn again goes to its last rows.
    scrolled: [page, ...page.querySelectorAll('*')]
        .filter((element) => element === page || element.parentElement === page || element.scrollTop > 0 || element.scrollLeft > 0)
        .map((element) => ({ path: pathFrom(page, element), top: element.scrollTop, left: element.scrollLeft })),
    line: topLineOf(page),
})

// The way back that each content is on, until it is there.
const returns = new WeakMap()
// How long the content stays hidden for a load that has not answered.
const HIDE_MS = 5_000

/**
 * Call just before the content inside `content` is replaced by the same page
 * loaded again. Every scrolled element in `page` is put back where it was once
 * `loaded` resolves and the new content is laid out. Resolves once it is.
 */
export function keepScrollPlace(page, content, loaded) {
    if (!page || !content) return Promise.resolve()
    // On its way back it is not where it was left yet.
    return returnToPlaces(page, content, returns.get(content)?.places ?? scrollPlaces(page), loaded)
}

/**
 * Scrolls `page` to `places` once `loaded` resolves and its content is laid
 * out, however long that takes. The content is hidden until then, so it never
 * shows at the top first and then jumps, but after HIDE_MS without an answer
 * its "Loading..." shows. A page whose load failed, where `loaded` resolves to
 * false, shows too, and stays on its way back for the next load.
 */
export function returnToPlaces(page, content, places, loaded) {
    const own = { places }
    returns.set(content, own)
    const isOwn = () => returns.get(content) === own
    const setVisibility = (visibility) => {
        if (isOwn()) content.style.visibility = visibility
    }
    setVisibility('hidden')
    const showLoading = setTimeout(setVisibility, HIDE_MS, '')
    const fieldBefore = document.activeElement
    let topMeanwhile = 0
    let hasFailed = false

    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
    return loaded
        .then((hasLoaded) => {
            clearTimeout(showLoading)
            hasFailed = hasLoaded === false
            setVisibility('hidden')
            topMeanwhile = page.scrollTop
            return new Promise((resolve) => setTimeout(resolve))
        })
        .then(frame)
        .then(frame)
        .then(() => {
            if (!isOwn() || !page.isConnected) return
            if (hasFailed) return setVisibility('')
            places.scrolled.forEach(({ path, top, left }) => {
                const element = follow(page, path)
                if (!element) return
                element.scrollTop = top
                element.scrollLeft = left
            })
            // The title can be written in while the rest loads, and stays in view.
            const field = document.activeElement
            if (field !== fieldBefore && page.contains(field)) page.scrollTop = topMeanwhile
            else if (places.line) holdLine(page, places.line)
            setVisibility('')
            returns.delete(content)
        })
}

/** Whether `content` is still on its way back to its places. */
export const isReturning = (content) => returns.has(content)
