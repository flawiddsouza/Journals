// A phone's keyboard covers the bottom of the window without making it
// smaller. This keeps the part still in sight in two CSS variables, so the bar
// and the sheets stand on the keyboard and lists scroll to their end.

const EDITABLE = '[contenteditable]:not([contenteditable="false"]), input, textarea'

// Room for a browser bar coming and going, which is no keyboard.
const BROWSER_BAR = 100

const LAYS_OUT_TEXT = ['font', 'letterSpacing', 'padding', 'border']

/** Where the caret is in a text box, which only a copy of its text can tell. */
function caretInTextBox(box) {
    const style = getComputedStyle(box)
    const copy = document.createElement('div')
    const mark = document.createElement('span')
    LAYS_OUT_TEXT.forEach((name) => (copy.style[name] = style[name]))
    Object.assign(copy.style, { position: 'fixed', visibility: 'hidden', width: `${box.offsetWidth}px`, whiteSpace: 'pre-wrap', overflowWrap: 'break-word' })
    copy.append(box.value.slice(0, box.selectionEnd), mark, box.value.slice(box.selectionEnd))
    document.body.append(copy)
    const { top, height } = mark.getBoundingClientRect()
    const below = top - copy.getBoundingClientRect().top
    copy.remove()
    return { top: box.getBoundingClientRect().top + below - box.scrollTop, height }
}

// The line being typed stays above the keyboard once the page got shorter.
function keepCaretInSight() {
    const field = document.activeElement
    if (!field?.closest(EDITABLE)) return
    let scroller = field.parentElement
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement
    if (!scroller) return
    const selection = window.getSelection()
    const range = selection.rangeCount && field.contains(selection.focusNode) ? selection.getRangeAt(0) : null
    const caret = field.matches('textarea') ? caretInTextBox(field) : (range?.getClientRects()[0] ?? field.getBoundingClientRect())
    const below = caret.top + Math.min(caret.height, 40) + 16 - scroller.getBoundingClientRect().bottom
    if (below > 0) scroller.scrollTop += below + 24
}

/** `turned` is called once the page is laid out for a new width, and
 *  `keyboardClosed` when the keyboard went away, by the phone's own Back or its
 *  own button. The field keeps the focus then. */
export function followPhoneViewport(turned, keyboardClosed) {
    const viewport = window.visualViewport
    const root = document.documentElement
    let height = 0
    let width = root.clientWidth
    // The window's own height, which a keyboard leaves alone.
    let windowHeight = root.clientHeight
    // The most in sight in a window of this size, which is without a keyboard.
    let tallest = 0
    const measure = () => {
        // Zooming in with two fingers shows less of the page and must not lay it out again.
        const zoom = viewport?.scale ?? 1
        const next = viewport ? Math.round(viewport.height * zoom) : window.innerHeight
        root.style.setProperty('--phone-height', `${next}px`)
        if (zoom === 1) root.style.setProperty('--phone-top', `${viewport?.offsetTop ?? 0}px`)
        // A turn changes the width and a keyboard doesn't. Without a keyboard the
        // caret can be far from what is being read.
        const isTurn = root.clientWidth !== width
        if (isTurn) turned()
        if (isTurn || root.clientHeight !== windowHeight) tallest = 0
        if (height && height < tallest - BROWSER_BAR && next >= tallest - BROWSER_BAR) keyboardClosed()
        tallest = Math.max(tallest, next)
        if (isTurn ? next < window.innerHeight : next < height) keepCaretInSight()
        width = root.clientWidth
        windowHeight = root.clientHeight
        height = next
    }
    measure()
    const target = viewport ?? window
    target.addEventListener('resize', measure)
    target.addEventListener('scroll', measure)
    return () => {
        target.removeEventListener('resize', measure)
        target.removeEventListener('scroll', measure)
        root.style.removeProperty('--phone-height')
        root.style.removeProperty('--phone-top')
    }
}
