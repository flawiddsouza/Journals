import { expect, test } from '@playwright/test'
import { serveNotebook } from '../fakeApi.mjs'

// Tables on a phone: read and changed in the table itself, in the real app with
// a real finger and real keys.

const column = (name, more = {}) => ({ name, label: name, wrap: '', align: '', type: '', autocomplete: '', filterable: '', ...more })
const SMALL = {
  columns: [column('Item'), column('Note'), column('Price', { align: 'Right' })],
  items: [{ Item: 'Apple', Note: 'red', Price: '3' }, { Item: 'Pear', Note: 'green', Price: '4' }],
  totals: {},
  widths: {},
}
const WIDE = {
  columns: [
    column('Day', { wrap: 'No' }),
    column('Kind', { autocomplete: 'Yes', filterable: 'Yes' }),
    column('What'),
    column('Plain', { type: 'Input (Plain Text)' }),
    column('Qty', { align: 'Right' }),
    column('Double', { type: 'Computed', align: 'Right', expression: 'return Number(item.Qty) * 2' }),
  ],
  items: Array.from({ length: 40 }, (_, index) => ({
    Day: `Day ${index + 1}`,
    Kind: ['Seeds', 'Tools', 'Soil', 'Pots', 'Water'][index % 5],
    What: 'Beans, the climbing ones for the south wall, sown in two rows',
    Plain: 'plain',
    Qty: String(index + 1),
  })),
  totals: {},
  widths: {},
}

const table = (page) => page.locator('main .editable-table')
const rows = (page) => table(page).locator('tbody tr')
const cell = (page, row, name) => rows(page).nth(row).locator('td').nth(name).locator('> div')
const button = (page, name) => page.locator('.phone-writing').getByRole('button', { name, exact: true })
const addRow = (page) => page.getByRole('button', { name: '+ Add row' })
const main = (page) => page.locator('main.journal-page')

async function start(page, content) {
  const api = await serveNotebook(page, { open: 101 })
  const made = api.pages.find(({ id }) => id === 101)
  Object.assign(made, { type: 'Table', content: JSON.stringify(content) })
  await page.goto('/')
  await expect(rows(page).first()).toBeVisible()
  await expect(table(page).locator('col').first()).toBeAttached()
  // A font that comes late moves the rows once more.
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(200)
  return { made, items: () => JSON.parse(made.content).items }
}

async function rowMenu(page, name) {
  await button(page, 'Row').tap()
  await button(page, name).tap()
}

// Slow enough to have no swing at the end, which the test browser loses.
async function swipe(page, across, down = 0) {
  const session = await page.context().newCDPSession(page)
  const from = down ? { x: 500, y: 130 } : { x: across < 0 ? 320 : 40, y: 400 }
  const touch = (type, x, y) => session.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  await touch('touchStart', from.x, from.y)
  for (let step = 1; step <= 10; step++) {
    await touch('touchMove', from.x + (across * step) / 10, from.y + (down * step) / 10)
    await page.waitForTimeout(40)
  }
  await touch('touchEnd')
}

for (const width of [360, 390]) {
  test.describe(`a table at ${width}px`, () => {
    test.use({ viewport: { width, height: 760 }, isMobile: true, hasTouch: true })

    test('a small table fills the screen and a wide one slides, to rest on a column', async ({ page }) => {
      await start(page, SMALL)
      expect(await main(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
      expect(await table(page).evaluate((element) => element.offsetWidth)).toBe(width)

      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await start(page, WIDE)
      await expect(addRow(page)).toBeInViewport()
      await swipe(page, -90)
      const nearest = () => table(page).locator('thead th').evaluateAll((all) => Math.min(...all.map((each) => Math.abs(each.getBoundingClientRect().left))))
      await expect.poll(() => main(page).evaluate((element) => element.scrollLeft)).toBeGreaterThan(40)
      await expect.poll(nearest).toBeLessThan(1.5)
      expect(await page.locator('.page-title-wrapper').evaluate((title) => title.getBoundingClientRect().left)).toBe(0)
    })
  })
}

test.describe('a table on a phone', () => {
  test.use({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true })

  test('a tap writes in the cell, Next goes on, Undo and Redo work, and Done leaves the table where it is', async ({ page }) => {
    const { items } = await start(page, SMALL)
    await cell(page, 0, 0).tap()
    await page.keyboard.press('End')
    await page.keyboard.type('s')
    await button(page, 'Next').tap()
    await expect(cell(page, 0, 1)).toBeFocused()
    await page.keyboard.type('dish')
    await expect.poll(() => items()[0]).toMatchObject({ Item: 'Apples', Note: 'reddish' })
    await button(page, 'Undo').tap()
    await expect(cell(page, 0, 1)).toHaveText('red')
    await button(page, 'Redo').tap()
    await expect(cell(page, 0, 1)).toHaveText('reddish')
    for (let step = 0; step < 4; step++) await button(page, 'Next').tap()
    await expect(cell(page, 1, 2)).toBeFocused()
    await expect(button(page, 'Next')).toBeDisabled()
    await button(page, 'Done').tap()
    await expect(page.locator('.phone-bar .where')).toBeVisible()
  })

  test('Add row and the Row menu make rows to write in, and one left empty goes away', async ({ page }) => {
    const { items } = await start(page, SMALL)
    await addRow(page).tap()
    await expect(cell(page, 2, 0)).toBeFocused()
    await button(page, 'Row').tap()
    await expect(page.locator('.row-menu.menu button')).toHaveText(['Delete row'])
    await page.goBack()
    await expect(page.locator('.row-menu.menu')).toHaveCount(0)
    await button(page, 'Done').tap()
    await expect(rows(page)).toHaveCount(2)

    await addRow(page).tap()
    await expect(cell(page, 2, 0)).toBeFocused()
    await page.keyboard.type('Plum')
    await rowMenu(page, 'Insert row above')
    await expect(cell(page, 2, 0)).toBeFocused()
    await page.keyboard.type('Fig')
    await rowMenu(page, 'Insert row below')
    await expect(cell(page, 3, 0)).toBeFocused()
    await page.keyboard.type('Kiwi')
    await expect.poll(() => items().map(({ Item }) => Item)).toEqual(['Apple', 'Pear', 'Fig', 'Kiwi', 'Plum'])
  })

  test('a tap below the text of a cell in a tall row writes in it', async ({ page }) => {
    const [first, ...rest] = SMALL.items
    const { items } = await start(page, { ...SMALL, items: [{ ...first, Note: 'line<br>'.repeat(8) }, ...rest] })
    const box = await cell(page, 0, 0).locator('..').boundingBox()
    await page.touchscreen.tap(box.x + 20, box.y + box.height * 0.6)
    await expect(cell(page, 0, 0)).toBeFocused()
    await page.keyboard.type('s')
    await expect.poll(() => items()[0].Item).toBe('Apples')
  })

  test('Next puts the caret behind a text that the browser stores in other words', async ({ page }) => {
    const [first, ...rest] = SMALL.items
    const { items } = await start(page, { ...SMALL, items: [{ ...first, Note: '1 < 2' }, ...rest] })
    await cell(page, 0, 0).tap()
    await button(page, 'Next').tap()
    await expect(cell(page, 0, 1)).toBeFocused()
    await page.waitForTimeout(100)
    await page.keyboard.type('!')
    await expect.poll(() => items()[0].Note).toBe('1 &lt; 2!')
  })

  test('a word the keyboard still holds counts as typed for every tool', async ({ page }) => {
    const { items } = await start(page, SMALL)
    const session = await page.context().newCDPSession(page)
    // As an Android keyboard writes, which ends a word only at a space.
    const hold = async (word) => {
      for (let end = 1; end <= word.length; end++)
        await session.send('Input.imeSetComposition', { text: word.slice(0, end), selectionStart: end, selectionEnd: end })
    }
    const names = () => items().map(({ Item }) => Item)
    await addRow(page).tap()
    await expect(cell(page, 2, 0)).toBeFocused()
    await hold('Milk')
    await addRow(page).tap()
    await expect(cell(page, 3, 0)).toBeFocused()
    await hold('Eggs')
    await rowMenu(page, 'Insert row below')
    await expect(cell(page, 4, 0)).toBeFocused()
    await hold('Oats')
    await button(page, 'Undo').tap()
    await expect(cell(page, 4, 0)).toHaveText('')
    await button(page, 'Redo').tap()
    await expect(cell(page, 4, 0)).toHaveText('Oats')
    await button(page, 'Done').tap()
    await expect.poll(names).toEqual(['Apple', 'Pear', 'Milk', 'Eggs', 'Oats'])
  })

  test('a row is deleted after a question, an empty one without, and Undo brings it back', async ({ page }) => {
    const { items } = await start(page, SMALL)
    const names = () => items().map(({ Item }) => Item)
    const question = page.getByRole('alertdialog')
    await cell(page, 0, 0).tap()
    await rowMenu(page, 'Delete row')
    await expect(question).toContainText('Delete the row "Apple"?')
    await question.getByRole('button', { name: 'Cancel' }).tap()
    await expect(cell(page, 0, 0)).toBeFocused()
    await expect(rows(page)).toHaveCount(2)
    await rowMenu(page, 'Delete row')
    await question.getByRole('button', { name: 'Delete' }).tap()
    await expect.poll(names).toEqual(['Pear'])
    await button(page, 'Undo').tap()
    await expect.poll(names).toEqual(['Apple', 'Pear'])
    await button(page, 'Done').tap()
    await addRow(page).tap()
    await rowMenu(page, 'Delete row')
    await expect(rows(page)).toHaveCount(2)
    await expect(question).toHaveCount(0)
  })

  test('a change from another device waits for the answer about a row', async ({ page }) => {
    const { made } = await start(page, SMALL)
    const question = page.getByRole('alertdialog')
    await cell(page, 0, 0).tap()
    await page.keyboard.press('Control+Delete')
    await expect(question).toContainText('Delete the row "Apple"?')
    Object.assign(made, { content: JSON.stringify({ ...SMALL, items: [...SMALL.items, { Item: 'Milk' }] }), revision: 'two' })
    await page.waitForTimeout(1200)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForTimeout(500)
    await expect(rows(page)).toHaveCount(2)
    await question.getByRole('button', { name: 'Cancel' }).tap()
    await expect(rows(page)).toHaveCount(3)
  })

  test('Aa makes words bold and puts in a link, with typing going on behind it', async ({ page }) => {
    const { items } = await start(page, SMALL)
    await cell(page, 0, 1).tap()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await button(page, 'Bold, link and file').tap()
    await button(page, 'Bold').tap()
    await expect.poll(() => items()[0].Note).toBe('<b>red</b>')
    await page.keyboard.press('End')
    await button(page, 'Link').tap()
    await expect(page.locator('.app-dialog input')).toBeFocused()
    await page.keyboard.type('https://example.com/a')
    await page.keyboard.press('Enter')
    await expect(cell(page, 0, 1)).toBeFocused()
    await page.keyboard.type('!')
    await expect.poll(() => items()[0].Note).toMatch(/<a href="https:\/\/example\.com\/a" target="_blank" contenteditable="false">https:\/\/example\.com\/a<\/a>!/)
  })

  test('words typed behind a link stay on its line, in a cell of three lines typed from empty', async ({ page }) => {
    const [first, ...rest] = SMALL.items
    const { items } = await start(page, { ...SMALL, items: [{ ...first, Note: '' }, ...rest] })
    await cell(page, 0, 1).tap()
    for (const key of ['a', 'Enter', 'b', 'Enter', 'c', 'Control+Home', 'End']) await page.keyboard.press(key)
    await button(page, 'Bold, link and file').tap()
    await button(page, 'Link').tap()
    await expect(page.locator('.app-dialog input')).toBeFocused()
    await page.keyboard.type('https://example.com')
    await page.keyboard.press('Enter')
    await expect(cell(page, 0, 1)).toBeFocused()
    await page.keyboard.type('!')
    await expect.poll(() => items()[0].Note).toMatch(/^<div>a<a [^>]*>https:\/\/example\.com<\/a>!<\/div><div>b<\/div><div>c<\/div>$/)
  })

  test('a plain text cell has no Aa, and a computed one is only read', async ({ page }) => {
    await start(page, WIDE)
    await cell(page, 38, 3).tap()
    await expect(button(page, 'Row')).toBeVisible()
    await expect(button(page, 'Bold, link and file')).toHaveCount(0)
    await button(page, 'Done').tap()
    await cell(page, 38, 5).tap()
    await expect(page.locator('.phone-writing')).toHaveCount(0)
  })

  test('the values of a column are offered above the keyboard', async ({ page }) => {
    const { items } = await start(page, WIDE)
    const offered = page.locator('.suggestions button')
    await cell(page, 39, 1).tap()
    await expect(offered).toHaveText(['Pots', 'Seeds', 'Soil', '1 more'])
    await button(page, '1 more').tap()
    await expect(offered).toHaveText(['Pots', 'Seeds', 'Soil', 'Tools'])
    await button(page, 'Tools').tap()
    await expect.poll(() => items()[39].Kind).toBe('Tools')
  })

  test('a filter is picked in a sheet, says so above the bar, and is cleared there', async ({ page }) => {
    const { items } = await start(page, WIDE)
    await page.getByRole('button', { name: 'Filter Kind' }).tap()
    const sheet = page.getByRole('dialog', { name: 'Filter Kind' })
    await sheet.getByLabel('Tools').tap()
    await page.goBack()
    await expect(sheet).toHaveCount(0)
    await expect(rows(page)).toHaveCount(8)
    await expect(page.locator('.phone-note')).toContainText('Filtered by Kind')
    await expect(addRow(page)).toHaveCount(0)
    await cell(page, 0, 2).tap()
    await expect(button(page, 'Row')).toHaveCount(0)

    // A row that no longer matches goes once it is left, not under the typing.
    await cell(page, 0, 1).tap()
    await page.keyboard.press('End')
    await page.keyboard.type('hed')
    await expect.poll(() => items()[1].Kind).toBe('Toolshed')
    await expect(rows(page)).toHaveCount(8)
    await button(page, 'Done').tap()
    await expect(rows(page)).toHaveCount(7)
    await page.getByRole('button', { name: 'Clear Filters' }).tap()
    await expect(rows(page)).toHaveCount(40)
    await expect(page.locator('.phone-note')).toHaveCount(0)
  })

  test('turned to the wide layout, to a narrower phone and back, the same row is at the top', async ({ page }) => {
    await start(page, WIDE)
    await main(page).evaluate((element) => (element.scrollTop = 500))
    await page.waitForTimeout(400)
    const topRow = () => table(page).evaluate((element) => {
      const edge = element.querySelector('thead th').getBoundingClientRect().bottom + 4
      return [...element.tBodies[0].rows].find((row) => row.getBoundingClientRect().bottom > edge).cells[0].innerText
    })
    const before = await topRow()
    for (const [width, height, columns] of [[844, 390, 0], [390, 760, 6], [740, 360, 6], [360, 740, 6], [390, 760, 6]]) {
      await page.setViewportSize({ width, height })
      await expect(table(page).locator('col')).toHaveCount(columns)
      await page.waitForTimeout(300)
      expect(await topRow()).toBe(before)
    }
  })

  test('a late font keeps a table at its last rows, but not one scrolled while the phone was turned', async ({ page }) => {
    await start(page, WIDE)
    const last = rows(page).last()
    // As when the search is opened, which shows letters the page didn't have.
    const lateFont = async () => {
      await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')))
      await page.waitForTimeout(300)
    }
    await expect(last).toBeInViewport()
    await main(page).evaluate((element) => (element.scrollTop -= 60))
    await lateFont()
    await expect(addRow(page)).toBeInViewport({ ratio: 1 })

    await page.setViewportSize({ width: 844, height: 390 })
    await expect(table(page).locator('col')).toHaveCount(0)
    for (let times = 0; times < 4; times++) await swipe(page, 0, 220)
    await expect(last).not.toBeInViewport()
    await page.setViewportSize({ width: 390, height: 760 })
    await expect(table(page).locator('col')).toHaveCount(6)
    await page.waitForTimeout(300)
    const place = () => main(page).evaluate((element) => element.scrollTop)
    const left = await place()
    await lateFont()
    expect(Math.abs((await place()) - left)).toBeLessThan(12)
    await expect(last).not.toBeInViewport()
  })

  test('a short word or number in a narrow column stays in one piece', async ({ page }) => {
    const values = { One: 'x', Two: '23', Three: '620', Word: 'Soil', Less: '-12' }
    const narrow = Object.keys(values).map((name) => column(name, { label: `${name} of the day` }))
    await start(page, {
      columns: [column('Day', { wrap: 'No' }), column('What'), ...narrow, column('End')],
      items: [{ Day: '01-Dec-26', What: 'Beans, the climbing ones', ...values, End: 'the end of it' }],
      totals: {},
      widths: {},
    })
    await expect(table(page).locator('th.upright')).toHaveCount(5)
    const lines = await rows(page).first().locator('td > div').evaluateAll((all) => all.slice(2, 7).map((node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getClientRects().length
    }))
    expect(lines).toEqual([1, 1, 1, 1, 1])
  })

  test('a table of computed columns only keeps the buttons beside its rows', async ({ page }) => {
    await start(page, { columns: [column('Day', { type: 'Computed', expression: 'return 7' })], items: [{}, {}], totals: {}, widths: {} })
    await expect(page.locator('.table-actions')).toHaveCount(2)
    await addRow(page).tap()
    await expect(rows(page)).toHaveCount(3)
  })
})
