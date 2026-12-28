// Where a place in a text went when the text was changed on another device.

import { diffArrays } from 'diff'

// Whole lines are compared first, then words within those that changed.
const PIECES = [/[^\n]*\n|[^\n]+/g, /[\p{L}\p{N}_]+|[^]/gu]
// A page changed from top to bottom takes too long to compare piece by piece.
const LONGEST_MS = 150

// The end of what is new, for a place inside what was replaced.
function placeByEnds(before, after, at) {
    const longest = Math.min(before.length, after.length)
    let start = 0
    while (start < longest && before[start] === after[start]) start++
    if (at <= start) return at
    let end = 0
    while (end < longest - start && before.at(-1 - end) === after.at(-1 - end)) end++
    return after.length - Math.min(end, before.length - at)
}

// `[{ before, after, isKept }]`: the two in order, with what one has in place of
// the other side by side. Null when they are too different to say.
function compare(before, after) {
    const parts = diffArrays(before, after, { timeout: LONGEST_MS })
    if (!parts) return null
    const runs = []
    for (const { value, added, removed } of parts) {
        const isKept = !added && !removed
        if (isKept || !runs.length || runs.at(-1).isKept) runs.push({ before: [], after: [], isKept })
        const run = runs.at(-1)
        if (!added) run.before = run.before.concat(value)
        if (!removed) run.after = run.after.concat(value)
    }
    return runs
}

/** Where position `at` of the text `before` is in the text `after`. It stays
 *  behind the letter it was behind, or, at the start of a line, before the letter
 *  it was before. When that letter is gone it is where the letter was. */
export function placeIn(before, after, at, [pieces, ...smaller] = PIECES) {
    if (!pieces) return placeByEnds(before, after, at)
    const runs = compare(before.match(pieces) ?? [], after.match(pieces) ?? [])
    if (!runs) return placeByEnds(before, after, at)
    const isLineStart = at < before.length && (at === 0 || before[at - 1] === '\n')
    const letter = isLineStart ? at : at - 1
    let [start, startAfter] = [0, 0]
    for (const [index, run] of runs.entries()) {
        const [text, textAfter] = [run.before.join(''), run.after.join('')]
        const end = start + text.length
        if (letter < end) {
            if (run.isKept) return startAfter + at - start
            // Right before a word that is still there.
            if (!smaller.length && at === end && index < runs.length - 1) return startAfter + textAfter.length
            return startAfter + placeIn(text, textAfter, at - start, smaller)
        }
        start = end
        startAfter += textAfter.length
    }
    return after.length
}

/** Where a selection is in the text `after`, `[anchor, focus]`. When something in
 *  the selected words changed, only its moving end is left: the next letter would
 *  replace words that nobody here has seen. */
export function selectionIn(before, after, anchor, focus) {
    const [anchorAfter, focusAfter] = [anchor, focus].map((at) => placeIn(before, after, at))
    const words = (text, ...ends) => text.slice(Math.min(...ends), Math.max(...ends))
    const isSame = words(before, anchor, focus) === words(after, anchorAfter, focusAfter)
    return [isSame ? anchorAfter : focusAfter, focusAfter]
}

const cellsOf = (row) => Object.entries(row).filter(([, value]) => value !== '' && value !== null && value !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))

/** The index in `after` of the row that `before[index]` is now, or -1 when it is
 *  gone or nothing says for sure which one it is. Rows are objects of cells, with
 *  nothing else to tell them apart. */
export function rowIn(before, after, index) {
    const runs = compare(...[before, after].map((rows) => rows.map((row) => JSON.stringify(cellsOf(row)))))
    let [start, startAfter] = [0, 0]
    for (const run of runs ?? [{ before, after }]) {
        const end = start + run.before.length
        if (index < end) return run.isKept ? startAfter + index - start : changedRow(before, after, index, startAfter, startAfter + run.after.length)
        start = end
        startAfter += run.after.length
    }
    return -1
}

// Which row of `after`, from `start` up to `end`, is `before[index]` with changed
// cells. A letter in the wrong row would change another record, and a row like it
// can have come in its place. So more than half of its letters are still there,
// with a value among them that no other row has in that column.
function changedRow(before, after, index, start, end) {
    const cells = cellsOf(before[index])
    const length = (cells) => cells.reduce((sum, [, value]) => sum + String(value).length, 0)
    const isOwn = ([name, value]) => [before, after].every((rows) => rows.filter((row) => isSameText(value, row[name])).length === 1)
    const found = after.slice(start, end).findIndex((row) => {
        const kept = cells.filter(([name, value]) => isSameText(value, row[name]))
        return length(kept) * 2 > length(cells) && kept.some(isOwn)
    })
    return found < 0 ? found : start + found
}

/** Whether place `at` of the text `before` and `atAfter` of `after` are in the same
 *  line, for a text whose lines are records of their own, such as tasks. */
export function isInSameLine(before, after, at, atAfter) {
    const rows = (text) => text.split('\n').map((line) => ({ line }))
    const indexOf = (text, at) => text.slice(0, at).split('\n').length - 1
    return rowIn(rows(before), rows(after), indexOf(before, at)) === indexOf(after, atAfter)
}

// Whether they are the same, or one is the other with words added.
function isSameText(value, other) {
    if (value === other) return true
    const [words, more] = [value, other].map((text) => String(text ?? '').match(/[\p{L}\p{N}_]+/gu) ?? []).sort((a, b) => a.length - b.length)
    let found = 0
    for (const word of more) if (word === words[found]) found++
    return words.length > 0 && found === words.length
}
