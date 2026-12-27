import { expect, test } from '@playwright/test'
import { serveNotebook } from '../../phone/fakeApi.mjs'

// What was typed last stays when a page is left at once, for another page or
// with the whole tab. Page types save a moment after the last change.

const lines = (text) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const click = (selector) => async (page) => {
  await page.locator(selector).first().click()
  await page.keyboard.press('End')
}
const clickAt = (selector, x, y) => async (page) => {
  const box = await page.locator(selector).first().boundingBox()
  await page.mouse.click(box.x + x, box.y + y)
}

// The content each starts with, what shows that it is ready, and how its text is reached.
const KINDS = {
  FlatPage: ['<div>Q</div>', '.page-container', click('.page-container')],
  FlatPageV2: [lines('Q'), '.ProseMirror', click('.ProseMirror')],
  RichText: [JSON.stringify({ blocks: [{ type: 'paragraph', data: { text: 'Q' } }] }), '.ce-paragraph', click('.ce-paragraph')],
  Table: [JSON.stringify({ columns: [{ name: 'item', label: 'Item' }], items: [{ item: 'Q' }], totals: {}, widths: {} }), '.editable-table tbody [contenteditable]', click('.editable-table tbody [contenteditable]')],
  Kanban: [
    JSON.stringify({ boards: [{ id: 'b', title: 'Jobs', cards: [{ id: 'c', title: 'Card', description: '' }] }] }),
    'text="Card"',
    async (page) => {
      await page.getByText('Card', { exact: true }).dblclick()
      await expect(page.locator('.card-title-input')).toBeFocused()
      await page.keyboard.press('End')
    },
  ],
  MiniApp: [
    JSON.stringify({ files: { html: '<input id="i">', css: '', js: "document.getElementById('i').addEventListener('input', (e) => Journals.setItem('k', e.target.value))", modules: [] }, kv: {} }),
    '.miniapp-preview iframe',
    async (page) => {
      await page.waitForTimeout(500)
      await page.frameLocator('.miniapp-preview iframe').locator('#i').click()
    },
  ],
  DrawIO: ['', '.page-container-drawio iframe', (page) => page.frameLocator('.page-container-drawio iframe').locator('#i').click()],
  Excalidraw: [
    '',
    'canvas.interactive',
    async (page) => {
      const at = clickAt('canvas.interactive', 450, 300)
      await at(page)
      await page.keyboard.press('t')
      await at(page)
      await expect(page.locator('textarea.excalidraw-wysiwyg')).toBeFocused()
    },
  ],
  Spreadsheet: ['[{"name":"Sheet 1"}]', '.x-spreadsheet-overlayer', clickAt('.x-spreadsheet-overlayer', 200, 150)],
  SpreadsheetV2: [
    '',
    '.save-state',
    async (page) => {
      await page.waitForTimeout(500)
      await clickAt('.spreadsheet-v2-editor canvas', 200, 150)(page)
    },
  ],
}

// Speaks draw.io's messages. A text is told of only once it is finished.
const DRAWIO = `<input id="i"><script>
  const say = (message) => parent.postMessage(JSON.stringify(message), '*')
  const tell = () => say({ event: 'autosave', xml: '<mxfile>' + i.value + '</mxfile>' })
  addEventListener('message', ({ data }) => JSON.parse(data).action === 'resetEditor' && i.value && tell())
  i.addEventListener('keydown', ({ key }) => key === 'Enter' && tell())
  say({ event: 'init' })
</script>`

async function start(page, type, content) {
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.route('https://embed.diagrams.net/**', (route) => route.fulfill({ contentType: 'text/html', body: DRAWIO }))
  const api = await serveNotebook(page, { open: 101 })
  const made = api.pages.find(({ id }) => id === 101)
  Object.assign(made, { type, content })
  await page.goto('/')
  await page.locator(KINDS[type][1]).first().waitFor({ timeout: 20000 })
  return made
}
const open = (page, name) => page.locator('.page-sidebar-item', { hasText: name }).click({ delay: 60 })

for (const [type, [content, , reach]] of Object.entries(KINDS)) {
  test(`${type}: the last words stay when another page is opened, and show on coming back at once`, async ({ page }) => {
    const made = await start(page, type, content)
    const answers = []
    page.on('response', async (response) => {
      if (response.url().endsWith('/pages/content/101')) answers.push((await response.json()).content)
    })
    await reach(page)
    await page.keyboard.type(' lastwords', { delay: 25 })
    await open(page, 'Bills')
    await open(page, 'Shopping list')
    await expect.poll(() => answers.length).toBe(1)
    expect(answers[0]).toContain('lastwords')
    expect(made.content).toContain('lastwords')
  })

  test(`${type}: the last words stay when the tab is loaded again at once`, async ({ page }) => {
    const made = await start(page, type, content)
    const questions = []
    page.on('dialog', (dialog) => {
      questions.push(dialog.type())
      dialog.accept()
    })
    await reach(page)
    await page.keyboard.type(' lastwords', { delay: 25 })
    if (type === 'DrawIO') await page.keyboard.press('Enter')
    await page.waitForTimeout(30)
    await page.reload()
    await expect.poll(() => made.content).toContain('lastwords')
    expect(questions).toEqual([])
  })
}

test('a page too large to be handed over asks before the tab closes, and not once it is saved', async ({ page }) => {
  const made = await start(page, 'FlatPage', `<div>Q</div><div>${'more words '.repeat(8000)}</div>`)
  const questions = []
  page.on('dialog', (dialog) => {
    questions.push(dialog.type())
    dialog.dismiss()
  })
  await page.locator('.page-container').click({ position: { x: 5, y: 5 } })
  await page.keyboard.type('lastwords', { delay: 25 })
  await page.close({ runBeforeUnload: true })
  await expect.poll(() => questions).toEqual(['beforeunload'])
  await expect.poll(() => made.content).toContain('lastwords')
  await page.waitForTimeout(300)
  const closed = page.waitForEvent('close')
  await page.close({ runBeforeUnload: true })
  await closed
  expect(questions).toHaveLength(1)
})

for (const [does, asks, act] of [
  ['only moved around in asks nothing', false, (page) => page.mouse.wheel(0, 300)],
  [
    'drawn in asks',
    true,
    async (page) => {
      await page.locator('label:has([data-testid="toolbar-rectangle"])').click()
      await page.mouse.move(400, 600)
      await page.mouse.down()
      await page.mouse.move(520, 700, { steps: 5 })
      await page.mouse.up()
    },
  ],
]) {
  test(`a tab closed on a large drawing that was ${does}`, async ({ page }) => {
    const elements = Array.from({ length: 200 }, (_, i) => ({ id: `e${i}`, type: 'rectangle', x: (i % 20) * 90, y: Math.floor(i / 20) * 90, width: 60, height: 50, strokeColor: '#1e1e1e', seed: i + 1, version: 5, versionNonce: i + 1 }))
    await start(page, 'Excalidraw', JSON.stringify({ type: 'excalidraw', version: 2, elements, appState: {} }))
    await page.waitForTimeout(500)
    // The browser asks only on a page that was used.
    await page.mouse.click(600, 760)
    await act(page)
    const asked = page.waitForEvent('dialog').then((dialog) => dialog.accept().then(() => true))
    const closed = page.waitForEvent('close').then(() => false)
    await page.close({ runBeforeUnload: true })
    expect(await Promise.race([asked, closed])).toBe(asks)
    asked.catch(() => {})
  })
}

test('a card keeps its name when its title is emptied and the page left', async ({ page }) => {
  const made = await start(page, 'Kanban', KINDS.Kanban[0])
  await KINDS.Kanban[2](page)
  await page.keyboard.type('s', { delay: 25 })
  for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace')
  await page.locator('.card-title-input').evaluate(() => new Promise((done) => setTimeout(done, 700)))
  await page.reload()
  await page.getByText('Card', { exact: true }).waitFor()
  expect(JSON.parse(made.content).boards[0].cards[0].title).toBe('Card')
})

test('a table that fails to save says so', async ({ page }) => {
  await start(page, 'Table', KINDS.Table[0])
  await page.route('**/pages/101', (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: {} }) : route.fallback()))
  await KINDS.Table[2](page)
  await page.keyboard.type(' more')
  await expect(page.getByText('Page Save Failed')).toBeVisible()
})

test('a task list that is only opened is not saved, and a ticked task is', async ({ page }) => {
  KINDS.TaskList = ['', '.ProseMirror input[type="checkbox"]']
  const content = JSON.stringify({ type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Q' }] }] }] }] })
  const saves = []
  page.on('request', (request) => request.method() === 'PUT' && saves.push(new URL(request.url()).pathname))
  const made = await start(page, 'TaskList', content)
  await page.waitForTimeout(1200)
  expect(saves).toEqual([])
  await page.locator('.ProseMirror input[type="checkbox"]').click()
  await expect.poll(() => made.content).toContain('"checked":true')
})
