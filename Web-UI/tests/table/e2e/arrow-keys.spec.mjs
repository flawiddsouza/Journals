import { expect, test } from '@playwright/test'

const LINK = '<a href="#" contenteditable="false">link</a>'
const IMAGE = `<img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='40'/%3E">`
const WRAPPED = 'word '.repeat(30).trim()

async function openTable(page, values, type = '') {
    await page.addInitScript(
        (fixture) => {
            window.tableFixture = fixture
        },
        {
            columns: [{ name: 'value', label: 'Value', type }],
            widths: { value: '200px' },
            items: values.map((value) => ({ value })),
        },
    )
    await page.goto('/tests/table/harness.html')
    const cells = page.locator('tbody td:first-child > [contenteditable]')
    await expect(cells).toHaveCount(values.length)
    return cells
}

// The row the caret is in, and where in the cell it is.
function caret(page) {
    return page.evaluate(() => {
        const cells = [...document.querySelectorAll('tbody td:first-child > div')]
        const { focusNode, focusOffset } = getSelection()
        const row = cells.indexOf(document.activeElement)
        const path = []
        for (let node = focusNode; node !== cells[row]; node = node.parentNode) {
            path.unshift([...node.parentNode.childNodes].indexOf(node))
        }
        return { row, at: [...path, focusOffset].join('.') }
    })
}

// Presses the key until the caret stops or leaves the row, and returns the
// places it stopped at in the row, then the row it ended in.
async function walk(page, key) {
    const { row } = await caret(page)
    const stops = []
    for (let press = 0; press < 12; press++) {
        await page.keyboard.press(key)
        const now = await caret(page)
        if (now.row !== row) return { stops, row: now.row }
        if (now.at === stops.at(-1)) return { stops, row }
        stops.push(now.at)
    }
    throw new Error(`the caret never settled: ${stops.join(' ')}`)
}

// Where the caret stops on its way down from the cell's start and up from its
// end. The browser puts it at "node.offset", counting the cell's child nodes.
const cases = [
    { name: 'line breaks below the text', value: 'Text<br><br><br>', down: ['2', '3'], up: ['2', '0.0'] },
    { name: 'line breaks above the text', value: '<br><br>Text', down: ['1', '2.0', '2.4'], up: ['1', '0'] },
    { name: 'empty blocks below the text', value: 'Text<div><br></div><div><br></div>', down: ['1.0', '2.0'], up: ['1.0', '0.0'] },
    { name: 'empty blocks above the text', value: '<div><br></div><div><br></div><div>Text</div>', down: ['1.0', '2.0.0', '2.0.4'], up: ['1.0', '0.0'] },
    { name: 'only empty lines', value: '<br><br><br>', down: ['1', '2'], up: ['1', '0'] },
    { name: 'one line', value: 'One', down: ['0.3'], up: ['0.0'] },
    { name: 'a link at the end', value: `See ${LINK}`, down: ['2'], up: ['0.0'] },
    { name: 'a link, then an empty line', value: `See ${LINK}<br><br>`, down: ['3'], up: ['0.0'] },
    { name: 'an image at the end', value: `Pic ${IMAGE}`, down: ['2'], up: ['0.0'] },
    { name: 'an image above the text', value: `${IMAGE}<br>Pic`, down: ['2.0', '2.3'], up: ['0'] },
    // The line breaks between the tags do not show, but they are in the text.
    { name: 'a pasted list', value: '\n<ul>\n<li>One</li>\n<li>Two</li>\n</ul>\n', down: ['1.3.0.0', '1.3.0.3'], up: ['1.1.0.3', '1.1.0.0'] },
    { name: 'text between hidden spaces', value: ' \n Text \n ', down: ['0.7'], up: ['0.3'] },
    { name: 'a pasted code block', value: '<pre>One\n\n</pre>', down: ['0.0.4'], up: ['0.0.0'] },
    { name: 'plain text', type: 'Input (Plain Text)', value: '\n\nText\n\n\n', down: ['0.1', '0.2', '0.7', '0.8'], up: ['0.7', '0.2', '0.1', '0.0'] },
]

for (const { name, value, type, down, up } of cases) {
    test(`the arrow keys stop on every line before they leave the cell: ${name}`, async ({ page }) => {
        const cells = await openTable(page, ['Above', value, 'Below'], type)
        await cells.nth(1).focus()
        await page.keyboard.press('Control+Home')
        expect(await walk(page, 'ArrowDown')).toEqual({ stops: down, row: 2 })
        await cells.nth(1).focus()
        await page.keyboard.press('Control+End')
        expect(await walk(page, 'ArrowUp')).toEqual({ stops: up, row: 0 })
    })
}

test('an empty cell is left at the first press', async ({ page }) => {
    const cells = await openTable(page, ['Above', '', 'Below'])
    await cells.nth(1).focus()
    expect(await walk(page, 'ArrowDown')).toEqual({ stops: [], row: 2 })
    await cells.nth(1).focus()
    expect(await walk(page, 'ArrowUp')).toEqual({ stops: [], row: 0 })
})

test('a wrapped last line is walked to its end', async ({ page }) => {
    const cells = await openTable(page, ['Above', WRAPPED, 'Below'])
    await cells.nth(1).focus()
    await page.keyboard.press('Control+Home')
    const { stops, row } = await walk(page, 'ArrowDown')
    expect(stops.length).toBeGreaterThan(2)
    expect(stops.at(-1)).toBe(`0.${WRAPPED.length}`)
    expect(row).toBe(2)
})

for (const [type, html] of [
    ['', 'Text<div><br></div><div>end</div>'],
    ['Input (Plain Text)', 'Text\n\nend'],
]) {
    test(`typed empty lines are reached in the last row, column type "${type}"`, async ({ page }) => {
        const cells = await openTable(page, ['Above', ''], type)
        await cells.nth(1).click()
        await page.keyboard.type('Text')
        await page.keyboard.press('Enter')
        await page.keyboard.press('Enter')
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('ArrowUp')
        for (let press = 0; press < 4; press++) await page.keyboard.press('ArrowDown')
        await page.keyboard.type('end')
        // Enter makes blocks in one column type and newlines in the other.
        expect(await cells.nth(1).innerHTML()).toBe(html)
    })
}

test('Ctrl+Arrow leaves the cell at once, past empty lines', async ({ page }) => {
    const cells = await openTable(page, ['Above', '<br><br>Text<br><br><br>', 'Below'])
    await cells.nth(1).focus()
    expect(await walk(page, 'Control+ArrowDown')).toEqual({ stops: [], row: 2 })
    await cells.nth(1).focus()
    await page.keyboard.press('Control+End')
    expect(await walk(page, 'Control+ArrowUp')).toEqual({ stops: [], row: 0 })
})

test('Ctrl+Arrow stays put when there is no row to go to', async ({ page }) => {
    const cells = await openTable(page, ['One<div>Two</div><div>Three</div>'])
    await cells.first().click()
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('ArrowDown')
    const start = await caret(page)
    expect(start).toEqual({ row: 0, at: '1.0.0' })
    await page.keyboard.press('Control+ArrowDown')
    expect(await caret(page)).toEqual(start)
    await page.keyboard.press('Control+ArrowUp')
    expect(await caret(page)).toEqual(start)
})

test('Shift+Arrow Down selects through the empty lines', async ({ page }) => {
    const cells = await openTable(page, ['Above', 'Text<br><br><br>', 'Below'])
    await cells.nth(1).focus()
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowDown')
    expect(await caret(page)).toEqual({ row: 1, at: '3' })
    expect(await page.evaluate(() => getSelection().toString().trim())).toBe('Text')
})

test('Shift+Arrow keeps selecting in the cell and never moves to another one', async ({ page }) => {
    const cells = await openTable(page, ['Above', 'One<br>Two', 'Below'])
    await cells.nth(1).focus()
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowUp')
    expect((await caret(page)).row).toBe(1)
    for (let press = 0; press < 3; press++) await page.keyboard.press('Shift+ArrowDown')
    expect((await caret(page)).row).toBe(1)
    expect(await page.evaluate(() => getSelection().toString())).toBe('One\nTwo')
})