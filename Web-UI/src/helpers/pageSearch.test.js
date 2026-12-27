import { describe, expect, it } from 'vitest'
import { rankResults, snippetParts, toResult } from './pageSearch.js'

const named = (...names) => names.map((name, id) => ({ id, name }))
const order = (query, results) => rankResults(query, results).map(({ name }) => name)

describe('rankResults', () => {
    it('puts the start of a name first, then the start of a word, then the inside of one', () => {
        expect(order('bed', named('Embedded list', 'Garden beds', 'Bed linen'))).toEqual(['Bed linen', 'Garden beds', 'Embedded list'])
    })

    it('takes the words in any order and needs every one', () => {
        expect(order('beds plan', named('Plan for the beds', 'Plan for the garage', 'Beds'))).toEqual(['Plan for the beds'])
    })

    it('counts numbers as numbers', () => {
        expect(order('bed', named('Bed 10', 'bed 2', 'Bed 1'))).toEqual(['Bed 1', 'bed 2', 'Bed 10'])
    })

    it('finds the start of a name behind a mark in front of it', () => {
        expect(order('snack', named('A snack', '[$] Snacks'))).toEqual(['[$] Snacks', 'A snack'])
    })

    it('ranks a page found by its group, then one found in its text, last', () => {
        const results = [
            { id: 1, name: 'Weekly', snippet: 'the <mark>oven</mark>' },
            { id: 2, name: 'Repairs', parent_name: 'Oven' },
            { id: 3, name: 'Oven manual' },
        ]
        expect(rankResults('oven', results).map(({ id }) => id)).toEqual([3, 2, 1])
    })

    it('drops a page that no longer matches', () => {
        expect(order('bedx', named('Bed'))).toEqual([])
        expect(order(' ', named('Bed'))).toEqual([])
    })
})

it('shows a page inside a group by its own name', () => {
    expect(toResult({ name: 'Trips > Rome', parent_name: 'Trips' }).name).toBe('Rome')
    expect(toResult({ name: 'A > B', parent_name: null }).name).toBe('A > B')
})

describe('snippetParts', () => {
    const text = (snippet) => Object.values(snippetParts(snippet)).join('').trim()

    it('reads a Flat Page without its HTML', () => {
        expect(text('div>Paint&nbsp;the <b><mark>hall</mark></b> &amp; stairs</div><div>on Mon<b')).toBe('Paint the hall & stairs on Mon')
    })

    it('reads a page kept as JSON without its keys', () => {
        const snippet = '...type":"paragraph","content":[{"type":"text","text":"Bread and <mark>milk</mark> \\"fresh\\""}]},{"type":"paragraph","content":[{"type":"text","text":"Eggs"}]}...'
        expect(text(snippet)).toBe('Bread and milk "fresh" Eggs')
    })

    it('reads a table by its cells', () => {
        expect(text('{"items":[{"Item":"<b>Oak</b> <mark>table</mark>","Price":"40"},{"Item":"Lamp"')).toBe('Oak table 40 Lamp')
    })

    it('keeps the match near the start', () => {
        const { before } = snippetParts(`${'word '.repeat(20)}<mark>here</mark>`)
        expect(before.startsWith('…')).toBe(true)
        expect(before.length).toBeLessThan(30)
    })

    it('leaves markup typed into a page as text', () => {
        expect(snippetParts('a &lt;img src=x onerror=1&gt; <mark>b</mark>').before).toBe('a <img src=x onerror=1> ')
    })
    it('leaves out a piece that is only the name of the page', () => {
        expect(snippetParts('Garden <mark>bed</mark> 1', 'Garden bed 1')).toBe(null)
        expect(snippetParts('Garden <mark>bed</mark> 1 grows beans', 'Garden bed 1')).not.toBe(null)
    })
})
