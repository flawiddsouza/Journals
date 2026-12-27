// A phone's keyboard covers the bottom of the window without making it
// smaller. This keeps the part still in sight in two CSS variables, so the bar
// and the sheets stand on the keyboard and lists scroll to their end.

const EDITABLE = '[contenteditable]:not([contenteditable="false"]), input, textarea'

// The line being typed stays above the keyboard once the page got shorter.
function keepCaretInSight() {
    const field = document.activeElement
    const scroller = field?.closest(EDITABLE) && field.closest('.journal-page-container')
    if (!scroller) return
    const selection = window.getSelection()
    const range = selection.rangeCount && field.contains(selection.focusNode) ? selection.getRangeAt(0) : null
    const caret = range?.getClientRects()[0] ?? field.getBoundingClientRect()
    const below = caret.top + Math.min(caret.height, 40) + 16 - scroller.getBoundingClientRect().bottom
    if (below > 0) scroller.scrollTop += below + 24
}

/** `turned` is called once the page is laid out for a new width. */
export function followPhoneViewport(turned) {
    const viewport = window.visualViewport
    const root = document.documentElement
    let height = 0
    let width = root.clientWidth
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
        if (isTurn ? next < window.innerHeight : next < height) keepCaretInSight()
        width = root.clientWidth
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
