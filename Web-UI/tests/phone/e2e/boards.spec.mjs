import { expect, test } from '@playwright/test'
import { serveNotebook } from '../fakeApi.mjs'

// Boards on a phone: cards are written, moved and deleted in place, in the real
// app with a real finger and real keys.

const card = (title, description = '') => ({ id: title, title, description, createdAt: '2026-01-05T10:00:00.000Z', updatedAt: '2026-01-05T10:00:00.000Z' })
const BOARDS = () => [
  { id: 'todo', title: 'To Do', cards: [card('Water the plants', 'The big one only every second day.'), card('Back up the phone'), card('Clean the oven')] },
  { id: 'doing', title: 'In Progress', cards: [card('Sort the photos from the long summer holiday', 'Up to the 12th so far.')] },
]
const KEYBOARD = 330

const bar = (page) => page.locator('.phone-bar')
const done = (page) => bar(page).getByRole('button', { name: 'Done', exact: true })
const cards = (page) => page.locator('.kanban-card')
const question = (page) => page.locator('.app-dialog-message')
const titles = (made) => JSON.parse(made.content).boards.map((board) => board.cards.map(({ title }) => title))

async function start(page, { boards = BOARDS(), ...more } = {}) {
  const api = await serveNotebook(page, { open: 101 })
  const made = api.pages.find(({ id }) => id === 101)
  Object.assign(made, { type: 'Kanban', content: JSON.stringify({ boards }), hide_title: true, ...more })
  // The test browser has no keyboard, so the window is said to be that much shorter.
  await page.addInitScript(() => {
    const real = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height').get
    let covered = 0
    Object.defineProperty(VisualViewport.prototype, 'height', { get() { return real.call(this) - covered } })
    window.coverBottom = (height) => {
      covered = height
      visualViewport.dispatchEvent(new Event('resize'))
    }
  })
  await page.goto('/')
  await expect(page.locator('.kanban-board').first()).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return { api, made }
}

async function finger(page, from, to) {
  const session = await page.context().newCDPSession(page)
  const touch = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', [from])
  for (let step = 1; step <= 20; step++) {
    await touch('touchMove', [{ x: from.x + ((to.x - from.x) * step) / 20, y: from.y + ((to.y - from.y) * step) / 20 }])
    await page.waitForTimeout(16)
  }
  await page.waitForTimeout(500)
  await touch('touchEnd', [])
}

for (const width of [360, 390]) {
  test.describe(`boards at ${width}px`, () => {
    test.use({ viewport: { width, height: 760 }, isMobile: true, hasTouch: true })

    test('buttons and handles fit a finger, nothing overlaps, and the next board shows', async ({ page }) => {
      await start(page)
      const { small, overlaps, boards } = await page.evaluate(() => {
        const box = (element) => element.getBoundingClientRect()
        const parts = (element) => [...element.querySelectorAll('button, .drag-handle, h2, h3, .kanban-card-description, .kanban-card-timestamp')].map(box)
        const cross = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
        return {
          small: [...document.querySelectorAll('.kanban-container :is(button, .drag-handle)')].filter((element) => box(element).width < 44 || box(element).height < 44).map(({ title }) => title),
          overlaps: [...document.querySelectorAll('.kanban-card, .kanban-board-header')].filter((element) => parts(element).some((a, index, all) => all.some((b, other) => other > index && cross(a, b)))).length,
          boards: [...document.querySelectorAll('.kanban-board')].map((element) => [box(element).left, box(element).width]),
        }
      })
      expect(small).toEqual([])
      expect(overlaps).toBe(0)
      expect(boards).toEqual([[16, 300], [328, 300]])
      const last = await page.locator('.kanban-board').last().boundingBox()
      const add = await page.locator('.add-board').boundingBox()
      expect(add.x - (last.x + last.width)).toBe(12)
    })

    test('title and description are written in the card, with Done in the bar', async ({ page }) => {
      const { made } = await start(page)
      await cards(page).first().getByTitle('Edit Title').tap()
      await expect(bar(page)).toHaveText(/^\s*Card\s+Done\s*$/)
      await page.keyboard.press('End')
      await page.keyboard.type(' today')
      // From one field to the other in one tap.
      await cards(page).first().getByTitle('Edit Description').tap()
      await expect(page.locator('.card-description-input')).toBeFocused()
      await page.keyboard.type(' Twice.')
      await done(page).tap()
      await expect(bar(page).locator('.where')).toBeVisible()
      await expect(page.locator('.kanban-card :is(input, textarea)')).toHaveCount(0)
      await expect.poll(() => JSON.parse(made.content).boards[0].cards[0]).toMatchObject({ title: 'Water the plants today', description: 'The big one only every second day. Twice.' })
    })

    test('the end of a long description is above the keyboard, and stays there while typing', async ({ page }) => {
      const boards = BOARDS()
      boards[0].cards.at(-1).description = Array.from({ length: 40 }, (_, index) => `Line ${index + 1}`).join('\n')
      await start(page, { boards })
      await cards(page).nth(2).getByTitle('Edit Description').tap()
      const field = page.locator('.card-description-input')
      await expect(field).toBeFocused()
      await page.evaluate((height) => window.coverBottom(height), KEYBOARD)
      // The caret is in the last line, so the end of the box tells where it is.
      const lineToBar = async () => (await bar(page).boundingBox()).y - ((await field.boundingBox()).y + (await field.boundingBox()).height - 8)
      await expect.poll(lineToBar).toBeGreaterThan(0)
      for (let line = 0; line < 6; line++) {
        await page.keyboard.press('Enter')
        await page.keyboard.type('more')
        expect(await lineToBar()).toBeGreaterThan(0)
      }
    })

    test('the question names the card, and only Delete deletes it', async ({ page }) => {
      const { made } = await start(page)
      const all = titles(made)
      await cards(page).nth(3).getByTitle('Delete Card').tap()
      await expect(question(page)).toHaveText('Delete the card "Sort the photos from the long summer hol…"?')
      await page.getByRole('button', { name: 'Cancel' }).tap()
      await expect(cards(page)).toHaveCount(4)
      await cards(page).nth(1).getByTitle('Delete Card').tap()
      await expect(question(page)).toHaveText('Delete the card "Back up the phone"?')
      await page.getByRole('button', { name: 'Delete', exact: true }).tap()
      await expect.poll(() => titles(made)).toEqual([['Water the plants', 'Clean the oven'], all[1]])
    })

    test('a card is dragged by its handle to the next board', async ({ page }) => {
      const { made } = await start(page)
      const handle = await cards(page).first().locator('.drag-handle').boundingBox()
      const next = await page.locator('.kanban-board').nth(1).boundingBox()
      const from = { x: handle.x + 22, y: handle.y + 22 }
      await finger(page, from, { x: next.x + 10, y: from.y })
      await expect.poll(() => titles(made)[1]).toContain('Water the plants')
      expect(titles(made)[0]).toEqual(['Back up the phone', 'Clean the oven'])
    })
  })
}

test.describe('boards', () => {
  test.use({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true })

  for (const leave of ['Enter', 'Done', 'Back']) {
    test(`an emptied title left with ${leave} asks once, and Cancel brings the name back`, async ({ page }) => {
      const { made } = await start(page)
      await cards(page).nth(1).getByTitle('Edit Title').tap()
      await page.keyboard.press('Control+a')
      await page.keyboard.press('Backspace')
      if (leave === 'Enter') await page.keyboard.press('Enter')
      else if (leave === 'Done') await done(page).tap()
      else await page.evaluate(() => history.back())
      await expect(question(page)).toHaveText('Delete the card "Back up the phone"?')
      // Long enough for a save, which must not leave the card out.
      await page.waitForTimeout(700)
      await page.getByRole('button', { name: 'Cancel' }).tap()
      await expect(question(page)).toHaveCount(0)
      await expect(cards(page).nth(1).locator('h3')).toHaveText('Back up the phone')
      expect(titles(made)[0]).toEqual(['Water the plants', 'Back up the phone', 'Clean the oven'])
    })
  }

  test('view only has no buttons, no handles and no room for them', async ({ page }) => {
    await start(page, { view_only: true })
    await expect(page.locator('.kanban-container :is(button, .drag-handle)')).toHaveCount(0)
    const [inCard, inTitle] = await cards(page).first().evaluate((element) => [element, element.querySelector('h3')].map((each) => each.getBoundingClientRect().width))
    expect(inCard - inTitle).toBeLessThan(10)
  })

  for (const field of ['title', 'description']) {
    test(`a change from another device is kept while a ${field} is open, and writing goes on in it`, async ({ page }) => {
      const { api, made } = await start(page)
      await cards(page).first().getByTitle(`Edit ${field === 'title' ? 'Title' : 'Description'}`).tap()
      await page.keyboard.press('End')
      await page.keyboard.type(' ab')
      await page.keyboard.press('ArrowLeft')
      await page.waitForTimeout(1200)
      const boards = JSON.parse(made.content).boards
      boards[0].cards.unshift(card('From the computer'))
      Object.assign(made, { content: JSON.stringify({ boards }), revision: 'two' })
      const saves = () => api.requests.filter(({ method, path }) => method === 'PUT' && path === '/pages/101').length
      const before = saves()
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(cards(page).first()).toContainText('From the computer')
      await expect(done(page)).toBeVisible()
      await expect(page.locator('.kanban-card :is(input, textarea)')).toBeFocused()
      expect(saves()).toBe(before)
      await page.keyboard.type('X')
      await done(page).tap()
      await expect.poll(() => JSON.parse(made.content).boards[0].cards[1][field]).toMatch(/ aXb$/)
      expect(titles(made)[0][0]).toBe('From the computer')
    })
  }

  test('an emptied title asks nothing when another device changes the board, and the card stays', async ({ page }) => {
    const { made } = await start(page)
    await cards(page).nth(1).getByTitle('Edit Title').tap()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(1200)
    const boards = JSON.parse(made.content).boards
    boards[0].cards.push(card('From the computer'))
    Object.assign(made, { content: JSON.stringify({ boards }), revision: 'two' })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(cards(page)).toHaveCount(5)
    await expect(done(page)).toBeVisible()
    await expect(question(page)).toHaveCount(0)
    // The name is back, all of it selected.
    await page.keyboard.type('Call the bank')
    await done(page).tap()
    await expect.poll(() => titles(made)[0]).toEqual(['Water the plants', 'Call the bank', 'Clean the oven', 'From the computer'])
  })

  for (const button of ['Delete Card', 'Delete Board']) test(`the page is not loaded again under the question of ${button}`, async ({ page }) => {
    const { api, made } = await start(page)
    await page.getByTitle(button).first().tap()
    await expect(question(page)).toBeVisible()
    await page.waitForTimeout(1200)
    made.revision = 'two'
    const loads = () => api.requests.filter(({ path }) => path === '/pages/content/101').length
    const before = loads()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForTimeout(1500)
    expect(loads()).toBe(before)
    await page.getByRole('button', { name: 'Cancel' }).tap()
    await expect.poll(loads, { timeout: 5000 }).toBe(before + 1)
  })
})
