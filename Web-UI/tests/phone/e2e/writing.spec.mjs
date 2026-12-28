import { expect, test } from '@playwright/test'
import { serveNotebook } from '../fakeApi.mjs'

// Writing in pages on a phone: the buttons that stand on the keyboard in place
// of the bar, in the real app with a real finger and real keys.

const bar = (page) => page.locator('.phone-bar')
const button = (page, name) => bar(page).getByRole('button', { name, exact: true })
const list = (page) => page.getByRole('dialog', { name: 'Your pages' })
const text = (page) => page.locator('main .journal-page-entries')
const flatPage = (page) => page.locator('main .page-container')
const buttons = (page) => bar(page).getByRole('button').evaluateAll((all) => all.map((each) => each.ariaLabel ?? each.textContent))

const paragraph = (words) => ({ type: 'paragraph', content: [{ type: 'text', text: words }] })
const doc = (...content) => JSON.stringify({ type: 'doc', content })
const task = (words) => ({ type: 'taskItem', attrs: { checked: false }, content: [paragraph(words)] })
const LINES = {
  FlatPage: '<div>First line</div><div>Second line</div>',
  FlatPageV2: doc(paragraph('First line'), paragraph('Second line')),
  TaskList: doc({ type: 'taskList', content: [task('First line'), task('Second line')] }),
  RichText: JSON.stringify({ blocks: [{ type: 'paragraph', data: { text: 'First line' } }] }),
  VersatileCalculator: JSON.stringify({ sections: [{ lines: ['First line'] }] }),
}

async function start(page, type, content = LINES[type]) {
  const api = await serveNotebook(page, { open: 101 })
  const made = api.pages.find(({ id }) => id === 101)
  Object.assign(made, { type, content })
  await page.goto('/')
  await expect(text(page).locator('[contenteditable=true], [contenteditable=""], textarea, input').first()).toBeAttached()
  return { api, made }
}

async function insertMore(page, name) {
  await button(page, 'Insert more').tap()
  await button(page, name).tap()
}

async function answer(page, words) {
  await expect(page.locator('.app-dialog input')).toBeFocused()
  await page.keyboard.type(words)
  await page.keyboard.press('Enter')
}

const TOOLS = {
  FlatPage: ['Undo', 'Bold', 'File or image', 'Web link', 'Insert more', 'Done'],
  FlatPageV2: ['Undo', 'Bold', 'Checklist', 'Bulleted list', 'File or image', 'Web link', 'Insert more', 'Done'],
  TaskList: ['Undo', 'Move out', 'Move under the task above', 'Duplicate', 'Done'],
  RichText: ['Done'],
  VersatileCalculator: ['Done'],
}

for (const width of [360, 390]) {
  test.describe(`writing at ${width}px`, () => {
    test.use({ viewport: { width, height: 760 }, isMobile: true, hasTouch: true })

    for (const type in TOOLS) {
      test(`${type} opens to be read, and a tap in the text brings its buttons until Done`, async ({ page }) => {
        await start(page, type)
        await expect(bar(page).locator('.where')).toBeVisible()
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)

        await text(page).getByText('First line').first().tap()
        await expect(button(page, 'Done')).toBeVisible()
        expect(await buttons(page)).toEqual(TOOLS[type])
        const boxes = await bar(page).getByRole('button').evaluateAll((all) => all.map((each) => each.getBoundingClientRect().toJSON()))
        boxes.forEach((box, index) => {
          expect(box.width).toBeGreaterThan(33)
          expect(box.right).toBeLessThanOrEqual(width)
          if (index) expect(box.left).toBeGreaterThanOrEqual(boxes[index - 1].right)
        })

        await button(page, 'Done').tap()
        await expect(bar(page).locator('.where')).toBeVisible()
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
      })
    }

    for (const type of ['FlatPage', 'FlatPageV2']) {
      for (const content of [LINES[type], null]) {
        test(`a tap under the text of a ${content ? 'short' : 'new'} ${type} starts writing`, async ({ page }) => {
          await start(page, type, content)
          await page.touchscreen.tap(width / 2, 600)
          await expect(button(page, 'Done')).toBeVisible()
          await page.keyboard.type('More')
          await expect(text(page)).toContainText(content ? 'Second lineMore' : 'More')
        })
      }
    }
  })
}

test.describe('writing', () => {
  test.use({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true })

  // Chrome puts a link that can't be edited on a line of its own there.
  for (const kind of ['Web link', 'Page link']) {
    test(`Flat Page: a ${kind.toLowerCase()} stays in its line, typing goes on behind it, and Undo takes it back`, async ({ page }) => {
      const { made } = await start(page, 'FlatPage')
      await text(page).getByText('First line').tap()
      await page.keyboard.press('End')
      if (kind === 'Web link') {
        await button(page, kind).tap()
        await answer(page, 'https://example.com/a')
      } else {
        await insertMore(page, kind)
        await list(page).getByText('Bills', { exact: true }).tap()
      }
      const label = kind === 'Web link' ? 'https://example.com/a' : 'Bills'
      await expect(flatPage(page).locator('div').first().locator('a[contenteditable="false"]')).toHaveText(label)
      await page.keyboard.type('!')
      await expect(flatPage(page).locator('div').first()).toHaveText(`First line${label}!`)
      await expect(flatPage(page).locator('div').nth(1)).toHaveText('Second line')
      await expect.poll(() => made.content).toBe(await flatPage(page).innerHTML())

      await button(page, 'Undo').tap()
      await button(page, 'Undo').tap()
      await expect.poll(() => made.content).toBe(LINES.FlatPage)
    })
  }

  // The first line of a new page is in no block of its own, and the others are.
  test('Flat Page: typing goes on behind a link in the first line of a page', async ({ page }) => {
    const { made } = await start(page, 'FlatPage', 'First line<div>Second line</div>')
    await text(page).tap({ position: { x: 40, y: 12 } })
    await page.keyboard.press('End')
    await button(page, 'Web link').tap()
    await answer(page, 'https://example.com/a')
    await expect(flatPage(page).locator('a')).toHaveCount(1)
    await page.keyboard.type('!')
    await expect.poll(() => flatPage(page).innerText()).toBe('First linehttps://example.com/a!\nSecond line')
    for (let step = 0; step < 3; step++) await button(page, 'Undo').tap()
    await expect.poll(() => made.content).toBe('First line<div>Second line</div>')
  })

  test('Flat Page: a web link on selected words keeps them bold', async ({ page }) => {
    const { made } = await start(page, 'FlatPage')
    await text(page).getByText('First line').tap()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await button(page, 'Bold').tap()
    await button(page, 'Web link').tap()
    await answer(page, 'https://example.com/a')
    await expect(flatPage(page).locator('b a[target="_blank"]')).toHaveText('First line')
    await expect.poll(() => made.content).toContain('<b><a href="https://example.com/a"')
  })

  test('Flat Page: a file by its address with a label stays in its line, and typing goes on behind it', async ({ page }) => {
    await start(page, 'FlatPage')
    await text(page).getByText('First line').tap()
    await page.keyboard.press('End')
    await button(page, 'File or image').tap()
    const form = page.locator('.insert-file')
    await form.getByText('From URL').first().tap()
    await form.getByRole('textbox', { name: 'From URL' }).fill('https://example.com/a.pdf')
    await form.getByRole('textbox', { name: 'Link Label' }).fill('Plan')
    await form.getByRole('button', { name: 'Add' }).tap()
    await expect(flatPage(page).locator('div').first().locator('a[contenteditable="false"]')).toHaveText('Plan')
    await page.keyboard.type('!')
    await expect(flatPage(page).locator('div').first()).toHaveText('First linePlan!')
  })

  test('an upload that fails says so, and writing goes on', async ({ page }) => {
    await start(page, 'FlatPage')
    await page.route(/\/upload-image\//, (route) => route.abort())
    await text(page).getByText('First line').tap()
    await page.keyboard.press('End')
    await button(page, 'File or image').tap()
    await page.locator('.insert-file input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('a') })
    await page.locator('.insert-file').getByRole('button', { name: 'Add' }).tap()
    await expect(page.locator('.app-dialog')).toContainText('File Upload Failed')
    await expect(page.getByText('Uploading...')).toHaveCount(0)
    await page.locator('.app-dialog').getByRole('button', { name: 'OK' }).tap()
    await expect(button(page, 'Done')).toBeVisible()
    await page.keyboard.type('!')
    await expect(text(page)).toContainText('First line!')
  })

  test('Flat Page v2: lists, a table and a page link go in at the caret and are saved', async ({ page }) => {
    const { made } = await start(page, 'FlatPageV2')
    await text(page).getByText('Second line').tap()
    for (const [name, list] of [['Checklist', 'ul[data-type="taskList"]'], ['Bulleted list', 'ul']]) {
      await button(page, name).tap()
      await expect(text(page).locator(list)).toContainText('Second line')
      await button(page, 'Undo').tap()
      await expect(text(page).locator(list)).toHaveCount(0)
    }
    await page.keyboard.press('End')
    await insertMore(page, 'Page link')
    await list(page).getByText('Bills', { exact: true }).tap()
    await expect(text(page).locator('.page-link')).toHaveText('Bills')
    await insertMore(page, 'Table')
    await expect(text(page).locator('table')).toBeVisible()
    await expect.poll(() => made.content).toMatch(/"pageLink".*"table"/)
  })

  test("Flat Page v2: a table's buttons are all in reach while it is written in, and gone after Done", async ({ page }) => {
    await start(page, 'FlatPageV2')
    await text(page).getByText('Second line').tap()
    await insertMore(page, 'Table')
    await page.getByRole('button', { name: 'Table options' }).tap()
    const outside = () => page.locator('.flat-table-menu button').evaluateAll((all) => all.map((each) => each.getBoundingClientRect()).filter(({ left, right }) => left < 0 || right > innerWidth).length)
    await expect(page.locator('.flat-table-menu button')).toHaveCount(13)
    expect(await outside()).toBe(0)
    await page.locator('.flat-table-menu .row-after').tap()
    await expect(text(page).locator('tr')).toHaveCount(4)
    await bar(page).locator('.done').tap()
    await expect(page.locator('.flat-table-menu')).toBeHidden()
  })

  for (const type of ['FlatPage', 'FlatPageV2']) {
    test(`${type}: leaving the link question or the file form goes back to the same place and caret`, async ({ page }) => {
      const lines = Array.from({ length: 80 }, (_, i) => `Line ${i + 1}`)
      await start(page, type, type === 'FlatPage' ? lines.map((line) => `<div>${line}</div>`).join('') : doc(...lines.map(paragraph)))
      const line = text(page).getByText('Line 60', { exact: true })
      await line.scrollIntoViewIfNeeded()
      await line.tap()
      await page.keyboard.press('End')
      const place = () => page.locator('main.journal-page').evaluate((main) => main.scrollTop)
      const before = await place()
      expect(before).toBeGreaterThan(300)
      for (const [name, form] of [['Web link', '.app-dialog'], ['File or image', '.insert-file']]) {
        await button(page, name).tap()
        await expect(page.locator(form)).toBeVisible()
        // At a finger's pace. The editors take a moment to get the caret back.
        await page.waitForTimeout(300)
        await page.goBack()
        await expect(page.locator(form)).toHaveCount(0)
        await expect(button(page, 'Done')).toBeVisible()
        await page.waitForTimeout(150)
        expect(await place()).toBe(before)
      }
      await page.keyboard.type('!')
      await expect(text(page)).toContainText('Line 60!')
    })
  }

  test('Task List: tasks move in and out, and a tick brings no keyboard', async ({ page }) => {
    const { made } = await start(page, 'TaskList')
    await text(page).locator('input[type=checkbox]').first().tap()
    await expect(text(page)).toContainText('1 of 2 complete')
    await page.waitForTimeout(900)
    await expect(bar(page).locator('.where')).toBeVisible()

    await text(page).getByText('Second line').tap()
    const nested = text(page).locator('ul ul').getByText('Second line')
    await button(page, 'Move under the task above').tap()
    await expect(nested).toBeVisible()
    await button(page, 'Move out').tap()
    await expect(nested).toHaveCount(0)
    await button(page, 'Duplicate').tap()
    await expect(text(page).getByText('Second line')).toHaveCount(2)
    await expect.poll(() => made.content.match(/Second line/g)?.length).toBe(2)
  })

  test('the list for a page link opens at the open section and has only pages to pick', async ({ page }) => {
    await start(page, 'FlatPage')
    await text(page).getByText('First line').tap()
    await insertMore(page, 'Page link')
    await expect(list(page).locator('.page-row .name')).toHaveText(['Shopping list', 'Long notes', 'Bills'])
    await expect(list(page).getByRole('button', { name: /Add|actions/ })).toHaveCount(0)
    await list(page).getByRole('button', { name: 'Sections' }).tap()
    await expect(list(page).getByRole('button', { name: 'Garden' })).toBeVisible()
    await expect(list(page).getByRole('button', { name: /Add|actions|Recycle Bin|Manage Profiles|Switch Account/ })).toHaveCount(0)

    await page.goBack()
    await expect(list(page)).toHaveCount(0)
    await expect(button(page, 'Done')).toBeVisible()
    await expect(text(page).locator('a')).toHaveCount(0)

    await button(page, 'Done').tap()
    await bar(page).locator('.where').tap()
    await expect(list(page).getByRole('button', { name: 'Add Page' })).toHaveCount(2)
    await list(page).getByText('Bills', { exact: true }).tap()
    await expect(page.locator('main h1')).toHaveText('Bills')
  })

  test('Back closes what the plus opened, then the keyboard, and stays on the page', async ({ page }) => {
    await start(page, 'FlatPage')
    await text(page).getByText('First line').tap()
    await button(page, 'Insert more').tap()
    await expect(button(page, 'Page link')).toBeVisible()
    await page.goBack()
    await expect(button(page, 'Page link')).toHaveCount(0)
    await expect(button(page, 'Done')).toBeVisible()
    await page.goBack()
    await expect(bar(page).locator('.where')).toBeVisible()
    await expect(page.locator('main h1')).toHaveText('Shopping list')
  })

  test('a page just made opens ready to write in', async ({ page }) => {
    const { api } = await start(page, 'FlatPage')
    await bar(page).locator('.where').tap()
    await list(page).getByRole('button', { name: 'Add Page' }).first().tap()
    await page.locator('.types input[value="FlatPageV2"]').check({ force: true })
    await page.getByRole('textbox', { name: 'Page name' }).fill('Fresh one')
    await page.getByRole('button', { name: 'Create page' }).tap()
    await expect(button(page, 'Done')).toBeVisible()
    await page.keyboard.type('First words')
    await expect.poll(() => api.pages.find(({ name }) => name === 'Fresh one')?.content).toContain('First words')
  })

  test('a change from another device keeps the caret where it was', async ({ page }) => {
    const { made } = await start(page, 'FlatPage')
    await text(page).getByText('Second line').tap()
    await page.keyboard.press('End')
    await page.waitForTimeout(1200)
    Object.assign(made, { content: '<div>Changed line</div><div>Second line</div>', revision: 'two' })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(text(page)).toContainText('Changed line')
    await expect(button(page, 'Done')).toBeVisible()
    await page.waitForTimeout(300)
    await page.keyboard.type(' here')
    await expect(flatPage(page).locator('div').nth(1)).toHaveText('Second line here')
  })
})

test('in a narrow window on a computer, writing goes on when the window gets taller', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 560 })
  await start(page, 'FlatPage')
  await text(page).getByText('First line').click()
  await page.keyboard.press('End')
  await page.setViewportSize({ width: 700, height: 760 })
  await page.waitForTimeout(200)
  await page.keyboard.type('!')
  await expect(text(page)).toContainText('First line!')
})

for (const type of ['FlatPageV2', 'TaskList']) {
  test(`on a computer, a click made while the page opens puts the caret there, ${type}`, async ({ page }) => {
    // The browser tells the editor of a new caret some milliseconds after the
    // click. What the editor set a timer for on getting the focus can run in
    // between, and does so here.
    await page.addInitScript(() => {
      const setTimer = window.setTimeout
      const timers = []
      window.addEventListener('focus', ({ target }) => {
        if (!target.closest?.('.ProseMirror')) return
        window.setTimeout = (run, delay, ...rest) => (delay === 20 ? timers.push(run) : setTimer(run, delay, ...rest))
      }, true)
      window.addEventListener('mouseup', () => {
        window.setTimeout = setTimer
        timers.splice(0).forEach((run) => run())
      }, true)
    })
    await start(page, type)
    await expect(text(page).locator('.ProseMirror')).toBeFocused()
    await text(page).getByText('First line').click()
    await page.keyboard.type('Z')
    await expect(text(page).getByText('Second line', { exact: true })).toBeVisible()
    await expect(text(page).getByText(/^(?=.*Z)[First lneZ]+$/)).toBeVisible()
  })
}
