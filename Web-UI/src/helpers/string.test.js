import { expect, test } from 'vitest'
import { shortName } from './string.js'

test('a name goes on one line and is cut after 40 letters', () => {
    expect(shortName(' Buy\n  stamps ')).toBe('Buy stamps')
    expect(shortName('a'.repeat(40))).toBe('a'.repeat(40))
    expect(shortName(`${'😀'.repeat(39)} and more`)).toBe(`${'😀'.repeat(39)}…`)
    expect(shortName('')).toBe('')
})
