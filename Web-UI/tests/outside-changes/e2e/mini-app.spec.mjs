import { expect, test } from '@playwright/test'
import { serveNotebook } from '../../phone/fakeApi.mjs'

// Another device saves a Mini App page while text typed in one of the app's own
// fields is not stored yet. The app runs in a frame and doesn't say what it
// holds, so the page is not loaded again while such text stands there.

const app = {
  html: `<p id="stored"></p>
<input id="item"><button id="add">Add</button>
<textarea id="note"></textarea>
<div id="rich" contenteditable></div>
<input id="auto">
<div id="redrawn"></div>
<label><input type="checkbox" id="tick"> Tick</label>
<form id="form"><input id="scratch"><button type="button" id="cancel">Cancel</button></form>`,
  css: '#rich { min-height: 20px }',
  js: `const at = (id) => document.getElementById(id)
at('stored').textContent = await Journals.getItem('item')
at('add').addEventListener('click', async () => {
    await Journals.setItem('item', at('item').value)
    at('stored').textContent = at('item').value
    at('item').value = ''
})
at('auto').addEventListener('input', () => Journals.setItem('auto', at('auto').value))
const draw = (text) => {
    at('redrawn').innerHTML = '<input id="search">'
    at('search').value = text
    at('search').addEventListener('input', () => {
        draw(at('search').value)
        at('search').focus()
    })
}
draw('')
at('cancel').addEventListener('click', () => (at('form').hidden = true))`,
  modules: [],
}
const contentOf = (item) => JSON.stringify({ files: app, kv: { item } })

async function open(page) {
  const api = await serveNotebook(page, { open: 101 })
  const made = Object.assign(api.pages.find(({ id }) => id === 101), { type: 'MiniApp', content: contentOf('Mine') })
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
  const frame = page.frameLocator('.miniapp-preview iframe')
  await expect(frame.locator('#stored')).toHaveText('Mine')
  return {
    api, made, refused, frame,
    /** The page is left alone for a moment, and then saved by the other device. */
    async saveElsewhere(id = 101, content = contentOf('Theirs')) {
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

    test('half-typed text stays, and once stored it is refused with the notice', async ({ page }) => {
      const { made, refused, frame, saveElsewhere } = await open(page)
      await frame.locator('#item').click()
      await page.keyboard.type('half', { delay: 30 })
      await saveElsewhere()
      await page.waitForTimeout(2500)
      await expect(frame.locator('#item')).toHaveValue('half')
      await page.keyboard.type('typed', { delay: 30 })
      await expect(frame.locator('#item')).toHaveValue('halftyped')
      await frame.locator('#add').click()
      await expect(notice(page)).toBeVisible()
      expect(refused.at(-1)).toContain('halftyped')
      expect(made.content).toBe(contentOf('Theirs'))
    })

    test('once the text is taken out again the page is loaded, with nothing refused', async ({ page }) => {
      const { made, refused, frame, saveElsewhere } = await open(page)
      await frame.locator('#item').click()
      await page.keyboard.type('ab', { delay: 30 })
      await saveElsewhere()
      await page.waitForTimeout(1500)
      await expect(frame.locator('#stored')).toHaveText('Mine')
      await page.keyboard.press('Backspace')
      await page.keyboard.press('Backspace')
      await expect(frame.locator('#stored')).toHaveText('Theirs')
      expect(refused).toEqual([])
      expect(made.content).toBe(contentOf('Theirs'))
    })
  })
}

test('text in a large field and in formatted text stays too, also when the person goes on to a tick or the page name', async ({ page }) => {
  const { frame, saveElsewhere } = await open(page)
  await frame.locator('#note').click()
  await page.keyboard.type('a note', { delay: 30 })
  await frame.locator('#rich').click()
  await page.keyboard.type('a line', { delay: 30 })
  await frame.locator('#tick').click()
  await page.locator('.journal-page-title').click()
  await saveElsewhere()
  await page.waitForTimeout(2500)
  await expect(frame.locator('#note')).toHaveValue('a note')
  await expect(frame.locator('#rich')).toHaveText('a line')
  await expect(frame.locator('#stored')).toHaveText('Mine')
})

test('text in a field that the app draws anew at each letter stays, and holds nothing once it is taken out', async ({ page }) => {
  const { frame, saveElsewhere } = await open(page)
  await frame.locator('#search').click()
  await page.keyboard.type('ab', { delay: 30 })
  await saveElsewhere()
  await page.waitForTimeout(2500)
  await expect(frame.locator('#search')).toHaveValue('ab')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await expect(frame.locator('#stored')).toHaveText('Theirs')
})

for (const [what, use] of [
  ['only looked at', async () => {}],
  ['only ticked', ({ frame }) => frame.locator('#tick').click()],
  ['typed in, with the text stored', async ({ page, frame, made }) => {
    await frame.locator('#auto').click()
    await page.keyboard.type('kept', { delay: 30 })
    await expect.poll(() => made.content).toContain('kept')
  }],
  ['typed in, with the form given up', async ({ page, frame }) => {
    await frame.locator('#scratch').click()
    await page.keyboard.type('scratch', { delay: 30 })
    await frame.locator('#cancel').click()
  }],
  ['typed in and then configured', async ({ page, frame }) => {
    await frame.locator('#item').click()
    await page.keyboard.type('gone', { delay: 30 })
    await page.getByRole('link', { name: 'Configure Mini App', exact: true }).click()
    await page.getByRole('link', { name: 'Exit Configuration', exact: true }).click()
    await expect(frame.locator('#stored')).toHaveText('Mine')
  }],
]) {
  test(`an app that was ${what} is still loaded again by itself`, async ({ page }) => {
    const opened = await open(page)
    await use({ page, ...opened })
    await opened.saveElsewhere()
    await expect(opened.frame.locator('#stored')).toHaveText('Theirs')
    expect(opened.refused).toEqual([])
    expect(opened.made.content).toBe(contentOf('Theirs'))
  })
}

test('text left in an app does not keep the next page from being loaded again', async ({ page }) => {
  const { frame, saveElsewhere } = await open(page)
  await frame.locator('#item').click()
  await page.keyboard.type('half', { delay: 30 })
  await page.getByText('Bills', { exact: true }).first().click()
  await expect(page.getByText('About Bills')).toBeVisible()
  await saveElsewhere(103, '<div>Bills from there</div>')
  await expect(page.getByText('Bills from there')).toBeVisible()
})
