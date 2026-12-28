import { expect, test } from '@playwright/test'
import { serveNotebook } from '../../phone/fakeApi.mjs'

// Another device saves the page that someone is writing in. The page is loaded
// again in place, and writing goes on at the same text. In the real app, on a
// computer and in the phone layout.

const text = (page) => page.locator('main .journal-page-entries')
const paragraph = (words) => ({ type: 'paragraph', ...(words && { content: [{ type: 'text', text: words }] }) })
const doc = (...content) => JSON.stringify({ type: 'doc', content })
const task = (words) => ({ type: 'taskItem', attrs: { checked: false }, content: [paragraph(words)] })
const card = (title, description) => ({ id: title.split(' ')[0], title, description, createdAt: '2026-01-05T10:00:00.000Z', updatedAt: '2026-01-05T10:00:00.000Z' })

// A page of each type that holds these lines.
const MADE = {
  FlatPage: (lines) => lines.map((line) => `<div>${line || '<br>'}</div>`).join(''),
  FlatPageV2: (lines) => doc(...lines.map(paragraph)),
  TaskList: (lines) => doc({ type: 'taskList', content: lines.map(task) }),
  RichText: (lines) => JSON.stringify({ blocks: lines.map((line) => ({ type: 'paragraph', data: { text: line } })) }),
  VersatileCalculator: (lines) => JSON.stringify({ sections: [{ lines }] }),
  Table: (lines) => JSON.stringify({
    columns: [{ name: 'item', label: 'Item' }, { name: 'note', label: 'Note', type: 'Input (Plain Text)' }],
    items: lines.map((item) => ({ item, note: item && `Note on ${item.match(/Alpha|Bravo|Charlie/)?.[0] ?? item}` })), totals: {}, widths: {},
  }),
}
const sheet = (...words) => JSON.stringify([{ name: 'Sheet', rows: Object.fromEntries(words.map((text, row) => [row, { cells: { 0: { text } } }])) }])
const LINES = ['Alpha one two', 'Bravo one two', 'Charlie one two']
const WRITTEN = Object.keys(MADE)

async function open(page, type, content) {
  const api = await serveNotebook(page, { open: 101 })
  const made = api.pages.find(({ id }) => id === 101)
  Object.assign(made, { type, content })
  await page.goto('/')
  await expect(text(page).locator('[contenteditable=true], [contenteditable=""], .kanban-card, .x-spreadsheet-overlayer').first()).toBeVisible()
  await page.waitForTimeout(300)
  let revision = 0
  return {
    api,
    made,
    saves: () => api.requests.filter(({ method, path }) => method === 'PUT' && path === '/pages/101').length,
    /** The page is left alone for a moment, and then saved by the other device. */
    async saveElsewhere(content, { wait = 1200, shows } = {}) {
      await page.waitForTimeout(wait)
      Object.assign(made, { content, revision: `other ${++revision}` })
      const loads = () => api.requests.filter(({ path }) => path === '/pages/content/101').length
      const before = loads()
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect.poll(loads).toBe(before + 1)
      if (shows) await expect(text(page)).toContainText(shows)
      await page.waitForTimeout(400)
    },
  }
}

/** Puts the caret behind `words`, with real clicks and keys. */
async function writeBehind(page, words, back = 0) {
  // By where the words are: a first line can stand outside any element of its own.
  const at = await text(page).last().evaluate((element, words) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      if (walker.currentNode.data.trim() !== words) continue
      const range = document.createRange()
      range.selectNodeContents(walker.currentNode)
      walker.currentNode.parentElement.scrollIntoViewIfNeeded()
      const { left, top, width, height } = range.getBoundingClientRect()
      return [left + width / 2, top + height / 2]
    }
  }, words)
  await page.mouse.click(...at)
  // ProseMirror settles the caret 20 ms after it gets the focus, sooner than a
  // person presses a key.
  await page.waitForTimeout(60)
  await page.keyboard.press('End')
  for (let i = 0; i < back; i++) await page.keyboard.press('ArrowLeft')
}

async function holdWord(page, word) {
  const session = await page.context().newCDPSession(page)
  for (let i = 1; i <= word.length; i++) await session.send('Input.imeSetComposition', { text: word.slice(0, i), selectionStart: i, selectionEnd: i })
}

for (const [layout, viewport] of [['on a computer', { width: 1300, height: 800 }], ['in the phone layout', { width: 390, height: 800 }]]) {
  test.describe(layout, () => {
    test.use({ viewport })

    for (const type of WRITTEN) {
      const make = MADE[type]

      test(`${type}: writing goes on in its line when lines come and go around it`, async ({ page }) => {
        const { made, saves, saveElsewhere } = await open(page, type, make(LINES))
        await writeBehind(page, 'Bravo one two', 4)
        await saveElsewhere(make(['New above', 'Alpha one two', 'Bravo one two', 'New below']), { shows: 'New above' })
        expect(saves()).toBe(0)
        await page.keyboard.type('ZZ')
        await expect.poll(() => made.content).toContain('Bravo oneZZ two')
        expect(made.content).toContain('New above')
        expect(made.content).toContain('New below')
      })

      test(`${type}: writing goes on behind the same word when its own line changed`, async ({ page }) => {
        const { made, saveElsewhere } = await open(page, type, make(LINES))
        await writeBehind(page, 'Bravo one two', 4)
        await saveElsewhere(make(['Alpha one two', 'So Bravo one or two', 'Charlie one two']), { shows: 'So Bravo' })
        await page.keyboard.type('ZZ')
        await expect.poll(() => made.content).toContain('So Bravo oneZZ or two')
      })

      test(`${type}: selected words stay selected`, async ({ page }) => {
        const { made, saveElsewhere } = await open(page, type, make(LINES))
        await writeBehind(page, 'Bravo one two', 4)
        for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft')
        await saveElsewhere(make(['New above', ...LINES]), { shows: 'New above' })
        expect(await page.evaluate(() => String(window.getSelection()))).toBe('one')
        await page.keyboard.type('ZZ')
        await expect.poll(() => made.content).toContain('Bravo ZZ two')
      })

      test(`${type}: what is typed while the page loads again goes in at the caret`, async ({ page }) => {
        const { api, made, saveElsewhere } = await open(page, type, make(LINES))
        api.delay(/GET .pages.content/, 1200)
        await writeBehind(page, 'Bravo one two', 4)
        await saveElsewhere(make(['New above', ...LINES]))
        await page.keyboard.type('ZZx', { delay: 60 })
        await page.keyboard.press('Backspace')
        await expect(text(page)).toContainText('New above')
        await page.waitForTimeout(400)
        await page.keyboard.type('YY')
        await expect.poll(() => made.content).toContain('Bravo oneZZYY two')
      })

      test(`${type}: letters typed without a pause while the page loads again are all there, in order`, async ({ page }) => {
        const { api, made, saveElsewhere } = await open(page, type, make([...LINES, ...Array.from({ length: 150 }, (_, i) => `Line ${i} of many`)]))
        api.delay(/GET .pages.content/, 300)
        await writeBehind(page, 'Bravo one two', 4)
        const letters = 'abcdefghijklmnopqrstuvwxyz'.repeat(3)
        const loading = page.waitForRequest(/pages.content.101/).then(() => page.keyboard.type(letters, { delay: 25 }))
        await saveElsewhere(made.content.replace('Alpha one two', 'Alpha changed'), { shows: 'Alpha changed' })
        await loading
        await expect.poll(() => made.content).toContain(`Bravo one${letters} two`)
        expect(made.content).toContain('Alpha changed')
      })

      test(`${type}: what is typed goes in when the page name is clicked before the page is there`, async ({ page }) => {
        const { api, made, saveElsewhere } = await open(page, type, make(LINES))
        api.delay(/GET .pages.content/, 1500)
        await writeBehind(page, 'Bravo one two', 4)
        await saveElsewhere(make(['New above', ...LINES]))
        await page.keyboard.type('ZZ')
        await page.locator('h1.journal-page-title').click()
        await expect.poll(() => made.content).toContain('Bravo oneZZ two')
        expect(await page.evaluate(() => document.activeElement.tagName)).toBe('H1')
        await page.keyboard.press('End')
        await page.keyboard.type('YY')
        await expect(page.locator('h1.journal-page-title')).toHaveText(/YY$/)
        expect(made.content).not.toContain('YY')
      })

      test(`${type}: when its line is gone, writing goes on where the line was, but not in another row, task or calculation`, async ({ page }) => {
        const { api, made, saves, saveElsewhere } = await open(page, type, make(LINES))
        api.delay(/GET .pages.content/, 1000)
        await writeBehind(page, 'Bravo one two', 4)
        await saveElsewhere(make(['Alpha one two', 'Charlie one two', 'New below']))
        await page.keyboard.type('Z')
        await expect(text(page)).toContainText('New below')
        await page.waitForTimeout(400)
        await page.keyboard.type('Z')
        if (['Table', 'TaskList', 'VersatileCalculator'].includes(type)) {
          await page.waitForTimeout(700)
          expect(saves()).toBe(0)
          return
        }
        await expect.poll(() => made.content).toContain('ZZCharlie one two')
        expect(made.content).not.toContain('Bravo')
      })

      test(`${type}: Undo takes back only what was typed since`, async ({ page }) => {
        const { made, saves, saveElsewhere } = await open(page, type, make(LINES))
        await writeBehind(page, 'Bravo one two', 4)
        await page.keyboard.type('AA')
        await expect.poll(() => made.content).toContain('Bravo oneAA two')
        await saveElsewhere(made.content.replace('Charlie one two', 'Charlie changed'), { wait: 1600, shows: 'Charlie changed' })
        const before = saves()
        await page.keyboard.press('Control+z')
        await page.waitForTimeout(900)
        const lines = async () => [await text(page).innerText(), saves()]
        const expected = await lines()
        expect(expected[0]).toContain('Bravo oneAA two')
        expect(expected[0]).toContain('Charlie changed')
        expect(expected[1]).toBe(before)
        await page.keyboard.type('ZZ')
        await expect.poll(() => made.content).toContain('Bravo oneAAZZ two')
        await page.waitForTimeout(300)
        await page.keyboard.press('Control+z')
        await expect(text(page)).not.toContainText('ZZ')
        await expect(text(page)).toContainText('Bravo oneAA two')
        await expect(text(page)).toContainText('Charlie changed')
      })

      test(`${type}: a word that the keyboard still holds is there once, and writing goes on behind it`, async ({ page }) => {
        const { made, saveElsewhere } = await open(page, type, make(LINES))
        await writeBehind(page, 'Bravo one two')
        await page.keyboard.type(' ')
        await holdWord(page, 'word')
        const line = /Bravo one two(?: |&nbsp;|\u00a0)word/
        await expect.poll(() => made.content).toMatch(line)
        await saveElsewhere(made.content.replace('Alpha one two', 'Alpha changed'), { shows: 'Alpha changed' })
        await page.keyboard.type('ZZ')
        await expect.poll(() => made.content).toMatch(new RegExp(`${line.source}ZZ`))
        expect(made.content).toContain('Alpha changed')
      })

      test(`${type}: the page name keeps its selection`, async ({ page }) => {
        const { saveElsewhere } = await open(page, type, make(LINES))
        await page.locator('h1.journal-page-title').click()
        await page.keyboard.press('Home')
        await page.keyboard.press('Shift+ArrowRight')
        const selected = () => page.evaluate(() => [document.activeElement.tagName, String(window.getSelection())])
        const before = await selected()
        expect(before[1]).toHaveLength(1)
        await saveElsewhere(make(['New above', ...LINES]), { shows: 'New above' })
        expect(await selected()).toEqual(before)
      })

      test(`${type}: nobody who only reads gets a caret or is moved`, async ({ page }) => {
        const many = Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of many`)
        const { saves, saveElsewhere } = await open(page, type, make(many))
        await page.evaluate(() => document.activeElement.blur())
        const top = () => page.evaluate(() => [...document.querySelectorAll('main, main *')].map(({ scrollTop }) => scrollTop).filter(Boolean))
        await page.mouse.move(viewport.width / 2, 400)
        await page.mouse.wheel(0, 500 - 9000)
        await page.waitForTimeout(100)
        await page.mouse.wheel(0, 500)
        await page.waitForTimeout(400)
        const before = await top()
        expect(before.length).toBeGreaterThan(0)
        await saveElsewhere(make([...many, 'New below']))
        await page.waitForTimeout(600)
        expect(await top()).toEqual(before)
        expect(await page.evaluate(() => document.activeElement.tagName)).toBe('BODY')
        expect(saves()).toBe(0)
      })
    }

    test('Spreadsheet: keys pressed after the page was loaded again do not save the old copy', async ({ page }) => {
      const { made, saves, saveElsewhere } = await open(page, 'Spreadsheet', sheet('One', 'Two'))
      await text(page).locator('.x-spreadsheet-overlayer').click({ position: { x: 100, y: 90 } })
      await saveElsewhere(sheet('Changed', 'Two'))
      await page.keyboard.type('ZZ', { delay: 50 })
      await page.keyboard.press('Enter')
      await page.waitForTimeout(900)
      expect(saves()).toBe(0)
      expect(made.content).toContain('Changed')
    })

    for (const type of WRITTEN.filter((type) => type !== 'Table')) {
      test(`${type}: Enter pressed while the page loads again starts a line`, async ({ page }) => {
        const { api, saveElsewhere } = await open(page, type, MADE[type](LINES))
        api.delay(/GET .pages.content/, 1000)
        await writeBehind(page, 'Bravo one two')
        await saveElsewhere(MADE[type](['New above', ...LINES]))
        await page.keyboard.type('ZZ')
        await page.keyboard.press('Enter')
        await page.keyboard.type('Another line')
        await expect(text(page)).toContainText('New above')
        await expect.poll(() => text(page).innerText()).toMatch(/Bravo one twoZZ\s*\n\s*Another line\s*\n\s*Charlie one two/)
      })
    }

    for (const type of ['FlatPage', 'FlatPageV2', 'RichText']) test(`${type}: a word held by the keyboard as the page comes back is there once`, async ({ page }) => {
      const { api, made, saveElsewhere } = await open(page, type, MADE[type](LINES))
      api.delay(/GET .pages.content/, 1500)
      await writeBehind(page, 'Bravo one two', 4)
      await saveElsewhere(MADE[type](['New above', ...LINES]))
      await holdWord(page, 'word')
      await expect(text(page)).toContainText('New above')
      await page.waitForTimeout(400)
      await page.keyboard.type('ZZ')
      await expect.poll(() => made.content).toContain('Bravo onewordZZ two')
    })

    // A page typed from empty has its first line outside any block.
    for (const [kind, first] of [['typed from empty', 'Alpha one two'], ['made of blocks', '<div>Alpha one two</div>']]) {
      test(`FlatPage ${kind}: the caret comes back at the end of any line, an empty one too, and Undo goes back to the start`, async ({ page }) => {
        const make = (last) => `${first}<div>Bravo one two</div><div><br></div><div>${last}</div>`
        const { made, saveElsewhere } = await open(page, 'FlatPage', make('Charlie one two'))
        const lines = async () => (await text(page).innerText()).split('\n').filter(Boolean)
        for (const [index, [line, keys, typed]] of [
          ['Alpha one two', [], ['Alpha one twoZZ', 'Bravo one two']],
          ['Bravo one two', [], ['Alpha one two', 'Bravo one twoZZ']],
          ['Bravo one two', ['ArrowDown'], ['Alpha one two', 'Bravo one two', 'ZZ']],
        ].entries()) {
          await writeBehind(page, line)
          for (const key of keys) await page.keyboard.press(key)
          await saveElsewhere(make(`Changed ${index}`), { shows: `Changed ${index}` })
          await page.keyboard.type('ZZ')
          const rest = ['Alpha one two', 'Bravo one two', `Changed ${index}`].slice(typed.length)
          expect(await lines()).toEqual([...typed, ...(typed.includes('ZZ') ? [`Changed ${index}`] : rest)])
          await page.keyboard.press('Control+z')
          expect(await lines()).toEqual(['Alpha one two', 'Bravo one two', `Changed ${index}`])
          await expect.poll(() => made.content).not.toContain('ZZ')
        }
        await writeBehind(page, 'Changed 2')
        await saveElsewhere(made.content.replace('Bravo one two', 'Bravo changed'), { shows: 'Bravo changed' })
        await page.keyboard.type('ZZ')
        expect(await lines()).toEqual(['Alpha one two', 'Bravo changed', 'Changed 2ZZ'])
      })
    }

    test('in a page of a page group writing goes on in its line', async ({ page }) => {
      const api = await serveNotebook(page, { open: 211 })
      const made = api.pages.find(({ id }) => id === 212)
      Object.assign(made, { type: 'FlatPageV2', content: MADE.FlatPageV2(LINES) })
      await page.goto('/')
      await writeBehind(page, 'Bravo one two', 4)
      await page.waitForTimeout(1200)
      Object.assign(made, { content: MADE.FlatPageV2(['New above', ...LINES]), revision: 'other' })
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(page.locator('main main')).toContainText('New above')
      await page.waitForTimeout(400)
      await page.keyboard.type('ZZ')
      await expect.poll(() => made.content).toContain('Bravo oneZZ two')
    })

    test('what is typed while a page of a page group loads again does not reach the page beside it', async ({ page }) => {
      const api = await serveNotebook(page, { open: 211 })
      const [made, other] = [212, 213].map((wanted) => api.pages.find(({ id }) => id === wanted))
      const content = MADE.FlatPageV2(LINES)
      for (const one of [made, other]) Object.assign(one, { type: 'FlatPageV2', content })
      await page.goto('/')
      await writeBehind(page, 'Bravo one two', 4)
      await page.waitForTimeout(1200)
      api.delay(/GET .pages.content/, 1500)
      const loading = page.waitForRequest(/pages.content.212/)
      Object.assign(made, { content: MADE.FlatPageV2(['New above', ...LINES]), revision: 'other' })
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await loading
      await page.waitForTimeout(100)
      await page.keyboard.type('ZZ')
      await page.getByText('Autumn', { exact: true }).first().click()
      await expect(page.locator('main main')).toContainText('Bravo one two')
      await page.waitForTimeout(2500)
      await expect(page.locator('main main')).not.toContainText(/ZZ|New above/)
      expect(other.content).toBe(content)
      expect(made.content).not.toContain('ZZ')
    })

    // On a phone the table brings the cell that is written in into view.
    if (viewport.width > 768) test('Table: a table scrolled away from the cell that is written in stays there', async ({ page }) => {
      const many = Array.from({ length: 120 }, (_, i) => `Row ${i + 1} here`)
      const { made, saveElsewhere } = await open(page, 'Table', MADE.Table(many))
      await writeBehind(page, 'Row 118 here')
      await page.mouse.move(viewport.width / 2, 400)
      await page.mouse.wheel(0, -1500)
      await page.waitForTimeout(400)
      const top = () => page.evaluate(() => [...document.querySelectorAll('main, main *')].map(({ scrollTop }) => scrollTop).filter(Boolean))
      const before = await top()
      await saveElsewhere(made.content.replace('Row 3 here', 'Row 3 changed'), { shows: 'Row 3 changed' })
      await page.waitForTimeout(400)
      expect(await top()).toEqual(before)
      await page.keyboard.type('ZZ')
      await expect.poll(() => made.content).toContain('Row 118 hereZZ')
    })

    // Nothing but their cells tells rows apart, and a letter in the wrong one would
    // change another record.
    for (const [name, before, after] of [
      ['a row like it came in its place', [['Alpha one', 'open'], ['Bravo one', 'open']], [['Alpha one', 'open'], ['Delta one', 'open']]],
      ['a row with the same amount came in its place', [['Alpha one', '5'], ['Bravo one', '20']], [['Alpha one', '5'], ['Delta one', '20']]],
      ['it is gone and the next one changed', [['Alpha one', 'open'], ['Bravo one', 'open'], ['Charlie one', 'open']], [['Alpha one', 'open'], ['Charlie two', 'open']]],
      ['another word came in place of its only cell', [['Alpha one'], ['Bravo one']], [['Alpha one'], ['Delta one']]],
    ]) {
      test(`Table: letters go into no other row when ${name}`, async ({ page }) => {
        const table = (rows) => JSON.stringify({
          columns: [{ name: 'item', label: 'Item' }, { name: 'state', label: 'State' }],
          items: rows.map(([item, state = '']) => ({ item, state })), totals: {}, widths: {},
        })
        const { api, made, saves, saveElsewhere } = await open(page, 'Table', table(before))
        api.delay(/GET .pages.content/, 1000)
        await writeBehind(page, 'Bravo one')
        await saveElsewhere(table(after))
        await page.keyboard.type('ZZ')
        await page.keyboard.press('Enter')
        await page.keyboard.type('ZZ')
        await expect(text(page)).toContainText(after.at(-1)[0])
        await page.waitForTimeout(400)
        await page.keyboard.type('YY')
        await page.waitForTimeout(900)
        expect(saves()).toBe(0)
        expect(made.content).toBe(table(after))
        await expect(text(page)).not.toContainText(/ZZ|YY/)
      })
    }

    for (const type of WRITTEN) {
      test(`${type}: an arrow key pressed while the page loads again leaves the text, and what follows it goes nowhere`, async ({ page }) => {
        const { api, made, saveElsewhere } = await open(page, type, MADE[type](LINES))
        api.delay(/GET .pages.content/, 1200)
        await writeBehind(page, 'Bravo one two')
        await saveElsewhere(MADE[type](['New above', ...LINES]))
        await page.keyboard.type('ZZ')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.type('YY')
        await expect.poll(() => made.content).toContain('Bravo one twoZZ')
        await page.keyboard.type('YY')
        await page.waitForTimeout(900)
        expect(made.content).not.toContain('YY')
        await expect(text(page)).not.toContainText('YY')
      })

      // Its lines are the same, so only the page itself tells them apart.
      if (viewport.width > 768) test(`${type}: what is typed while the page loads again does not reach the page that is opened meanwhile`, async ({ page }) => {
        const { api, made, saveElsewhere } = await open(page, type, MADE[type](LINES))
        const other = api.pages.find(({ id }) => id === 103)
        const content = MADE[type](LINES)
        Object.assign(other, { type, content })
        api.delay(/GET .pages.content/, 1500)
        await writeBehind(page, 'Bravo one two', 4)
        await saveElsewhere(MADE[type](['New above', ...LINES]))
        await page.keyboard.type('ZZ')
        await page.getByText('Bills', { exact: true }).first().click()
        await expect(page.locator('h1.journal-page-title')).toHaveText(/Bills/)
        await expect(text(page)).toContainText('Bravo one two')
        await page.waitForTimeout(2500)
        await expect(text(page)).not.toContainText('ZZ')
        expect(other.content).toBe(content)
        expect(made.content).not.toContain('ZZ')
        expect(api.requests.filter(({ method, path }) => method === 'PUT' && path === '/pages/103')).toHaveLength(0)
      })
    }

    for (const field of ['Title', 'Description']) {
      const boards = (...cards) => JSON.stringify({ boards: [{ id: 'todo', title: 'To Do', cards }] })
      const [alpha, bravo] = [card('Alpha one', 'Note a'), card('Bravo one', 'Note b')]

      test(`Kanban: what is typed in a card's ${field.toLowerCase()} while the board loads again goes into that card`, async ({ page }) => {
        const { api, made, saveElsewhere } = await open(page, 'Kanban', boards(alpha, bravo))
        api.delay(/GET .pages.content/, 1200)
        await page.locator('.kanban-card').nth(1).getByTitle(`Edit ${field}`).click()
        await page.keyboard.press('End')
        await saveElsewhere(boards(card('Delta one', 'Note d'), bravo, alpha))
        await page.keyboard.type('ZZ')
        await page.keyboard.press('Enter')
        await page.keyboard.type('YY')
        const typed = field === 'Title' ? { title: 'Bravo oneZZ' } : { description: 'Note bZZ\nYY' }
        await expect.poll(() => JSON.parse(made.content).boards[0].cards.map(({ title, description }) => ({ title, description })))
          .toEqual([{ title: 'Delta one', description: 'Note d' }, { title: 'Bravo one', description: 'Note b', ...typed }, { title: 'Alpha one', description: 'Note a' }])
      })

      test(`Kanban: what is typed in a card's ${field.toLowerCase()} while the board loads again goes nowhere when the card is gone`, async ({ page }) => {
        const { api, made, saves, saveElsewhere } = await open(page, 'Kanban', boards(alpha, bravo))
        api.delay(/GET .pages.content/, 1200)
        await page.locator('.kanban-card').nth(1).getByTitle(`Edit ${field}`).click()
        await page.keyboard.press('End')
        await saveElsewhere(boards(alpha, card('Delta one', 'Note d')))
        await page.keyboard.type('ZZ')
        await expect(text(page)).toContainText('Delta one')
        await page.waitForTimeout(1200)
        expect(saves()).toBe(0)
        expect(made.content).toBe(boards(alpha, card('Delta one', 'Note d')))
        await expect(text(page)).not.toContainText('ZZ')
      })
    }

    test('Kanban: a card deleted elsewhere is closed, and letters go nowhere else', async ({ page }) => {
      const boards = (...cards) => JSON.stringify({ boards: [{ id: 'todo', title: 'To Do', cards }] })
      const { saves, saveElsewhere } = await open(page, 'Kanban', boards(card('Alpha one', 'Note a'), card('Bravo one', 'Note b')))
      await page.locator('.kanban-card').nth(1).getByTitle('Edit Title').click()
      await saveElsewhere(boards(card('Alpha one', 'Note a')))
      await page.keyboard.type('ZZ')
      await page.waitForTimeout(700)
      expect(saves()).toBe(0)
      await expect(page.locator('.kanban-card input, .kanban-card textarea')).toHaveCount(0)
    })

    test('the page is not loaded again under a question, and the caret is there after it', async ({ page }) => {
      const { api, made } = await open(page, 'FlatPage', MADE.FlatPage(LINES))
      await writeBehind(page, 'Bravo one two', 4)
      await page.keyboard.press('Control+k')
      await expect(page.locator('.app-dialog-message')).toHaveText('Enter link')
      await page.waitForTimeout(1200)
      Object.assign(made, { content: MADE.FlatPage(['New above', ...LINES]), revision: 'other' })
      const loads = () => api.requests.filter(({ path }) => path === '/pages/content/101').length
      const before = loads()
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.waitForTimeout(1500)
      expect(loads()).toBe(before)
      await page.keyboard.press('Escape')
      await expect.poll(loads).toBe(before + 1)
      await expect(text(page)).toContainText('New above')
    })

    test('VersatileCalculator: the page is not loaded again under the question about a section', async ({ page }) => {
      const { api, made } = await open(page, 'VersatileCalculator', MADE.VersatileCalculator(LINES))
      await text(page).getByTitle('Remove section').click({ force: true })
      await page.waitForTimeout(1200)
      Object.assign(made, { content: MADE.VersatileCalculator(['New above', ...LINES]), revision: 'other' })
      const loads = () => api.requests.filter(({ path }) => path === '/pages/content/101').length
      const before = loads()
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.waitForTimeout(1500)
      expect(loads()).toBe(before)
      await page.keyboard.press('Escape')
      await expect.poll(loads).toBe(before + 1)
    })

    for (const [name, field] of [['title', 'input'], ['description', 'textarea']]) {
      test(`Kanban: writing goes on in a card's ${name}`, async ({ page }) => {
        const boards = (...cards) => JSON.stringify({ boards: [{ id: 'todo', title: 'To Do', cards }, { id: 'done', title: 'Done', cards: [] }] })
        const { made, saves, saveElsewhere } = await open(page, 'Kanban', boards(card('Alpha one', 'Note a'), card('Bravo one', 'Note b')))
        await page.locator('.kanban-card').nth(1).getByTitle(name === 'title' ? 'Edit Title' : 'Edit Description').click()
        await page.keyboard.press('End')
        await page.keyboard.press('ArrowLeft')
        await saveElsewhere(boards(card('New', ''), card('Alpha one', 'Note a'), card('Bravo one', 'Note b')), { shows: 'New' })
        await expect(page.locator(`.kanban-card ${field}`)).toBeFocused()
        expect(saves()).toBe(0)
        await page.keyboard.type('ZZ')
        await page.keyboard.press('Tab')
        await expect.poll(() => made.content).toContain(name === 'title' ? 'Bravo onZZe' : 'Note ZZb')
        expect(made.content).toContain('"New"')
      })
    }
  })
}
