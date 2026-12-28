// The browser loses the place when a phone is turned and the layout changes.
// Flat Page, Flat Page v2 and Task List even change what scrolls: title and all
// on a phone, only their text otherwise. By the time the app hears of the turn
// the text is wrapped anew, so the line at the top is noted on scrolling. Boards
// do this themselves, in Kanban.svelte.

const WRITTEN = 'main:is(.PageType-FlatPage, .PageType-FlatPageV2, .PageType-RichText, .PageType-VersatileCalculator, .PageType-Table, .PageType-TaskList)'
const NOTE_EVERY = 100

const topOf = (element) => element.getBoundingClientRect().top

function caretAt(x, y) {
    const position = document.caretPositionFromPoint?.(x, y)
    if (position) return { node: position.offsetNode, offset: position.offset }
    const range = document.caretRangeFromPoint?.(x, y)
    return range && { node: range.startContainer, offset: range.startOffset }
}

// Where `node` sits under `text`, to find its match once the page is drawn
// again, such as after a change from another device.
function pathTo(text, node) {
    const path = []
    for (; node !== text; node = node.parentNode) path.unshift([...node.parentNode.childNodes].indexOf(node))
    return path
}

// The top of the letter or the image the caret stands before.
function topAt({ node, offset }) {
    if (node.nodeType !== Node.TEXT_NODE) return topOf(node.childNodes[offset]?.getBoundingClientRect ? node.childNodes[offset] : node)
    const range = document.createRange()
    const start = Math.max(0, Math.min(offset, node.length - 1))
    range.setStart(node, start)
    range.setEnd(node, Math.min(start + 1, node.length))
    return topOf(range)
}

const textOf = (page) => page.querySelector('.page-container, .task-list-editor') ?? page.querySelector('.journal-page-entries')

// What scrolls the text of `page` in the layout it has now.
function scrollerOf(page) {
    for (let element = textOf(page); element; element = element.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight) return element
        if (element === page) break
    }
    return null
}

// Where the text comes into sight: below the header row that a table keeps there.
const edgeOf = (scroller, text) => Math.max(topOf(scroller), text.querySelector('.editable-table > thead th')?.getBoundingClientRect().bottom ?? 0)

// The line at the top of the written page on screen, once it was scrolled.
let line = null
let keep = null

const nodeAt = (page, path) => path.reduce((node, index) => node?.childNodes[index], textOf(page))

/** The line at the top of `page`, to find it again when the page is opened anew,
 *  or null. A distance in pixels means another line until its pictures are
 *  there, as they load late and take no room before. */
export function topLineOf(page) {
    const scroller = line?.page === page && line.node.isConnected && scrollerOf(page)
    if (!scroller) return null
    const text = textOf(page)
    return { path: pathTo(text, line.node), offset: line.offset, below: topAt(line) - edgeOf(scroller, text) }
}

let stopHolding = null

/** Brings the line that topLineOf gave back to its place in `page`, or as near as
 *  it goes, and again whenever a picture that comes in moves it, until the
 *  person goes on. From then on it is the line that keepTopLine keeps. */
export function holdLine(page, noted) {
    stopHolding?.()
    const goesOn = new AbortController()
    const sizes = new ResizeObserver(hold)
    stopHolding = () => {
        goesOn.abort()
        sizes.disconnect()
    }
    function hold() {
        if (!page.isConnected) return stopHolding()
        const node = nodeAt(page, noted.path)
        if (!node) return
        line = { ...noted, page, node }
        keepTopLine()
    }
    hold()
    for (const element of (scrollerOf(page) ?? textOf(page)).children) sizes.observe(element)
    for (const type of ['pointerdown', 'wheel', 'keydown', 'resize']) {
        window.addEventListener(type, stopHolding, { capture: true, passive: true, signal: goesOn.signal })
    }
}

/** Brings the line at the top back there after the open page was laid out anew. */
export const keepTopLine = () => keep?.()

/** Follows which line of the written page on screen is at the top. `keep` is
 *  called once the other layout is in place and brings that line back there. */
export function followTopLine() {
    let timer = null

    function note(page) {
        timer = null
        if (!page.isConnected) return
        // Not the element that sent the event, which can be the one that no longer scrolls after a turn.
        const scroller = scrollerOf(page)
        if (!scroller) return
        // Still where `keep` put it. Noting it again would lose up to a line on every turn.
        if (line?.page === page && line.node.isConnected && line.keptAt === scroller.scrollTop) return
        const text = textOf(page)
        const [box, view] = [text, page].map((element) => element.getBoundingClientRect())
        const edge = edgeOf(scroller, text)
        // The middle of what shows, as the text can be wider than the page.
        const middle = (Math.max(box.left, view.left) + Math.min(box.right, view.right)) / 2
        const caret = scroller.scrollTop > 0 && caretAt(middle, edge + 2)
        line = caret && text.contains(caret.node) ? { ...caret, page, path: pathTo(text, caret.node), below: topAt(caret) - edge } : null
    }

    function onScroll({ target }) {
        const page = !timer && target.closest?.(WRITTEN)
        if (page) timer = setTimeout(note, NOTE_EVERY, page)
    }

    document.addEventListener('scroll', onScroll, true)
    keep = () => {
        clearTimeout(timer)
        timer = null
        const scroller = line?.page.isConnected && scrollerOf(line.page)
        if (!scroller) return
        if (!line.node.isConnected) line.node = nodeAt(line.page, line.path)
        if (!line.node) return
        scroller.scrollTop += topAt(line) - edgeOf(scroller, textOf(line.page)) - line.below
        line.keptAt = scroller.scrollTop
    }
    return {
        keep,
        stop() {
            keep = null
            line = null
            clearTimeout(timer)
            document.removeEventListener('scroll', onScroll, true)
        },
    }
}
