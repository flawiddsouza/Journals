// Flat Page and Flat Page v2 scroll title and all on a phone, and only their
// text scrolls otherwise. So the browser can't keep the place itself when a
// phone is turned and the layout changes. By the time the app hears of the
// turn the text is wrapped anew, so the line at the top is noted on scrolling.

const WRITTEN = 'main:is(.PageType-FlatPage, .PageType-FlatPageV2)'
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

// What scrolls the text of `page` in the layout it has now.
function scrollerOf(page) {
    for (let element = page.querySelector('.page-container'); element; element = element.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight) return element
        if (element === page) break
    }
    return null
}

/** Follows which line of the written page on screen is at the top. `keep` is
 *  called once the other layout is in place and brings that line back there. */
export function followTopLine() {
    let line = null
    let timer = null

    function note(page) {
        timer = null
        if (!page.isConnected) return
        // Not the element that sent the event, which can be the one that no longer scrolls after a turn.
        const scroller = scrollerOf(page)
        if (!scroller) return
        // Still where `keep` put it. Noting it again would lose up to a line on every turn.
        if (line?.keptAt === scroller.scrollTop) return
        const text = page.querySelector('.page-container')
        const box = text.getBoundingClientRect()
        const caret = scroller.scrollTop > 0 && caretAt(box.left + box.width / 2, topOf(scroller) + 2)
        line = caret && text.contains(caret.node) ? { ...caret, page, path: pathTo(text, caret.node), below: topAt(caret) - topOf(scroller) } : null
    }

    function onScroll({ target }) {
        const page = !timer && target.closest?.(WRITTEN)
        if (page) timer = setTimeout(note, NOTE_EVERY, page)
    }

    document.addEventListener('scroll', onScroll, true)
    return {
        keep() {
            clearTimeout(timer)
            timer = null
            const scroller = line?.page.isConnected && scrollerOf(line.page)
            if (!scroller) return
            if (!line.node.isConnected) line.node = line.path.reduce((node, index) => node?.childNodes[index], line.page.querySelector('.page-container'))
            if (!line.node) return
            scroller.scrollTop += topAt(line) - topOf(scroller) - line.below
            line.keptAt = scroller.scrollTop
        },
        stop() {
            clearTimeout(timer)
            document.removeEventListener('scroll', onScroll, true)
        },
    }
}
