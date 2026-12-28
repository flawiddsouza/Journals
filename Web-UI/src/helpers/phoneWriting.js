// Writing in a page on a phone: which field has the caret, and the buttons for
// it that stand on the keyboard in place of the bar.

import { Selection } from '@tiptap/pm/state'
import { format } from 'date-fns'
import { get, writable } from 'svelte/store'
import { onPhoneBack } from './phoneBack.js'
import { phoneFrame } from './phoneFrame.js'

/** `{ hint, tools, more }` while a page is written in, else null. `hint` is a word
 *  for what is written in, such as "Card". A tool is `{ label, run }` with an
 *  `icon` or the `word` it shows. `more` are the tools behind the plus button. A
 *  table's cell has `{ cell }` instead, for CellBar. A page whose fields open for
 *  writing has `noteField(field)` and `openField(noted)`, for when it is loaded
 *  again in place. */
export const writing = writable(null)

const FIELD = '[contenteditable]:not([contenteditable="false"]), textarea, input:not([type="checkbox"])'
// Written pages without buttons of their own here. They still get Done.
const PLAIN = 'main:is(.PageType-RichText, .PageType-VersatileCalculator) > .journal-page-entries'
const TICK_BOX = '.task-list-item > label'
// The editors tell of a tick by taking the focus a moment after it.
const TICKING_MS = 700

// The text of each open editor, and its tools.
const editors = new Map()
let field = null
let backDone = null
let ticking = false
let tickTimer = null

/** Action: gives the bar `offer` while the caret is in `element`. It stands before
 *  an action that puts the caret there. */
export function writingTools(element, offer) {
    editors.set(element, offer)
    return {
        update(changed) {
            editors.set(element, changed)
            if (element.contains(document.activeElement)) follow(true)
        },
        destroy() {
            editors.delete(element)
            follow()
        },
    }
}

const offerAround = (element) => [...editors].find(([text]) => text.contains(element))?.[1]

function offerFor(element) {
    if (!element?.matches?.(FIELD)) element = element?.closest?.('[contenteditable]:not([contenteditable="false"])')
    if (!element) return null
    if (element.matches('h1.journal-page-title')) return { hint: 'Page name', tools: [], more: [] }
    for (const [text, offer] of editors) if (text.contains(element)) return offer && { more: [], ...offer }
    return element.closest(PLAIN) ? { tools: [], more: [] } : null
}

function follow(offerChanged = false) {
    const active = document.activeElement
    const offer = get(phoneFrame) ? offerFor(active) : null
    if (offer && active === field && !offerChanged) return
    field = offer ? active : null
    writing.set(offer)
    if (offer) backDone ??= onPhoneBack(stopWriting, { escape: false, onPage: true })
    else {
        backDone?.()
        backDone = null
    }
}

/** Closes the keyboard. */
export function stopWriting() {
    if (field?.isConnected && document.activeElement === field) field.blur()
    follow()
}

/** Follows the caret for as long as the phone layout shows. */
export function followWriting() {
    const onFocusin = () => {
        if (ticking && offerFor(document.activeElement)) document.activeElement.blur()
        else follow()
    }
    // The focus may only be on its way from the title to the text.
    const onFocusout = () => setTimeout(() => follow())
    // A box is ticked without the keyboard coming up, and with it staying up.
    const onPointerdown = ({ target }) => {
        clearTimeout(tickTimer)
        ticking = !field && Boolean(target.closest?.(TICK_BOX))
        if (ticking) tickTimer = setTimeout(() => (ticking = false), TICKING_MS)
    }
    document.addEventListener('focusin', onFocusin)
    document.addEventListener('focusout', onFocusout)
    document.addEventListener('pointerdown', onPointerdown, true)
    follow()
    return () => {
        document.removeEventListener('focusin', onFocusin)
        document.removeEventListener('focusout', onFocusout)
        document.removeEventListener('pointerdown', onPointerdown, true)
        clearTimeout(tickTimer)
        ticking = false
        field = null
        writing.set(null)
        backDone?.()
        backDone = null
    }
}

// ---- which page opens with the caret in it

let madePageId = null

/** The page just made on the phone, which opens ready to be written in. */
export const writeFirstIn = (pageId) => (madePageId = pageId)

/** Whether an editor takes the focus when its page opens. A phone would cover
 *  half of a page opened for reading with its keyboard. */
export function opensWithCaret(pageId) {
    if (!get(phoneFrame)) return true
    if (pageId !== madePageId) return false
    madePageId = null
    return true
}

/** Puts the caret at the end of a ProseMirror `editor` as its page opens, so
 *  that a click made meanwhile counts. ProseMirror looks at the caret again 20 ms
 *  after it got the focus, and puts back the one it knows, over that of a click
 *  it has not heard of yet. The focus given here sets the caret itself, so it
 *  needs no second look. prosemirror-view 1.42.9 looks only when it has to, and
 *  `skipSecondLook` can go with it. */
export function openAtEnd({ view }) {
    const skipSecondLook = () => {
        view.focused = true
        view.dom.classList.add('ProseMirror-focused')
    }
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)))
    view.dom.addEventListener('focus', skipSecondLook, true)
    // At once: `editor.commands.focus` waits for the next frame, and would put
    // the caret back over a click made before it.
    view.focus()
    view.dom.removeEventListener('focus', skipSecondLook, true)
}

// ---- the caret of a page that is loaded again in place

const childIndex = (node) => Array.prototype.indexOf.call(node.parentNode.childNodes, node)

/** Where the caret is under `content`, or null when nobody writes there. */
export function noteCaret(content) {
    const noteField = field && content?.contains(field) && offerAround(field)?.noteField
    if (noteField) return { noted: noteField(field) }
    const { focusNode, focusOffset } = window.getSelection()
    if (!get(writing) || !field || !content?.contains(field) || !field.contains(focusNode)) return null
    const path = []
    for (let node = focusNode; node !== content; node = node.parentNode) path.unshift(childIndex(node))
    return { path, offset: focusOffset }
}

export function returnCaret(content, { noted, path, offset }) {
    // Something else was opened or tapped meanwhile.
    if (document.activeElement !== document.body) return
    if (noted) return [...editors].find(([text]) => content.contains(text))?.[1]?.openField?.(noted)
    let node = content
    for (const index of path) node = node.childNodes[Math.min(index, node.childNodes.length - 1)] ?? node
    const element = node.nodeType === 1 ? node : node.parentElement
    const text = element?.closest('[contenteditable]:not([contenteditable="false"])')
    if (!text) return
    text.focus({ preventScroll: true })
    window.getSelection().collapse(node, Math.min(offset, node.nodeType === 1 ? node.childNodes.length : node.length))
}

// ---- what the tools share

/** The caret or selection now, and a function that brings it back after a
 *  dialog or the list of pages had the focus. */
export function keepSelection(element) {
    const selection = window.getSelection()
    const range = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null
    return () => {
        element.focus({ preventScroll: true })
        if (!range) return
        selection.removeAllRanges()
        selection.addRange(range)
    }
}

const STAMPS = [
    ['Date', 'DD-MMM-YY'],
    ['Time', '(hh:mm A) '],
    ['Date and time', 'DD-MMM-YY hh:mm A: '],
]

/** The tools for today's date and the time, as F11 and F12 insert them. */
export const stampTools = (insert) =>
    STAMPS.map(([label, pattern]) => ({ label, run: () => insert(format(new Date(), pattern)) }))

/** Set while a page is picked in the list of pages instead of opened. */
export const pagePick = writable(null)

/** Resolves to the page picked, or null when the list was closed. */
export const pickPage = () =>
    new Promise((resolve) => {
        pagePick.set((page) => {
            pagePick.set(null)
            resolve(page)
        })
    })

const isInline = (node) => node.nodeType !== 1 || getComputedStyle(node).display.startsWith('inline')

/** Whether the selection is in words outside any block, as the first line typed
 *  into an empty `editor` is, with a block below them. Behind a link at the end
 *  of such a line, Chrome types into the line below. */
export function isInBareLine(editor) {
    const nodes = [...editor.childNodes]
    const indexOf = (node, offset) => (node === editor ? offset - 1 : nodes.findIndex((each) => each.contains(node)))
    const range = window.getSelection().getRangeAt(0)
    const first = indexOf(range.startContainer, range.startOffset)
    const last = indexOf(range.endContainer, range.endOffset)
    return first >= 0 && nodes.findIndex((node, index) => index >= first && !isInline(node)) > last
}
