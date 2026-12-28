// Someone writes in a page while another device saves it. The page is loaded
// again in place, which takes away the field they write in. This puts the caret,
// or the selection, back at the same text, and types what they typed meanwhile.

import { TextSelection } from '@tiptap/pm/state'
import { tick } from 'svelte'
import { focusAt, keepSelection } from './phoneWriting.js'
import { isInSameLine, placeIn, selectionIn } from './textPlace.js'

const EDITABLE = '[contenteditable]:not([contenteditable="false"])'
const PLAIN_FIELD = 'textarea, input:not([type="checkbox"])'

// The element that holds the fields of each page on screen, and what notes and
// opens them.
const keepers = new Map()
// `{ content, noted, found }` while a page is loaded again under someone's caret.
let waiting = null
// Has the focus meanwhile, and takes what is typed.
let typing = null

/** Action: `keeper.note()` tells which field in `element` is written in and where,
 *  and `keeper.open(noted)` puts the caret there once the page was loaded again, and
 *  answers whether it did. Without a `keeper` the fields are found by their text.
 *  It is null for as long as the fields are not there. */
export function keepsCaret(element, keeper = textCaret(element)) {
    const set = (keeper) => {
        if (!keeper) return keepers.delete(element)
        keepers.set(element, keeper)
        // What is drawn along with it is there then.
        tick().then(() => {
            if (waiting?.content.contains(element)) waiting.found?.(keeper)
        })
    }
    set(keeper)
    return { update: set, destroy: () => keepers.delete(element) }
}

/** Where someone writes under `content`, or null when nobody does. */
export function noteCaret(content) {
    if (waiting?.content === content) return waiting.noted
    const field = document.activeElement
    if (!content?.contains(field) || !field.matches(`${EDITABLE}, ${PLAIN_FIELD}`)) return null
    const keeper = [...keepers].find(([element]) => element.contains(field))?.[1]
    return keeper?.note(field) ?? null
}

/** Puts the caret back where noteCaret found it, once `shown` resolves and the
 *  fields are there. Call it when the old ones are about to go. */
export async function returnCaret(content, noted, shown) {
    const own = { content, noted }
    waiting = own
    const found = new Promise((resolve) => (own.found = resolve))
    await tick()
    if (waiting !== own) return
    takeTyping()
    await shown
    // A load that failed is tried again, and only then are they there.
    const keeper = [...keepers].find(([element]) => content.contains(element))?.[1] ?? (await found)
    if (waiting !== own) return
    const typed = typing
    waiting = typing = null
    const field = document.activeElement
    const isLeft = field !== typed
    const goBack = field.isContentEditable ? keepSelection(field) : () => field.focus({ preventScroll: true })
    const isOpen = await keeper.open(noted)
    typed.remove()
    if (isOpen) await typeIn(content, typed.value)
    if (!isLeft) return
    document.activeElement.blur()
    if (field !== document.body) goBack()
}

/** The page under `content` is left. */
export function dropCaret(content) {
    if (waiting?.content !== content) return
    const typed = typing
    waiting = typing = null
    typed?.remove()
}

function takeTyping() {
    if (typing) return
    typing = document.createElement('textarea')
    typing.setAttribute('aria-label', 'The page is loading')
    typing.setAttribute('autocapitalize', 'none')
    typing.style.cssText = 'position: fixed; top: 0; left: 0; width: 1px; height: 1px; padding: 0; border: 0; opacity: 0; font-size: 16px; pointer-events: none'
    // Something else was tapped or opened. What was typed still goes in, without
    // the caret. A window that is left keeps its field.
    typing.addEventListener('blur', ({ target }) => {
        if (target === typing && document.activeElement !== target && !target.value) dropCaret(waiting.content)
    })
    // They lead to another line or row, and what is typed next belongs there.
    typing.addEventListener('keydown', (event) => {
        if (event.isComposing || !(/^(Arrow|Home|End|Page|Tab)/.test(event.key) || (event.key === 'Enter' && event.ctrlKey))) return
        event.preventDefault()
        event.target.blur()
    })
    document.body.append(typing)
    typing.focus({ preventScroll: true })
}

/** Keeps the selection of the field that has the focus while an editor starts that
 *  clears it. Returns a function that ends this. */
export function guardSelection() {
    const field = document.activeElement
    if (field !== typing && !field.isContentEditable) return () => {}
    const keep = () => (field === typing ? () => field.setSelectionRange(field.value.length, field.value.length) : keepSelection(field))
    let giveBack = keep()
    const look = () => {
        if (document.activeElement !== field) return
        if (window.getSelection().rangeCount) giveBack = keep()
        else giveBack()
    }
    document.addEventListener('selectionchange', look)
    return () => {
        look()
        document.removeEventListener('selectionchange', look)
    }
}

async function typeIn(content, text) {
    for (const [index, line] of text.split('\n').entries()) {
        if (index > 0) {
            const press = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true })
            if (document.activeElement.dispatchEvent(press)) document.execCommand('insertParagraph')
            await tick()
            // It closes a card's title.
            if (!content.contains(document.activeElement)) return
        }
        if (line) document.execCommand('insertText', false, line)
    }
}

// ---- fields found by their text

const isInline = (node) => node.nodeType !== 1 || getComputedStyle(node).display.startsWith('inline')
// The caret can stand before or behind these, not in them.
const isWhole = (node) => node.contentEditable === 'false' || /^(br|img|hr|input|video|audio|iframe|svg)$/i.test(node.nodeName)

/** The text of every field in `element`, with a line break around each block and
 *  behind each field. `pieces` tell which node has which part of it, and `places`
 *  where in it the `points`, each `{ node, offset }`, are. */
function readText(element, points = []) {
    let text = ''
    let start = 0
    const pieces = []
    const places = points.map(() => null)
    const note = (isAt, place) => points.forEach((point, index) => isAt(point) && (places[index] ??= place(point)))
    const add = (node, words, isText) => {
        pieces.push({ node, start: text.length, end: text.length + words.length, isText })
        text += words
    }
    const breakLine = () => {
        if (text.length > start && !text.endsWith('\n')) text += '\n'
    }
    function read(node) {
        const at = text.length
        if (node.nodeType === 3) {
            note((point) => point.node === node, ({ offset }) => at + offset)
            return add(node, node.data, true)
        }
        if (node.nodeType !== 1) return
        if (isWhole(node)) {
            add(node, node.nodeName === 'BR' ? '\n' : node.textContent.replaceAll('\n', ' ') || '\ufffc')
            return note((point) => node.contains(point.node), () => (node.nodeName === 'BR' ? at : text.length))
        }
        for (const [index, child] of [...node.childNodes].entries()) {
            const isBlock = !isInline(child)
            if (isBlock) breakLine()
            note((point) => point.node === node && point.offset === index, () => text.length)
            read(child)
            if (isBlock) breakLine()
        }
        // The line break that ends the last line does not start another one.
        const isAfterBreak = node.lastChild && text.length > start && text.endsWith('\n')
        note((point) => point.node === node, () => text.length - (isAfterBreak ? 1 : 0))
    }

    const fields = element.matches(EDITABLE) ? [element] : [...element.querySelectorAll(`${EDITABLE}, ${PLAIN_FIELD}`)]
    for (const field of fields) {
        if (field !== element && field.parentElement.closest(EDITABLE)) continue
        start = text.length
        if (field.matches(PLAIN_FIELD)) {
            note((point) => point.node === field, ({ offset }) => start + offset)
            add(field, field.value, true)
        } else {
            read(field)
            if (!field.childNodes.length) add(field, '', true)
        }
        if (text.length === start || !text.endsWith('\n')) text += '\n'
    }
    return { text, pieces, places }
}

function pointAt(pieces, place) {
    const texts = pieces.filter(({ isText }) => isText)
    const piece =
        texts.find(({ start, end }) => start < place && place <= end) ??
        texts.find(({ start }) => start === place) ??
        pieces.find(({ start }) => start === place) ??
        pieces.findLast(({ start }) => start < place)
    if (!piece) return null
    const { node, start, end, isText } = piece
    if (isText) return { node, offset: Math.min(place, end) - start }
    return { node: node.parentNode, offset: [...node.parentNode.childNodes].indexOf(node) + (place > start ? 1 : 0) }
}

/** The keeper of the caret in `element`, an editable text or what holds several.
 *  With `hasRecords` each line is a record of its own, and when the one with the
 *  caret is gone, the caret does not go to another. */
export const textCaret = (element, { hasRecords = false } = {}) => ({
    note() {
        const field = document.activeElement
        const { anchorNode, anchorOffset, focusNode, focusOffset } = window.getSelection()
        const [backward, first, last] = [field.selectionDirection === 'backward', field.selectionStart, field.selectionEnd]
        const points = field.matches(PLAIN_FIELD)
            ? [{ node: field, offset: backward ? last : first }, { node: field, offset: backward ? first : last }]
            : [{ node: anchorNode, offset: anchorOffset }, { node: focusNode, offset: focusOffset }]
        const { text, places: [anchor, focus] } = readText(element, points)
        return focus === null ? null : { text, anchor: anchor ?? focus, focus }
    },
    open(noted) {
        if (!noted) return false
        const { text, pieces } = readText(element)
        const places = selectionIn(noted.text, text, noted.anchor, noted.focus)
        if (hasRecords && !isInSameLine(noted.text, text, noted.focus, places[1])) return false
        const [anchor, focus] = places.map((place) => pointAt(pieces, place))
        if (!focus) return false
        const parent = focus.node.nodeType === 1 ? focus.node : focus.node.parentElement
        const field = parent.closest(`${EDITABLE}, ${PLAIN_FIELD}`)
        const isOneField = field.contains(anchor.node)
        field.focus({ preventScroll: true })
        if (field.matches(PLAIN_FIELD)) {
            const ends = [isOneField ? anchor.offset : focus.offset, focus.offset]
            field.setSelectionRange(Math.min(...ends), Math.max(...ends), ends[1] < ends[0] ? 'backward' : 'forward')
        } else {
            const from = isOneField ? anchor : focus
            window.getSelection().setBaseAndExtent(from.node, from.offset, focus.node, focus.offset)
        }
        return true
    },
})

// ---- ProseMirror

// One letter for each position of the document, so a place in it is a position.
function textOfNode(node, isTop = true) {
    if (node.isText) return node.text
    if (node.isLeaf) return node.type.name === 'hardBreak' ? '\n' : '\ufffc'
    let text = ''
    node.forEach((child) => (text += textOfNode(child, false)))
    return isTop ? text : `\u0001${text}\n`
}

/** The keeper of the caret in a ProseMirror editor. `hasRecords` as in textCaret. */
export const editorCaret = (getEditor, { hasRecords = false } = {}) => ({
    note() {
        const { doc, selection } = getEditor().state
        return { text: textOfNode(doc), selection }
    },
    open({ text, selection }) {
        const { view } = getEditor()
        const { doc } = view.state
        const textNow = textOfNode(doc)
        // Whole tasks and cells of a table stay selected only when nothing in them
        // changed.
        const isText = selection instanceof TextSelection
        const [from, to] = isText
            ? [selection.anchor, selection.head]
            : [Math.min(...selection.ranges.map(({ $from }) => $from.pos)), Math.max(...selection.ranges.map(({ $to }) => $to.pos))]
        const [anchor, head] = selectionIn(text, textNow, from, to)
        if (hasRecords && !isInSameLine(text, textNow, to, head)) return false
        const map = (position) => placeIn(text, textNow, position)
        const isSame = selection.empty || anchor !== head
        focusAt(view, !isText && isSame
            ? selection.getBookmark().map({ map, mapResult: (position) => ({ pos: map(position), deleted: false }) }).resolve(doc)
            : TextSelection.between(doc.resolve(anchor), doc.resolve(head)))
        return true
    },
})
