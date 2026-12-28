import { expect, test } from '@playwright/test'
import { serveNotebook } from '../../phone/fakeApi.mjs'

// Another device saves a Spreadsheet v2 page while a cell is being written in.
// The text of an open cell is in the workbook only once it is finished, so the
// page is not loaded again before that.

const workbook = (text) => JSON.stringify({
  schemaVersion: 1,
  workbook: { id: 'w', name: 'Spreadsheet', sheetOrder: ['s'], sheets: { s: { id: 's', name: 'Sheet1', cellData: { 9: { 1: { v: text, t: 1 } } } } } },
})

async function open(page) {
  const api = await serveNotebook(page, { open: 101 })
  const made = Object.assign(api.pages.find(({ id }) => id === 101), { type: 'SpreadsheetV2', content: workbook('Mine') })
  // The API refuses a save made from an older copy.
  const refused = []
  await page.route((url) => url.pathname === '/pages/101', async (route) => {
    const { baseRevision, pageContent } = route.request().method() === 'PUT' ? route.request().postDataJSON() : {}
    if (!baseRevision || !made.revision || baseRevision === made.revision) return route.fallback()
    refused.push(pageContent)
    return route.fulfill({
      status: 409, json: { revision: made.revision },
      headers: { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true' },
    })
  })
  await page.goto('/')
  await expect(page.locator('.save-state')).toBeVisible({ timeout: 20000 })
  await page.waitForTimeout(500)
  const box = await page.locator('.spreadsheet-v2-editor canvas').first().boundingBox()
  await page.mouse.click(box.x + 200, box.y + 150)
  // The sheet takes the keys a moment after the click.
  await page.waitForTimeout(500)
  const asked = (path) => api.requests.filter((request) => request.method === 'GET' && request.path === path).length
  return {
    api,
    made,
    refused,
    loads: (id = 101) => asked(`/pages/content/${id}`),
    /** The page is left alone for a moment, and then saved by the other device. */
    async saveElsewhere(id, content) {
      await page.waitForTimeout(1500)
      Object.assign(api.pages.find((made) => made.id === id), { content, revision: 'other' })
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    },
  }
}
const notice = (page) => page.getByText('This page was changed somewhere else after you opened it')

for (const [layout, viewport] of [['on a computer', { width: 1300, height: 800 }], ['in the phone layout', { width: 390, height: 800 }]]) {
  test.describe(layout, () => {
    test.use({ viewport })

    test('a half-typed cell stays, and once finished it is refused with the notice', async ({ page }) => {
      const { made, refused, loads, saveElsewhere } = await open(page)
      await page.keyboard.type('half', { delay: 30 })
      await saveElsewhere(101, workbook('Theirs'))
      await page.waitForTimeout(2500)
      expect(loads()).toBe(1)
      await page.keyboard.type('typed', { delay: 30 })
      await page.keyboard.press('Enter')
      await expect(notice(page)).toBeVisible()
      expect(refused.at(-1)).toContain('halftyped')
      expect(loads()).toBe(1)
      expect(made.content).toBe(workbook('Theirs'))
    })

    test('once a cell is given up the page is loaded again, with nothing refused', async ({ page }) => {
      const { made, refused, loads, saveElsewhere } = await open(page)
      await page.keyboard.type('half', { delay: 30 })
      await saveElsewhere(101, workbook('Theirs'))
      await page.waitForTimeout(1500)
      await page.keyboard.press('Escape')
      await expect.poll(loads).toBe(2)
      expect(refused).toEqual([])
      expect(made.content).toBe(workbook('Theirs'))
    })

    // The chosen cell is saved with the page, but nobody has lost anything when
    // that save is refused.
    for (const [what, leave, prepare] of [
      ['only another cell is chosen', async (page) => {
        const box = await page.locator('.spreadsheet-v2-editor canvas').first().boundingBox()
        await page.mouse.click(box.x + 200, box.y + 250)
      }],
      ['a cell is opened and left without typing', async (page) => {
        await page.keyboard.press('F2')
        await page.waitForTimeout(500)
        await page.keyboard.press('Enter')
      }],
      // Univer writes such a cell anew when it is opened.
      ['a cell of two lines is opened and left without typing', async (page) => {
        await page.keyboard.press('F2')
        await page.waitForTimeout(500)
        await page.keyboard.press('Enter')
      }, async (page) => {
        await page.keyboard.type('one', { delay: 30 })
        await page.keyboard.press('Alt+Enter')
        await page.keyboard.type('two', { delay: 30 })
        await page.keyboard.press('Enter')
        await page.keyboard.press('ArrowUp')
      }],
    ]) test(`when ${what} no notice comes and the page is loaded again`, async ({ page }) => {
      const { made, refused, loads } = await open(page)
      await prepare?.(page)
      await page.waitForTimeout(1500)
      Object.assign(made, { content: workbook('Theirs'), revision: 'other' })
      await leave(page)
      await expect.poll(() => refused.length).toBe(1)
      await expect(page.locator('.save-state')).toHaveText('Saved')
      await page.waitForTimeout(1200)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect.poll(loads).toBe(2)
      await expect(notice(page)).toBeHidden()
      expect(made.content).toBe(workbook('Theirs'))
    })

    test('a change made after such a save is still refused with the notice', async ({ page }) => {
      const { made, refused } = await open(page)
      await page.waitForTimeout(1500)
      Object.assign(made, { content: workbook('Theirs'), revision: 'other' })
      await page.keyboard.press('ArrowDown')
      await expect.poll(() => refused.length).toBe(1)
      await page.keyboard.type('typed', { delay: 30 })
      await page.keyboard.press('Enter')
      await expect(notice(page)).toBeVisible()
      expect(refused.at(-1)).toContain('typed')
      expect(made.content).toBe(workbook('Theirs'))
    })

    // The page list stands beside the page only there.
    if (viewport.width > 768) test('a cell left open does not keep the next page from being loaded again', async ({ page }) => {
      const { api, made, loads, saveElsewhere } = await open(page)
      await page.keyboard.type('half', { delay: 30 })
      await page.getByText('Bills', { exact: true }).first().click()
      await expect(page.getByText('About Bills')).toBeVisible()
      expect(made.content).toContain('half')
      await saveElsewhere(103, '<div>Bills from there</div>')
      await expect(page.getByText('Bills from there')).toBeVisible()
      expect(loads(103)).toBe(2)
      expect(api.pages.find(({ id }) => id === 103).content).toBe('<div>Bills from there</div>')
    })
  })
}
