import { describe, expect, it } from 'vitest'
import { isInSameLine, placeIn, rowIn, selectionIn } from './textPlace.js'

// "|" stands for the caret.
function moved(before, after) {
    const at = placeIn(before.replace('|', ''), after, before.indexOf('|'))
    return `${after.slice(0, at)}|${after.slice(at)}`
}

describe('placeIn', () => {
    it.each([
        ['nothing changed', 'One\nTw|o\nThree\n', 'One\nTwo\nThree\n', 'One\nTw|o\nThree\n'],
        ['a line came above', 'One\nTw|o\n', 'New\nOne\nTwo\n', 'New\nOne\nTw|o\n'],
        ['a line came right above the start of a line', 'One\n|Two\n', 'One\nNew\nTwo\n', 'One\nNew\n|Two\n'],
        ['a line came below an empty one', 'One\n|\nTwo\n', 'One\n\nNew\nTwo\n', 'One\n|\nNew\nTwo\n'],
        ['a line came above an empty one', 'One\n|\nTwo\n', 'One\nNew\n\nTwo\n', 'One\nNew\n|\nTwo\n'],
        ['words came behind the caret', 'One two|\n', 'One two three\n', 'One two| three\n'],
        ['words came before the caret', 'One two|\n', 'So one two\n', 'So one two|\n'],
        ['words changed on both sides', 'The cat sat| on the mat\n', 'A cat sat on the rug\n', 'A cat sat| on the rug\n'],
        ['the line changed and got neighbours', 'One\nTwo th|ree\n', 'One\nNew\nTwo big three\nNewer\n', 'One\nNew\nTwo big th|ree\nNewer\n'],
        ['the word itself was corrected', 'I reci|eve it\n', 'I receive it\n', 'I recei|ve it\n'],
        ['the word before the caret is gone', 'One two| three\n', 'One three\n', 'One |three\n'],
        ['the line is gone', 'One\nTw|o\nThree\n', 'One\nThree\n', 'One\n|Three\n'],
        ['the last line is gone', 'One\nTw|o\n', 'One\n', 'One\n|'],
        ['the line says something else', 'One\nTw|o\nThree\n', 'One\nZebra\nThree\n', 'One\nZebra|\nThree\n'],
        ['there was no text', '|\n', 'New\n', 'New|\n'],
    ])('%s', (_, before, after, expected) => expect(moved(before, after)).toBe(expected))

    it('answers soon for a long text that changed from top to bottom', () => {
        const text = (word) => Array.from({ length: 20000 }, (_, i) => `${word}${i * 7}`).join('\n')
        const started = performance.now()
        expect(placeIn(text('a'), text('b'), 5000)).toBeGreaterThan(0)
        expect(performance.now() - started).toBeLessThan(2000)
    })
})

it('finds a place in one line of very many words', () => {
    const before = 'word '.repeat(200_000)
    expect(placeIn(before, `New ${before}`, 500_002)).toBe(500_006)
})

describe('selectionIn', () => {
    const select = (before, after) => {
        const [first, last] = [before.indexOf('['), before.indexOf(']') - 1]
        const [from, to] = selectionIn(before.replace(/[[\]]/g, ''), after, first, last)
        return after.slice(from, to) || to
    }
    it('keeps the selected words', () => expect(select('One [two three] four', 'New\nOne two three five')).toBe('two three'))
    it('leaves the caret at the end when something in them changed', () => expect(select('One [two three] four', 'One two big three four')).toBe(17))
})

describe('isInSameLine', () => {
    const isKept = (before, after) => isInSameLine(before.replace('|', ''), after, before.indexOf('|'), placeIn(before.replace('|', ''), after, before.indexOf('|')))
    it.each([
        ['lines came around it', 'One\nTw|o\n', 'New\nOne\nTwo\nNewer\n', true],
        ['words were added to it', 'One\nTw|o\nThree\n', 'One\nTwo big\nThree\n', true],
        ['it is empty and a line came above', 'One\n|\nTwo\n', 'One\nNew\n\nTwo\n', true],
        ['it is gone', 'One\nTw|o\nThree\n', 'One\nThree\n', false],
        ['another came in its place', 'One\n12| rent\nThree\n', 'One\n30 food\nThree\n', false],
    ])('%s', (_, before, after, expected) => expect(isKept(before, after)).toBe(expected))
})

describe('rowIn', () => {
    const rows = (text) => text.split(' ').map((row) => Object.fromEntries(row.split(',').map((value, i) => [`c${i}`, value])))
    it.each([
        ['same place', 'a b c', 'a b c', 1, 1],
        ['rows came above', 'a b c', 'x y a b c', 1, 3],
        ['another cell of the row changed', 'milk,open bread,open', 'milk,open bread,done', 1, 1],
        ['the row changed and one came above', 'milk,1 eggs,2 rice,3', 'milk,1 tea,7 eggs,9 rice,3', 1, 2],
        ['words were added to the cell that tells it apart', 'milk,open eggs,open', 'milk,open six-eggs,open', 1, 1],
        ['words were added to its only cell', 'milk eggs', 'milk six-eggs', 1, 1],
        ['the row is gone', 'a b c', 'a c', 1, -1],
        ['the row is gone and the next one changed', 'a,open b,open c,open', 'a,open z,open', 1, -1],
        ['another record came in place of the row', 'a,1 b,2 c,3', 'a,1 z,9 c,3', 1, -1],
        ['a record with the same state came in its place', 'milk,open eggs,open', 'milk,open rice,open', 1, -1],
        ['a record with the same amount came in its place', 'milk,1 eggs,20', 'milk,1 rice,20', 1, -1],
        ['two rows have what told it apart', 'milk,open eggs,open', 'milk,open eggs,done eggs,late', 1, -1],
        ['its only cell says something else', 'milk eggs', 'milk rice', 1, -1],
        ['one of several empty rows', 'a , ,', 'x a , ,', 2, 3],
    ])('%s', (_, before, after, index, expected) => expect(rowIn(rows(before), rows(after), index)).toBe(expected))
})
