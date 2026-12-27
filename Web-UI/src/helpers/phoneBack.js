// The phone's own Back button, or its swipe, closes what is open on top of the
// page, one thing at a time, instead of leaving the app.
//
// A press on Back can only be noticed as a move in the browser's history. So
// each open thing has an entry of ours on top of the page's entry, and Back
// moves off it. Closing it some other way takes that entry away again. The
// entry is made when the thing opens, never after a Back: Chrome's Back button
// skips over an entry that was added to without a tap, and would leave the app.

const open = []
// Without writing in the page, which has its own step of Back but covers nothing.
const onTop = () => open.filter((entry) => !entry.onPage)
// How many of our entries are on top of the page's. Not 0 after a reload with
// something open.
let depth = globalThis.history?.state?.phoneDepth ?? 0
// Our own step back, which the browser reports a moment later. What opens until
// then must not take it for a press on Back.
let leaving = false
let listening = false
// What replaceAddress set while our entries were on top, for those below.
let address = null
let onceClosed = null

function listen() {
    if (listening) return
    listening = true
    window.addEventListener('popstate', onPopState)
    document.addEventListener('keyup', onKeyup)
}
if (depth) listen()

function addEntries() {
    if (leaving || open.length <= depth) return
    if (!depth) {
        address = null
        history.replaceState({ ...history.state, phoneDepth: 0 }, '')
    }
    while (depth < open.length) history.pushState({ phoneDepth: ++depth }, '')
}

// A sheet that opens in the same moment as another closes takes over its entry,
// so this waits until both have happened.
function settle() {
    setTimeout(() => {
        if (!onTop().length) {
            onceClosed?.()
            onceClosed = null
        }
        addEntries()
        // Not when a link has moved on from our entry, to #admin for example.
        if (leaving || open.length >= depth || history.state?.phoneDepth !== depth) return
        leaving = true
        history.go(open.length - depth)
    })
}

function onPopState(event) {
    const own = leaving
    leaving = false
    const at = event.state?.phoneDepth
    if (at === undefined) return
    const isBack = at < depth
    depth = at
    if (address) history.replaceState(event.state, '', address)
    if (!depth) address = null
    if (isBack && !own) open.slice(depth).reverse().forEach((entry) => entry.close())
    settle()
}

function onKeyup(event) {
    if (event.key === 'Escape' && open.at(-1)?.escape) open.at(-1).close()
}

/** Call when something opens on top of the page. `close` is what Back does,
 *  and Escape too unless it has an answer to Escape of its own. `onPage` is for
 *  what goes on in the page itself: only Back closes it.
 *  Returns the function to call once it has closed. */
export function onPhoneBack(close, { escape = true, onPage = false } = {}) {
    listen()
    const entry = { close, escape, onPage }
    open.push(entry)
    addEntries()
    // Entries left from before a reload can be more than are needed.
    settle()
    return () => {
        const index = open.indexOf(entry)
        if (index === -1) return
        open.splice(index, 1)
        settle()
    }
}

/** Changes the address without a new entry. The entries below take it too when
 *  Back returns there, or it would bring back the profile chosen before. */
export function replaceAddress(url) {
    history.replaceState(history.state, '', url)
    if (depth || leaving) address = location.href
}

/** Closes everything, the newest first. */
export function closeEverything() {
    onTop().reverse().forEach((entry) => entry.close())
}

/** Returns what tells whether anything has opened since now, such as a menu or a
 *  form. What was open before may have closed. */
export function noticeOpening() {
    const before = new Set(open)
    return () => onTop().some((entry) => !before.has(entry))
}

/** Calls `run` once nothing is open, at once when nothing is. */
export function whenAllClosed(run) {
    if (onTop().length) onceClosed = run
    else run()
}
