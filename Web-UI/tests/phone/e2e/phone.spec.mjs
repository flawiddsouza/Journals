import { expect, test } from '@playwright/test'
import { serveNotebook } from '../fakeApi.mjs'

// The phone layout around the pages: the bar, the list of pages, search and
// the menus, in the real app with a real finger.


const bar = (page) => page.locator('.phone-bar')
const openName = (page) => bar(page).locator('.where strong')
const list = (page) => page.getByRole('dialog', { name: 'Your pages' })
const row = (page, name) => list(page).locator('.page-row').filter({ has: page.locator('.name').getByText(name, { exact: true }) })
const done = (page) => bar(page).getByRole('button', { name: 'Done' })
const names = (page) => list(page).locator('.page-row .name')
const searchField = (page) => list(page).getByRole('searchbox', { name: 'Search' })

async function start(page, options) {
  const api = await serveNotebook(page, options)
  await page.goto('/')
  await expect(bar(page)).toBeVisible()
  return api
}

async function openList(page) {
  await bar(page).locator('.where').tap()
  await expect(list(page)).toBeVisible()
}

async function search(page, words) {
  await bar(page).getByRole('button', { name: 'Search' }).tap()
  await expect(searchField(page)).toBeFocused()
  await page.keyboard.type(words)
}

/** Presses until the menu opens, and lets go there. */
async function longPress(page, target) {
  await target.scrollIntoViewIfNeeded()
  const box = await target.boundingBox()
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const session = await page.context().newCDPSession(page)
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await page.waitForTimeout(700)
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

for (const width of [360, 390]) {
  test.describe(`phone at ${width}px`, () => {
    test.use({ viewport: { width, height: 760 }, isMobile: true, hasTouch: true })

    test('the list browses other sections without leaving the open page, and Back closes it', async ({ page }) => {
      await start(page, { open: 101 })
      await expect(openName(page)).toHaveText('Shopping list')
      await expect(bar(page).locator('.where small')).toHaveText('Home › House')
      const address = page.url()

      await openList(page)
      await expect(row(page, 'Shopping list')).toHaveAttribute('aria-current', 'page')
      await list(page).getByRole('button', { name: 'Sections' }).tap()
      await list(page).getByRole('button', { name: 'Recipes', exact: true }).tap()
      await expect(names(page)).toHaveText(['Apple cake', 'Bean stew'])
      await page.goBack()
      await expect(list(page)).toHaveCount(0)
      await expect(openName(page)).toHaveText('Shopping list')
      expect(page.url()).toBe(address)

      await openList(page)
      await list(page).getByRole('button', { name: 'Sections' }).tap()
      await list(page).getByRole('button', { name: 'Recipes', exact: true }).tap()
      await row(page, 'Bean stew').tap()
      await expect(list(page)).toHaveCount(0)
      await expect(openName(page)).toHaveText('Bean stew')
      await expect(page.getByText('About Bean stew')).toBeVisible()
    })

    test('nothing sticks out sideways', async ({ page }) => {
      await start(page, { open: 212 })
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      expect(await overflow()).toBe(0)
      await openList(page)
      expect(await overflow()).toBe(0)
      const outside = await list(page).evaluate((sheet) =>
        [...sheet.querySelectorAll('button, input, select')].filter((e) => {
          const box = e.getBoundingClientRect()
          return box.width > 0 && (box.left < -1 || box.right > innerWidth + 1)
        }).length)
      expect(outside).toBe(0)
    })

    test('the Recycle Bin shows each name in full, with its buttons below', async ({ page }) => {
      const api = await start(page, { open: 101 })
      const deleted_at = '2026-01-07 08:00:00'
      const home = { section_id: 11, section_name: 'House', notebook_name: 'Home', type: 'FlatPage', deleted_at }
      api.recycled = {
        notebooks: [],
        sections: [],
        pages: [
          { ...home, id: 1, name: 'Everything to pack for the two weeks at the lake in August' },
          { ...home, id: 2, name: 'Averylongnamewithoutasinglespaceinitthatcannotbreakanywhere', type: 'PageGroup' },
          { ...home, id: 3, parent_id: 2, name: 'The page inside the group, with a long name of its own' },
        ],
        integrations: [{ id: 4, name: 'Prices', base_url: `https://prices.example/${'long/'.repeat(12)}`, deleted_at }],
      }
      await openList(page)
      await list(page).getByRole('button', { name: 'Sections' }).tap()
      await list(page).getByRole('button', { name: 'Recycle Bin' }).tap()
      await expect(page.locator('.rb-actions')).toHaveCount(4)
      const rows = await page.locator('.rb-row:has(.rb-actions)').evaluateAll((all) =>
        all.map((each) => {
          const name = each.querySelector('.rb-name')
          const buttons = [...each.querySelectorAll('button')].map((button) => button.getBoundingClientRect())
          return {
            whole: name.scrollWidth <= name.clientWidth,
            below: buttons.every((box) => box.top >= each.querySelector('.rb-info').getBoundingClientRect().bottom),
            inside: buttons.every((box) => box.right <= innerWidth - 8),
          }
        }))
      expect(rows).toEqual(Array(4).fill({ whole: true, below: true, inside: true }))
      const sideways = () => page.locator('.recycle-bin').evaluate((bin) => bin.scrollWidth - bin.clientWidth)
      expect(await sideways()).toBe(0)
      await page.getByRole('button', { name: 'Empty Recycle Bin' }).tap()
      await expect(page.getByPlaceholder('yes')).toBeFocused()
      expect(await sideways()).toBe(0)
    })
  })
}

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true })

  test('a page comes back at the place it was left', async ({ page }) => {
    await start(page, { open: 102 })
    await expect(page.getByText('Line 90', { exact: true })).toBeAttached()
    const main = page.locator('main.journal-page')
    await main.evaluate((element) => (element.scrollTop = 900))
    await openList(page)
    await row(page, 'Bills').tap()
    await expect(page.getByText('About Bills')).toBeVisible()
    await openList(page)
    await row(page, 'Long notes').tap()
    await expect(page.getByText('Line 90', { exact: true })).toBeAttached()
    await expect.poll(() => main.evaluate((element) => element.scrollTop)).toBe(900)
    await expect(page.locator('.journal-page-entries')).toHaveCSS('visibility', 'visible')
  })

  test('search finds words in any order and more than ten pages', async ({ page }) => {
    const api = await start(page, { open: 101 })
    await search(page, 'garden plan')
    await expect(row(page, 'Plan for the garden beds')).toBeVisible()
    await expect(list(page).getByText('No page name here has these words.')).toBeVisible()
    await searchField(page).fill('bed')
    await expect(names(page)).toHaveCount(31)
    await expect(names(page).nth(1)).toHaveText('Bed 2')
    await expect(names(page).nth(9)).toHaveText('Bed 10')
    expect(api.requests.filter(({ path }) => path === '/pages/search').at(-1).body).toMatchObject({
      anyOrder: true, limit: 200, firstSectionId: 11,
    })
    await list(page).getByRole('button', { name: 'Cancel' }).tap()
    await expect(list(page)).toHaveCount(0)
  })

  test('Enter opens the first page found, also one in a page group of another section', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.delay(/search/, 400)
    await search(page, 'autumn')
    // Before the answer is here, as a quick thumb does.
    await page.keyboard.press('Enter')
    await expect(page.getByText('About Autumn')).toBeVisible()
    await expect(openName(page)).toHaveText('Seasons')
    await expect(page.locator('.page-group-tabs a.active')).toHaveText('Autumn')

    await search(page, 'spring')
    await row(page, 'Spring').tap()
    await expect(page.getByText('About Spring')).toBeVisible()
    await expect(page.locator('.page-group-tabs a.active')).toHaveText('Spring')
  })

  test('a search that fails says so and can be tried again', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.fail(/search/)
    await search(page, 'apple')
    await expect(list(page).getByRole('alert')).toHaveText('Could not search all pages. Check your connection.')
    await expect(list(page).getByText('No page name here has these words.')).toHaveCount(0)
    api.work()
    await list(page).getByRole('button', { name: 'Try again' }).tap()
    await expect(row(page, 'Apple cake')).toBeVisible()
    await expect(list(page).getByRole('alert')).toHaveCount(0)
  })

  test('a long press opens the menu of a page and presses nothing in it', async ({ page }) => {
    const api = await start(page, { open: 101 })
    await openList(page)
    for (const name of ['Shopping list', 'Long notes', 'Bills']) {
      await longPress(page, row(page, name))
      const menu = page.getByRole('dialog', { name })
      await expect(menu).toBeVisible()
      await page.waitForTimeout(200)
      await expect(menu).toBeVisible()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await page.goBack()
      await expect(menu).toHaveCount(0)
      await expect(list(page)).toBeVisible()
    }
    expect(api.requests.filter(({ method }) => method === 'PUT' || method === 'DELETE')).toEqual([])
  })

  test('renaming and deleting a page from the list show there and on the bar', async ({ page }) => {
    await start(page, { open: 103 })
    await openList(page)
    await longPress(page, row(page, 'Bills'))
    await page.getByRole('button', { name: 'Rename page' }).tap()
    await page.getByRole('alertdialog').getByRole('textbox').fill('Paid bills')
    await page.getByRole('alertdialog').getByRole('button', { name: 'OK' }).tap()
    await expect(row(page, 'Paid bills')).toBeVisible()
    await expect(openName(page)).toHaveText('Paid bills')

    await longPress(page, row(page, 'Paid bills'))
    await page.getByRole('button', { name: 'Delete page' }).tap()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).tap()
    await expect(names(page)).toHaveText(['Shopping list', 'Long notes'])
    await expect(openName(page)).toHaveText('House')
  })

  test('a new page opens, and one that could not be created keeps its name', async ({ page }) => {
    const api = await start(page, { open: 101 })
    await openList(page)
    await list(page).getByRole('button', { name: 'Add Page' }).first().tap()
    const form = page.getByRole('dialog', { name: 'New page' })
    await expect(form.getByRole('textbox', { name: 'Page name' })).toBeFocused()
    await form.getByText('Table', { exact: true }).tap()
    await form.getByRole('textbox', { name: 'Page name' }).fill('Paint colours')
    api.fail(/^POST \/pages$/)
    await form.getByRole('button', { name: 'Create page' }).tap()
    await expect(form.getByRole('alert')).toBeVisible()
    await expect(form.getByRole('textbox', { name: 'Page name' })).toHaveValue('Paint colours')
    api.work()
    await form.getByRole('button', { name: 'Create page' }).tap()
    await expect(form).toHaveCount(0)
    await expect(list(page)).toHaveCount(0)
    await expect(openName(page)).toHaveText('Paint colours')
    expect(api.pages.find(({ name }) => name === 'Paint colours')).toMatchObject({ type: 'Table', section_id: 11 })
    await openList(page)
    // Once the list has been brought up to date.
    await page.waitForLoadState('networkidle')
    await expect(names(page).first()).toHaveText('Paint colours')
  })

  test('the menu of the open page leads to its tools and Back leads to the menu again', async ({ page }) => {
    await start(page, { open: 101 })
    await bar(page).getByRole('button', { name: 'Page actions' }).tap()
    const menu = page.getByRole('dialog', { name: 'Page actions' })
    await menu.getByRole('button', { name: 'History' }).tap()
    const history = page.getByRole('dialog', { name: 'Page History' })
    await history.getByRole('button', { name: /^\d\d-01-2026/ }).tap()
    await expect(history.getByRole('button', { name: 'Restore' })).toBeVisible()
    await page.goBack()
    await expect(history.getByRole('button', { name: 'Restore' })).toHaveCount(0)
    await page.goBack()
    await expect(history).toHaveCount(0)
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  })

  test('a page in a page group and the group each have their menu', async ({ page }) => {
    await start(page, { open: 211 })
    await expect(page.getByText('About Spring')).toBeVisible()
    await bar(page).getByRole('button', { name: 'Page actions' }).tap()
    const menu = page.getByRole('dialog', { name: 'Page actions' })
    await expect(menu.getByRole('button', { name: 'Spring' })).toHaveAttribute('aria-pressed', 'true')
    await expect(menu.getByRole('button', { name: 'History' })).toBeVisible()
    await menu.getByRole('button', { name: 'Seasons' }).tap()
    await expect(menu.getByRole('button', { name: 'History' })).toHaveCount(0)
    await expect(menu.getByRole('button', { name: 'Delete page' })).toBeVisible()
  })

  test('the menu of a tab in a page group acts on that tab', async ({ page }) => {
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const api = await start(page, { open: 211 })
    const tab = (name) => page.locator('.page-group-tabs a', { hasText: name })
    await expect(tab('Spring')).toHaveClass(/active/)
    await longPress(page, tab('Autumn'))
    await page.getByRole('dialog', { name: 'Autumn' }).getByRole('button', { name: 'Rename page' }).tap()
    await page.getByRole('alertdialog').locator('input').fill('Late autumn')
    await page.getByRole('alertdialog').getByRole('button', { name: 'OK' }).tap()
    await expect(tab('Late autumn')).toBeVisible()
    await longPress(page, tab('Late autumn'))
    await page.getByRole('dialog', { name: 'Late autumn' }).getByRole('button', { name: 'Delete page' }).tap()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).tap()
    await expect(page.locator('.page-group-tabs a')).toHaveText(['Spring'])
    expect(api.requests.filter(({ method }) => ['PUT', 'DELETE'].includes(method)).map(({ method, path }) => `${method} ${path}`))
      .toEqual(expect.arrayContaining(['PUT /pages/name/213', 'DELETE /pages/213']))
    expect(errors).toEqual([])
  })

  test('a dialog opened from the menu stays when the browser reports the closing late', async ({ page }) => {
    await page.addInitScript(() => {
      window.addEventListener('popstate', (event) => {
        if (event.late) return
        event.stopImmediatePropagation()
        const later = Object.assign(new PopStateEvent('popstate', { state: event.state }), { late: true })
        setTimeout(() => window.dispatchEvent(later), 300)
      }, true)
    })
    await start(page, { open: 101 })
    await bar(page).getByRole('button', { name: 'Page actions' }).tap()
    await page.getByRole('dialog', { name: 'Page actions' }).getByRole('button', { name: 'Add to Favorites' }).tap()
    const dialog = page.locator('.modal-container')
    await expect(dialog).toBeVisible()
    await page.waitForTimeout(500)
    await expect(dialog).toBeVisible()
    await page.goBack()
    await expect(dialog).toHaveCount(0)
    await expect(openName(page)).toHaveText('Shopping list')
  })

  for (const place of ['another section', 'a search result']) {
    test(`a page unlocked from ${place} stays unlocked in its menu`, async ({ page }) => {
      const api = await start(page, { open: 101 })
      Object.assign(api.pages.find(({ name }) => name === 'Bean stew'), { password_exists: true, locked: true })
      if (place === 'a search result') await search(page, 'bean')
      else {
        await openList(page)
        await list(page).getByRole('button', { name: 'Sections' }).tap()
        await list(page).locator('.s', { hasText: 'Recipes' }).tap()
      }
      const menu = page.getByRole('dialog', { name: 'Bean stew' })
      await longPress(page, row(page, 'Bean stew'))
      await menu.getByRole('button', { name: 'Unlock Page' }).tap()
      await page.getByRole('alertdialog').locator('input').fill('secret')
      await page.getByRole('alertdialog').getByRole('button', { name: 'OK' }).tap()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await page.waitForTimeout(500)
      for (let i = 0; i < 2; i++) {
        await longPress(page, row(page, 'Bean stew'))
        await menu.getByRole('button', { name: /^(Hide|Show) Title$/ }).tap()
        await page.waitForTimeout(500)
      }
    })
  }

  test('a section whose pages fail to load says so and can be tried again', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.fail(/^GET \/pages\/12$/)
    await openList(page)
    await list(page).getByRole('button', { name: 'Sections' }).tap()
    await list(page).getByRole('button', { name: 'Recipes', exact: true }).tap()
    await expect(list(page).getByRole('alert')).toBeVisible()
    api.work()
    await list(page).getByRole('button', { name: 'Try again' }).tap()
    await expect(names(page)).toHaveText(['Apple cake', 'Bean stew'])
  })
})

test.describe('phone, on a slow or failing connection and across profiles', () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true })

  const openHistory = async (page) => {
    await bar(page).getByRole('button', { name: 'Page actions' }).tap()
    await page.getByRole('dialog', { name: 'Page actions' }).getByRole('button', { name: 'History' }).tap()
  }
  const versions = (page) => page.getByRole('dialog', { name: 'Page History' })

  test('a profile picked in the list stays after the list closes', async ({ page }) => {
    await start(page, { open: 101 })
    const profile = list(page).locator('.title select')
    const pick = async (name) => {
      await openList(page)
      const up = list(page).getByRole('button', { name: 'Sections' })
      if (await up.count()) await up.tap()
      await profile.selectOption({ label: name })
      // Its notebooks replace the open page.
      await expect(openName(page)).toHaveText('Your pages')
      await page.goBack()
      await expect(list(page)).toHaveCount(0)
      // What Back does to the address is told to the page only after it.
      await page.waitForTimeout(200)
    }
    await pick('Work')
    expect(new URL(page.url()).hash).toBe('#work')
    await pick('Default')
    expect(new URL(page.url()).hash).toBe('')
    await openList(page)
    await expect(profile.locator('option:checked')).toHaveText('Default')
  })

  test('of two profiles picked while loading, the later one shows', async ({ page }) => {
    await start(page, { open: 101 })
    await openList(page)
    await list(page).getByRole('button', { name: 'Sections' }).tap()
    await expect(list(page).getByText('Recipes')).toBeVisible()
    await page.route(/\/notebooks\?profile_id=5/, async (route) => {
      await new Promise((done) => setTimeout(done, 1000))
      await route.fulfill({ json: [{ id: 9, name: 'Office', expanded: true, sections: [{ id: 91, name: 'Meetings', notebook_id: 9 }] }], headers: { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true' } })
    })
    const late = page.waitForResponse(/profile_id=5/)
    const profile = list(page).locator('.title select')
    await profile.selectOption({ label: 'Work' })
    await profile.selectOption({ label: 'Default' })
    await late
    await page.waitForTimeout(200)
    await expect(profile.locator('option:checked')).toHaveText('Default')
    await expect(list(page).getByText('Recipes')).toBeVisible()
    await expect(list(page).getByText('Meetings')).toHaveCount(0)
  })

  test('a profile picked before the first notebooks are here closes the page of the other', async ({ page }) => {
    const api = await serveNotebook(page, { open: 101 })
    api.delay(/GET \/notebooks/, 1500)
    await page.goto('/')
    await openList(page)
    await list(page).getByRole('button', { name: 'Sections' }).tap()
    await list(page).locator('.title select').selectOption({ label: 'Work' })
    await expect(openName(page)).toHaveText('Your pages')
    await expect(page.getByText('About Shopping list')).toHaveCount(0)
  })

  test('zooming in with two fingers does not lay the page out again', async ({ page }) => {
    await start(page, { open: 102 })
    const size = () => page.locator('.frame').evaluate((frame) => [frame.offsetTop, frame.offsetHeight])
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
    await expect.poll(() => page.evaluate(() => visualViewport.scale)).toBe(2)
    await page.waitForTimeout(100)
    expect(await size()).toEqual([0, 800])
  })

  test('of two pages tapped while loading, the later one opens', async ({ page }) => {
    const api = await start(page, { open: 101 })
    await search(page, 'b')
    await expect(row(page, 'Bean stew')).toBeVisible()
    api.delay(/GET \/pages\/12$/, 1000)
    const loaded = page.waitForResponse(/\/pages\/12$/)
    await row(page, 'Bean stew').tap()
    await row(page, 'Bills').tap()
    await expect(openName(page)).toHaveText('Bills')
    await loaded
    await page.waitForTimeout(200)
    await expect(openName(page)).toHaveText('Bills')
  })

  test('a page tapped after a result from another profile stays open', async ({ page }) => {
    const api = await serveNotebook(page, { open: 101 })
    api.pages.forEach((made) => (made.profile_id = made.section_id === 21 ? 5 : null))
    await page.goto('/')
    await expect(bar(page)).toBeVisible()
    await search(page, 's')
    await expect(row(page, 'Plan for the garden beds')).toBeVisible()
    api.delay(/GET \/notebooks/, 1000)
    const loaded = page.waitForResponse(/\/notebooks\?/)
    await row(page, 'Plan for the garden beds').tap()
    await row(page, 'Bills').tap()
    await expect(openName(page)).toHaveText('Bills')
    await loaded
    await page.waitForTimeout(200)
    await expect(openName(page)).toHaveText('Bills')
    expect(new URL(page.url()).hash).toBe('')
    // The result alone opens, in its own profile.
    await search(page, 'plan')
    await row(page, 'Plan for the garden beds').tap()
    await expect(openName(page)).toHaveText('Plan for the garden beds')
    expect(new URL(page.url()).hash).toBe('#work')
    await openList(page)
    await expect(list(page).locator('.title')).toContainText('Garden')
  })

  test('a title that could not be saved says so', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.fail(/PUT \/pages\/name\//)
    await page.locator('h1.journal-page-title').tap()
    await page.keyboard.type('x')
    await expect(page.getByRole('alertdialog')).toContainText('Page Save Failed')
  })

  test('a history that fails to load says so and can be tried again', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.fail(/page-history/)
    await openHistory(page)
    await expect(versions(page).getByRole('alert')).toBeVisible()
    api.work()
    await versions(page).getByRole('button', { name: 'Try again' }).tap()
    await expect(versions(page).locator('.rows button')).toHaveCount(2)
  })

  test('a history that arrives late is not shown for the next page', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.delay(/page-history\/101/, 1000)
    api.delay(/page-history\/103/, 3000)
    const late = page.waitForResponse(/page-history\/101/)
    await openHistory(page)
    await page.goBack()
    await page.goBack()
    await openList(page)
    await row(page, 'Bills').tap()
    await late
    await openHistory(page)
    await page.waitForTimeout(300)
    await expect(versions(page).locator('.rows button')).toHaveCount(0)
    await expect(versions(page).locator('.rows button')).toHaveCount(2)
  })
})

test.describe('phone, what a person does next', () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true })

  const pageAction = async (page, name) => {
    await bar(page).getByRole('button', { name: 'Page actions' }).tap()
    await page.getByRole('dialog', { name: 'Page actions' }).getByRole('button', { name, exact: true }).tap()
  }
  const answer = async (page, text) => {
    await page.getByRole('alertdialog').locator('input').fill(text)
    await page.getByRole('alertdialog').getByRole('button', { name: 'OK' }).tap()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  }
  const section = async (page, name) => {
    await openList(page)
    const up = list(page).getByRole('button', { name: 'Sections' })
    if (await up.count()) await up.tap()
    await list(page).locator('.s', { hasText: name }).tap()
  }
  const tabs = (page) => page.locator('.page-group-tabs a')

  // Chrome's Back button skips an entry that was added to without a tap, which
  // page.goBack() does not show.
  test('Back adds nothing to the history, so a second Back stays in the app', async ({ page }) => {
    await start(page, { open: 101 })
    await pageAction(page, 'History')
    await page.evaluate(() => {
      window.added = 0
      const push = history.pushState.bind(history)
      history.pushState = (...entry) => (window.added++, push(...entry))
    })
    for (const left of [1, 0]) {
      await page.goBack()
      await expect(page.locator('.phone-layer')).toHaveCount(left)
    }
    expect(await page.evaluate(() => window.added)).toBe(0)
  })

  test('a result tapped from the field in the list opens and closes the list', async ({ page }) => {
    await start(page, { open: 101 })
    await openList(page)
    await searchField(page).tap()
    await page.keyboard.type('bean')
    await row(page, 'Bean stew').tap()
    await expect(openName(page)).toHaveText('Bean stew')
    await expect(list(page)).toHaveCount(0)
  })

  test('a change to a page opened from another section is still there on coming back', async ({ page }) => {
    await start(page, { open: 101 })
    await section(page, 'Recipes')
    await row(page, 'Bean stew').tap()
    await pageAction(page, 'Rename page')
    await answer(page, 'Bean soup')
    await expect(openName(page)).toHaveText('Bean soup')
    await openList(page)
    await row(page, 'Apple cake').tap()
    await expect(openName(page)).toHaveText('Apple cake')
    await openList(page)
    await row(page, 'Bean soup').tap()
    await expect(openName(page)).toHaveText('Bean soup')
  })

  test('a page that loads late closes nothing opened since', async ({ page }) => {
    const api = await start(page, { open: 101 })
    await search(page, 'bean')
    await expect(row(page, 'Bean stew')).toBeVisible()
    api.delay(/GET \/pages\/12$/, 1000)
    const loaded = page.waitForResponse(/\/pages\/12$/)
    await row(page, 'Bean stew').tap()
    await list(page).getByRole('button', { name: 'Cancel' }).tap()
    await pageAction(page, 'Rename page')
    await page.getByRole('alertdialog').locator('input').fill('Half typed')
    await loaded
    await page.waitForTimeout(300)
    await expect(page.getByRole('alertdialog').locator('input')).toHaveValue('Half typed')
    await expect(openName(page)).toHaveText('Shopping list')
  })

  test('a page group opened from the search goes to that page once', async ({ page }) => {
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await start(page, { open: 101 })
    await search(page, 'autumn')
    await list(page).locator('.page-row').first().tap()
    await expect(tabs(page).filter({ hasText: 'Autumn' })).toHaveClass(/active/)
    await tabs(page).filter({ hasText: 'Spring' }).tap()
    await pageAction(page, 'Duplicate page')
    await expect(tabs(page)).toHaveCount(3)
    await expect(tabs(page).filter({ hasText: 'Autumn' })).not.toHaveClass(/active/)
    expect(errors).toEqual([])
  })

  test('a form being filled in stays when the phone is turned', async ({ page }) => {
    await start(page, { open: 101 })
    await openList(page)
    await list(page).getByRole('button', { name: 'Add Page' }).first().tap()
    const form = page.getByRole('dialog', { name: 'New page' })
    await form.locator('input:not([type=radio])').first().fill('Half typed')
    await page.setViewportSize({ width: 844, height: 390 })
    await page.waitForTimeout(200)
    await expect(form.locator('input:not([type=radio])').first()).toHaveValue('Half typed')
    await page.goBack()
    await page.goBack()
    await expect(page.locator('.journal-left-sidebar')).toBeVisible()
  })

  const written = {
    FlatPage: (lines) => lines.map((line) => `<div>${line}</div>`).join(''),
    FlatPageV2: (lines) => JSON.stringify({ type: 'doc', content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) }),
    RichText: (lines) => JSON.stringify({ blocks: lines.map((text) => ({ type: 'paragraph', data: { text } })) }),
    VersatileCalculator: (lines) => JSON.stringify({ sections: [{ lines }] }),
    Table: (lines) => JSON.stringify({ columns: ['item', 'note', 'price'].map((name) => ({ name, label: name })), items: lines.map((item) => ({ item })), totals: {}, widths: {} }),
  }
  for (const [kind, open, id, type] of [
    ['Flat Page', 101, 101, 'FlatPage'], ['Flat Page v2', 101, 101, 'FlatPageV2'], ['page in a page group', 211, 212, 'FlatPage'],
    ['Rich Text', 101, 101, 'RichText'], ['calculator', 101, 101, 'VersatileCalculator'], ['Table', 101, 101, 'Table'],
  ]) {
    test(`the line at the top stays there when the phone is turned, ${kind}`, async ({ page }) => {
      const api = await serveNotebook(page, { open })
      const made = api.pages.find((other) => other.id === id)
      const lines = Array.from({ length: 90 }, (_, i) => `Line ${i + 1} ${'and more words '.repeat((i % 3) * 5)}`)
      made.type = type
      made.content = written[type](lines)
      await page.goto('/')
      const line = page.getByText(/^Line 40 /)
      await line.waitFor()
      // Some editors go to their end once they are ready.
      await page.waitForTimeout(500)
      await line.evaluate((element) => {
        element.scrollIntoView({ block: 'start' })
        const header = element.closest('table')?.querySelector('thead th')
        if (header) element.closest('main').scrollTop -= header.offsetHeight
      })
      await page.waitForTimeout(300)
      // How far the line is below the top edge of what scrolls it, or below the
      // header row that a table keeps there.
      const below = () => line.evaluate((element) => {
        let scroller = element.parentElement
        while (scroller.scrollHeight <= scroller.clientHeight || !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
        const header = element.closest('table')?.querySelector('thead th')
        return Math.abs(element.getBoundingClientRect().top - (header?.getBoundingClientRect().bottom ?? scroller.getBoundingClientRect().top))
      })
      // The last two turns are those of a narrower phone, which keeps its layout.
      for (const [width, height, frame] of [[844, 390, '.journal-left-sidebar'], [390, 844, '.phone-bar'], [740, 360, '.phone-bar'], [360, 740, '.phone-bar']]) {
        await page.setViewportSize({ width, height })
        await expect(page.locator(frame)).toBeVisible()
        await expect.poll(below).toBeLessThan(12)
      }

      // Left and opened again, which draws the page anew.
      await page.setViewportSize({ width: 390, height: 844 })
      await expect.poll(below).toBeLessThan(12)
      await page.waitForTimeout(200)
      for (const name of ['Bills', api.pages.find((other) => other.id === open).name]) {
        await search(page, name)
        await list(page).locator('.page-row').first().tap()
        await expect(openName(page)).toHaveText(name)
      }
      await expect.poll(() => line.isVisible()).toBe(true)
      await expect.poll(below).toBeLessThan(12)
      await page.waitForTimeout(200)
      await page.setViewportSize({ width: 844, height: 390 })
      await expect(page.locator('.journal-left-sidebar')).toBeVisible()
      await expect.poll(below).toBeLessThan(12)
    })
  }

  test('a Task List scrolled while the phone is turned stays there when it is turned back', async ({ page }) => {
    const api = await serveNotebook(page, { open: 101 })
    const items = Array.from({ length: 90 }, (_, i) => ({ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: `Line ${i + 1} ${'and more words '.repeat((i % 3) * 5)}` }] }] }))
    Object.assign(api.pages.find(({ id }) => id === 101), { type: 'TaskList', content: JSON.stringify({ type: 'doc', content: [{ type: 'taskList', content: items }] }) })
    await page.goto('/')
    await expect(page.getByText(/^Line 40 /)).toBeAttached()
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(page.locator('.journal-left-sidebar')).toBeVisible()
    // Down only: the list is wider than what shows of it here.
    await page.getByText(/^Line 40 /).evaluate((element) => {
      const list = element.closest('.task-list-editor')
      list.scrollTop += element.getBoundingClientRect().top - list.getBoundingClientRect().top
    })
    await page.waitForTimeout(300)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(bar(page)).toBeVisible()
    const below = () => page.getByText(/^Line 40 /).evaluate((element) => Math.abs(element.getBoundingClientRect().top - element.closest('main').getBoundingClientRect().top))
    await expect.poll(below).toBeLessThan(25)
  })

  test('a board stays where it was scrolled to when the phone is turned', async ({ page }) => {
    const api = await serveNotebook(page, { open: 101 })
    const cards = Array.from({ length: 40 }, (_, i) => ({ id: `card-${i}`, title: `Card ${i}`, description: '', createdAt: '2026-01-01T10:00:00.000Z' }))
    Object.assign(api.pages.find(({ id }) => id === 101), { type: 'Kanban', content: JSON.stringify({ boards: [{ id: 'jobs', title: 'Jobs', cards }] }) })
    await page.goto('/')
    const column = page.locator('.kanban-cards').first()
    await expect(column).toContainText('Card 9')
    // The card at the top, and how much of it is above the edge. Cards have another
    // height in the other layout.
    const place = () => column.evaluate((element) => {
      const edge = element.getBoundingClientRect().top
      const boxes = [...element.children].map((card) => card.getBoundingClientRect())
      const first = boxes.findIndex(({ bottom }) => bottom > edge)
      return first + (edge - boxes[first].top) / boxes[first].height
    })
    await column.evaluate((element) => (element.scrollTop = 1500))
    const before = await place()
    expect(before).toBeGreaterThan(5)
    for (const [width, height, frame] of [[844, 390, '.journal-left-sidebar'], [390, 844, '.phone-bar']]) {
      await page.setViewportSize({ width, height })
      await expect(page.locator(frame)).toBeVisible()
      await expect.poll(async () => Math.abs((await place()) - before)).toBeLessThan(0.05)
      // Nothing moves it later on.
      await page.waitForTimeout(300)
      expect(Math.abs((await place()) - before)).toBeLessThan(0.05)
    }
  })

  test('a page whose place could not be saved is added once and opens', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.fail(/sort-order/)
    await openList(page)
    await list(page).getByRole('button', { name: 'Add Page' }).first().tap()
    const form = page.getByRole('dialog', { name: 'New page' })
    await form.locator('input:not([type=radio])').first().fill('Paint colours')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alertdialog')).toContainText('could not be saved')
    await page.getByRole('alertdialog').getByRole('button', { name: 'OK' }).tap()
    await expect(openName(page)).toHaveText('Paint colours')
    expect(api.pages.filter(({ name }) => name === 'Paint colours')).toHaveLength(1)
  })

  test('the list of the open section shows what changed elsewhere and from a result', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.pages.push({ ...api.pages.find(({ id }) => id === 103), id: 104, name: 'Made on the PC' })
    await openList(page)
    await expect(row(page, 'Made on the PC')).toBeVisible()
    await list(page).getByRole('button', { name: 'Sections' }).tap()
    await searchField(page).tap()
    await page.keyboard.type('bills')
    await longPress(page, row(page, 'Bills'))
    await page.getByRole('dialog', { name: 'Bills' }).getByRole('button', { name: 'Delete page' }).tap()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).tap()
    await expect(row(page, 'Bills')).toHaveCount(0)
    await list(page).getByRole('button', { name: 'Cancel' }).tap()
    await list(page).locator('.s', { hasText: 'House' }).tap()
    await expect(names(page)).toHaveText(['Shopping list', 'Long notes', 'Made on the PC'])
    await expect(openName(page)).toHaveText('Shopping list')
  })

  test('starting without a connection says so and can be tried again', async ({ page }) => {
    const api = await serveNotebook(page, { open: 101 })
    api.fail(/./)
    await page.goto('/')
    await openList(page)
    await expect(list(page).getByRole('alert').first()).toBeVisible()
    api.work()
    await list(page).getByRole('button', { name: 'Try again' }).first().tap()
    await expect(openName(page)).toHaveText('Shopping list')
    await expect(list(page).getByRole('alert')).toHaveCount(0)
  })

  test('a page group that fails to load says so and can be tried again', async ({ page }) => {
    const api = await serveNotebook(page, { open: 211 })
    api.fail(/page-group/)
    await page.goto('/')
    await page.getByRole('button', { name: 'Try again' }).tap()
    await expect(page.locator('.page-holder-empty[role=alert]')).toBeVisible()
    api.work()
    await page.getByRole('button', { name: 'Try again' }).tap()
    await expect(tabs(page)).toHaveCount(2)
  })

  test('a change that did not reach the server says so and shows nowhere', async ({ page }) => {
    const api = await start(page, { open: 101 })
    for (const [action, pattern] of [['Rename page', /pages\/name/], ['Delete page', /DELETE/]]) {
      api.fail(pattern)
      await pageAction(page, action)
      if (action === 'Rename page') await page.getByRole('alertdialog').locator('input').fill('Other name')
      await page.getByRole('alertdialog').getByRole('button', { name: action === 'Rename page' ? 'OK' : 'Delete' }).tap()
      await expect(page.getByRole('alertdialog')).toContainText('could not be saved')
      await page.getByRole('alertdialog').getByRole('button', { name: 'OK' }).tap()
      await expect(openName(page)).toHaveText('Shopping list')
    }
    await openList(page)
    await expect(row(page, 'Shopping list')).toBeVisible()
    await expect(row(page, 'Other name')).toHaveCount(0)
  })

  test('a page in a page group comes back at the place it was left', async ({ page }) => {
    const api = await serveNotebook(page, { open: 211 })
    api.pages.find(({ id }) => id === 212).content = Array.from({ length: 90 }, (_, i) => `<div>Line ${i + 1}</div>`).join('')
    await page.goto('/')
    await expect(page.getByText('Line 9', { exact: true })).toBeVisible()
    const scrolled = (top) => page.evaluate((top) => {
      const all = [...document.querySelectorAll('.page-holder *')].filter((element) => element.scrollHeight > element.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(element).overflowY))
      if (top) all[0].scrollTop = top
      return all[0]?.scrollTop
    }, top)
    expect(await scrolled(700)).toBe(700)
    await openList(page)
    await row(page, 'Bed 1').tap()
    await expect(openName(page)).toHaveText('Bed 1')
    await openList(page)
    await row(page, 'Seasons').tap()
    await expect.poll(() => scrolled(0)).toBe(700)
  })

  test('the bar follows a title typed on the page', async ({ page }) => {
    await start(page, { open: 101 })
    await page.locator('h1.journal-page-title').tap()
    await page.keyboard.press('End')
    await page.keyboard.type(' two')
    await done(page).tap()
    await expect(openName(page)).toHaveText('Shopping list two')
  })
})

test.describe('phone, on a slow connection while the person goes on', () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true })

  const form = (page) => page.getByRole('dialog', { name: 'New page' })
  const nameField = (page) => form(page).getByRole('textbox', { name: 'Page name' })
  const addPage = async (page, name, which = 'first') => {
    await list(page).getByRole('button', { name: 'Add Page' })[which]().tap()
    await nameField(page).fill(name)
  }
  const fromMenu = async (page, name, action) => {
    await longPress(page, row(page, name))
    await page.getByRole('dialog', { name, exact: true }).getByRole('button', { name: action, exact: true }).tap()
  }
  const answer = async (page, text) => {
    await page.getByRole('alertdialog').locator('input').fill(text)
    await page.getByRole('alertdialog').getByRole('button', { name: 'OK' }).tap()
  }

  test('a list asked for before a title is saved does not bring the old title back', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.late(/GET \/pages\/11$/, 1200)
    await page.locator('h1.journal-page-title').tap()
    await page.keyboard.press('End')
    await page.keyboard.type(' two')
    await done(page).tap()
    const listed = page.waitForResponse(/\/pages\/11$/)
    await openList(page)
    await listed
    await page.waitForTimeout(200)
    await expect(openName(page)).toHaveText('Shopping list two')
    await expect(row(page, 'Shopping list two')).toBeVisible()
  })

  for (const [place, name] of [['the open section', 'Bills'], ['another section', 'Bean stew']]) {
    test(`of two quick changes in ${place} the list shows both and never goes back`, async ({ page }) => {
      const api = await start(page, { open: 101 })
      await openList(page)
      if (place === 'another section') {
        await list(page).getByRole('button', { name: 'Sections' }).tap()
        await list(page).locator('.s', { hasText: 'Recipes' }).tap()
      }
      await expect(row(page, name)).toBeVisible()
      await page.waitForTimeout(200)
      api.late(/GET \/pages\/1[12]$/, 1500)
      await fromMenu(page, name, 'Duplicate page')
      await page.waitForTimeout(300)
      await fromMenu(page, name, 'Rename page')
      await answer(page, 'Newest name')
      await expect(row(page, 'Newest name')).toBeVisible()
      for (let i = 0; i < 50; i++) {
        expect(await row(page, name).count()).toBe(0)
        await page.waitForTimeout(100)
      }
      await expect(row(page, `${name} (copy)`)).toBeVisible()
    })
  }

  test('a page deleted while the list is asked for does not come back', async ({ page }) => {
    const api = await start(page, { open: 101 })
    await openList(page)
    await expect(row(page, 'Bills')).toBeVisible()
    await page.goBack()
    api.late(/GET \/pages\/11$/, 2500)
    await openList(page)
    await fromMenu(page, 'Bills', 'Delete page')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).tap()
    await expect(row(page, 'Bills')).toHaveCount(0)
    for (let i = 0; i < 40; i++) {
      expect(await row(page, 'Bills').count()).toBe(0)
      await page.waitForTimeout(100)
    }
  })

  test('a section opened during a slow change shows its pages at once', async ({ page }) => {
    const api = await start(page, { open: 101 })
    await openList(page)
    api.delay(/duplicate-page/, 5000)
    await fromMenu(page, 'Bills', 'Duplicate page')
    await list(page).getByRole('button', { name: 'Sections' }).tap()
    await list(page).locator('.s', { hasText: 'Recipes' }).tap()
    await expect(row(page, 'Bean stew')).toBeVisible({ timeout: 2000 })
  })

  test('styles saved late close nothing opened since', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.delay(/pages\/styles/, 2500)
    await bar(page).getByRole('button', { name: 'Page actions' }).tap()
    await page.getByRole('dialog', { name: 'Page actions' }).getByRole('button', { name: /Styles/ }).tap()
    const saved = page.waitForResponse(/pages\/styles/)
    await page.getByRole('button', { name: 'Save Styles' }).tap()
    await page.goBack()
    await page.goBack()
    await openList(page)
    await addPage(page, 'Half typed')
    await saved
    await page.waitForTimeout(300)
    await expect(nameField(page)).toHaveValue('Half typed')
  })

  test('a page made after its form was closed is listed and closes nothing', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.delay(/POST \/pages$/, 1500)
    await openList(page)
    const made = page.waitForResponse(/sort-order/)
    await addPage(page, 'First one')
    await form(page).getByRole('button', { name: 'Create page' }).tap()
    await form(page).getByRole('button', { name: 'Close' }).tap()
    await addPage(page, 'Half typed')
    await made
    await page.waitForTimeout(300)
    await expect(nameField(page)).toHaveValue('Half typed')
    await page.goBack()
    await expect(names(page).first()).toHaveText('First one')
    await expect(openName(page)).toHaveText('Shopping list')
  })

  test('a page made after its form was closed is listed when the phone was turned meanwhile', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.delay(/POST \/pages$/, 2500)
    await openList(page)
    await addPage(page, 'First one')
    await form(page).getByRole('button', { name: 'Create page' }).tap()
    await page.goBack()
    await page.goBack()
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(page.locator('.journal-right-sidebar')).toBeVisible()
    await expect(page.locator('.journal-right-sidebar')).toContainText('First one')
    await expect(page.locator('h1.journal-page-title')).toHaveText('Shopping list')
  })

  test('a page that could not be made after its form was closed is told by its name', async ({ page }) => {
    const api = await start(page, { open: 101 })
    api.delay(/POST \/pages$/, 800)
    api.fail(/POST \/pages$/)
    await openList(page)
    await addPage(page, 'First one')
    await form(page).getByRole('button', { name: 'Create page' }).tap()
    await form(page).getByRole('button', { name: 'Close' }).tap()
    await expect(page.getByRole('alertdialog')).toContainText('"First one" could not be created')
  })

  test('a result still loading when the search is left opens nothing', async ({ page }) => {
    const api = await start(page, { open: 101 })
    await openList(page)
    await searchField(page).tap()
    await page.keyboard.type('bean')
    await expect(row(page, 'Bean stew')).toBeVisible()
    api.delay(/GET \/pages\/12$/, 1500)
    const loaded = page.waitForResponse(/\/pages\/12$/)
    await row(page, 'Bean stew').tap()
    await list(page).getByRole('button', { name: 'Cancel' }).tap()
    await addPage(page, 'Half typed')
    await loaded
    await page.waitForTimeout(300)
    await expect(nameField(page)).toHaveValue('Half typed')
    await expect(openName(page)).toHaveText('Shopping list')
  })

  test('a result still loading when only the search is left opens nothing', async ({ page }) => {
    const api = await start(page, { open: 101 })
    await openList(page)
    await searchField(page).tap()
    await page.keyboard.type('bean')
    await expect(row(page, 'Bean stew')).toBeVisible()
    api.delay(/GET \/pages\/12$/, 1000)
    const loaded = page.waitForResponse(/\/pages\/12$/)
    await row(page, 'Bean stew').tap()
    await list(page).getByRole('button', { name: 'Cancel' }).tap()
    await loaded
    await page.waitForTimeout(300)
    await expect(list(page)).toBeVisible()
    await expect(openName(page)).toHaveText('Shopping list')
  })

  test('a result in the open page group does not undo a tab tapped after it', async ({ page }) => {
    const api = await start(page, { open: 211 })
    const tab = (name) => page.locator('.page-group-tabs a').filter({ hasText: name })
    await expect(tab('Autumn')).toBeVisible()
    api.delay(/GET \/page-group\//, 1000)
    await search(page, 'autumn')
    await list(page).locator('.page-row').first().tap()
    await expect(tab('Autumn')).toHaveClass(/active/, { timeout: 700 })
    await tab('Spring').tap()
    await page.waitForTimeout(1500)
    await expect(tab('Spring')).toHaveClass(/active/)
  })

  test('a page unlocked in its group stays so there and in the search', async ({ page }) => {
    const api = await serveNotebook(page, { open: 211 })
    Object.assign(api.pages.find(({ id }) => id === 212), { password_exists: true, locked: true })
    await page.goto('/')
    const tab = (name) => page.locator('.page-group-tabs a').filter({ hasText: name })
    await longPress(page, tab('Spring'))
    await page.getByRole('dialog', { name: 'Spring' }).getByRole('button', { name: 'Unlock Page' }).tap()
    await answer(page, 'secret')
    await expect(page.getByText('About Spring')).toBeVisible()

    await search(page, 'spring')
    await longPress(page, list(page).locator('.page-row').first())
    await expect(page.getByRole('dialog', { name: 'Spring' }).getByRole('button', { name: 'Rename page' })).toBeVisible()
    await page.goBack()

    await searchField(page).fill('autumn')
    await expect(row(page, 'Autumn')).toBeVisible()
    await fromMenu(page, 'Autumn', 'Rename page')
    await answer(page, 'October')
    await expect(tab('October')).toHaveCount(1)
    await page.goBack()
    await expect(page.getByText('About Spring')).toBeVisible()
  })

  const LONG = Array.from({ length: 90 }, (_, i) => `Line ${i + 1} ${'and more words '.repeat((i % 3) * 5)}`)
  const long = {
    FlatPage: (extra = '') => LONG.map((line, i) => `<div>${line}</div>${i === 20 ? extra : ''}`).join(''),
    Table: () => JSON.stringify({ columns: ['item', 'note'].map((name) => ({ name, label: name })), items: LONG.map((item) => ({ item })), totals: {}, widths: {} }),
  }
  const top = (page) => page.locator('main.journal-page').evaluate((main) => main.scrollTop)
  // Where a line stands on the screen.
  const lineY = (page) => page.getByText(/^Line 30 /).evaluate((element) => element.getBoundingClientRect().top)
  const open = async (page, name) => {
    await openList(page)
    await row(page, name).tap()
    await expect(openName(page)).toHaveText(name)
  }
  const drag = async (page, from, to) => {
    const session = await page.context().newCDPSession(page)
    const touch = (type, y) => session.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y }] })
    await touch('touchStart', from)
    for (let step = 1; step <= 10; step++) {
      await touch('touchMove', from + ((to - from) * step) / 10)
      await page.waitForTimeout(30)
    }
    await touch('touchEnd')
  }
  /** A long page, scrolled by hand and left for another one. */
  async function leaveLong(page, type) {
    const api = await serveNotebook(page, { open: 101 })
    const made = api.pages.find(({ id }) => id === 101)
    Object.assign(made, { type, content: long[type]() })
    await page.goto('/')
    await page.getByText(/^Line 90 /).waitFor()
    // A font that comes later wraps the lines anew.
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(500)
    await drag(page, 300, 320)
    await page.locator('main.journal-page').evaluate((main) => (main.scrollTop = 1500))
    await page.waitForTimeout(300)
    const left = await lineY(page)
    await open(page, 'Bills')
    /** Whether the page stands where it was left. */
    const isBack = async () => Math.abs((await lineY(page)) - left) < 3
    return { api, made, isBack }
  }

  for (const type of ['Table', 'FlatPage']) {
    test(`a page that loads for longer than it stays hidden comes back at its place, ${type}`, async ({ page }) => {
      const { api, isBack } = await leaveLong(page, type)
      api.delay(/pages\/content\/101/, 6000)
      await open(page, 'Shopping list')
      const entries = page.locator('.journal-page-entries')
      await expect(entries).toHaveCSS('visibility', 'hidden')
      await expect(entries).toHaveCSS('visibility', 'visible', { timeout: 5500 })
      await expect(page.getByText(/^Line 90 /)).toHaveCount(0)
      // Nothing to scroll yet, so this is no place of their own.
      await drag(page, 500, 300)
      await page.getByText(/^Line 90 /).waitFor()
      await expect.poll(isBack).toBe(true)
      await page.waitForTimeout(400)
      expect(await isBack()).toBe(true)
    })
  }

  test('a table left at its first row comes back there', async ({ page }) => {
    const { isBack } = await leaveLong(page, 'Table')
    await open(page, 'Shopping list')
    await page.getByText(/^Line 90 /).waitFor()
    await expect.poll(isBack).toBe(true)
    await page.locator('main.journal-page').evaluate((main) => (main.scrollTop = 0))
    await page.waitForTimeout(300)
    await open(page, 'Bills')
    await open(page, 'Shopping list')
    await page.getByText(/^Line 90 /).waitFor()
    await page.waitForTimeout(400)
    expect(await top(page)).toBe(0)
  })

  test('a table of many rows comes back on the page of rows it was left on, also when another device saves it', async ({ page }) => {
    const api = await serveNotebook(page, { open: 101 })
    const made = api.pages.find(({ id }) => id === 101)
    const rows = (count) => JSON.stringify({ columns: [{ name: 'item', label: 'item' }], items: Array.from({ length: count }, (_, i) => ({ item: `Row ${i + 1} of many` })), totals: {}, widths: {} })
    Object.assign(made, { type: 'Table', content: rows(300) })
    await page.goto('/')
    // The first time it opens at its last rows.
    await page.getByText('Row 300 of many').waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: 'First page' }).tap()
    const line = page.getByText('Row 100 of many')
    await line.evaluate((element) => {
      const main = element.closest('main')
      main.scrollTop += element.getBoundingClientRect().top - main.getBoundingClientRect().top - 200
    })
    await page.waitForTimeout(300)
    const y = () => line.evaluate((element) => element.getBoundingClientRect().top)
    const left = await y()
    await open(page, 'Bills')
    await open(page, 'Shopping list')
    await line.waitFor({ timeout: 5000 })
    await expect.poll(async () => Math.abs((await y()) - left)).toBeLessThan(3)

    Object.assign(made, { content: rows(301), revision: 'two' })
    const loadedAgain = page.waitForResponse(/pages\/content\/101/)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await loadedAgain
    await page.waitForTimeout(600)
    await expect.poll(async () => Math.abs((await y()) - left)).toBeLessThan(3)

    // The page of rows it was left on can be gone by then.
    await page.getByRole('button', { name: 'Last page' }).tap()
    await page.waitForTimeout(300)
    await open(page, 'Bills')
    made.content = rows(120)
    await open(page, 'Shopping list')
    await expect(page.getByText('Row 120 of many')).toBeVisible()
  })

  test('a name typed while its page loads stays in view', async ({ page }) => {
    const { api } = await leaveLong(page, 'Table')
    api.delay(/pages\/content\/101/, 1500)
    await open(page, 'Shopping list')
    await page.locator('h1.journal-page-title').tap()
    await page.keyboard.type('My ')
    await page.getByText(/^Line 90 /).waitFor()
    await page.waitForTimeout(400)
    await page.keyboard.type('own ')
    await expect(page.locator('h1.journal-page-title')).toBeInViewport()
    expect(await top(page)).toBe(0)
  })

  test('a page made shorter on another device opens at its end', async ({ page }) => {
    const { made } = await leaveLong(page, 'FlatPage')
    made.content = LONG.slice(0, 30).map((line) => `<div>${line}</div>`).join('')
    await open(page, 'Shopping list')
    await page.getByText(/^Line 30 /).waitFor()
    await expect.poll(() => page.locator('main.journal-page').evaluate((main) => main.scrollHeight - main.clientHeight - main.scrollTop)).toBeLessThan(2)
    expect(await top(page)).toBeGreaterThan(100)
    await expect(page.locator('.journal-page-entries')).toHaveCSS('visibility', 'visible')
  })

  test('a page that fails to load shows, and comes back at its place the next time', async ({ page }) => {
    const { api, isBack } = await leaveLong(page, 'Table')
    api.fail(/pages\/content\/101/)
    await open(page, 'Shopping list')
    await expect(page.locator('.journal-page-entries')).toHaveCSS('visibility', 'visible', { timeout: 2000 })
    api.work()
    await open(page, 'Bills')
    await open(page, 'Shopping list')
    await page.getByText(/^Line 90 /).waitFor()
    await expect.poll(isBack).toBe(true)
  })

  test('a picture that comes late moves neither the line at the top nor a person who scrolls on', async ({ page }) => {
    const { api, made } = await leaveLong(page, 'FlatPage')
    // Put there on another device, so this one has yet to fetch it.
    const picture = (name) => `<div><img src="http://phone-test.invalid/${name}.svg"></div>`
    let send
    await page.route('**/*.svg', async (route) => {
      await new Promise((resolve) => (send = resolve))
      await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"/>' })
    })
    const line = page.getByText(/^Line 40 /)
    const y = () => line.evaluate((element) => element.getBoundingClientRect().top)
    // The browser would hold the line itself here, which it can't in every page type.
    await page.addStyleTag({ content: '* { overflow-anchor: none !important }' })
    made.content = long.FlatPage(picture('one'))
    await open(page, 'Shopping list')
    await line.waitFor()
    await page.waitForTimeout(300)
    const before = await y()
    send()
    await expect.poll(() => page.locator('main img').evaluate((image) => image.offsetHeight)).toBe(400)
    await page.waitForTimeout(200)
    expect(Math.abs((await y()) - before)).toBeLessThan(3)

    await open(page, 'Bills')
    made.content = long.FlatPage(picture('two'))
    await open(page, 'Shopping list')
    await line.waitFor()
    await page.waitForTimeout(300)
    await drag(page, 300, 500)
    await page.waitForTimeout(400)
    const own = await top(page)
    send()
    await expect.poll(() => page.locator('main img').evaluate((image) => image.offsetHeight)).toBe(400)
    await page.waitForTimeout(200)
    expect(await top(page)).toBe(own)

    // A page left while it loaded answers after this one is back.
    await open(page, 'Long notes')
    await page.getByText('Line 90', { exact: true }).waitFor()
    await page.locator('main.journal-page').evaluate((main) => (main.scrollTop = 900))
    await page.waitForTimeout(300)
    await open(page, 'Bills')
    api.delay(/pages\/content\/102/, 2000)
    await open(page, 'Long notes')
    made.content = long.FlatPage(picture('three'))
    const late = page.waitForResponse(/pages\/content\/102/)
    await open(page, 'Shopping list')
    await line.waitFor()
    await late
    await page.waitForTimeout(300)
    const back = await y()
    send()
    await expect.poll(() => page.locator('main img').evaluate((image) => image.offsetHeight)).toBe(400)
    await page.waitForTimeout(200)
    expect(Math.abs((await y()) - back)).toBeLessThan(3)
  })

  test('a page left again before it has loaded keeps its place', async ({ page }) => {
    const api = await start(page, { open: 102 })
    await expect(page.getByText('Line 9', { exact: true })).toBeVisible()
    const top = () => page.locator('main.journal-page').evaluate((main) => main.scrollTop)
    await page.locator('main.journal-page').evaluate((main) => (main.scrollTop = 900))
    const open = async (name) => {
      await openList(page)
      await row(page, name).tap()
      await expect(openName(page)).toHaveText(name)
    }
    await open('Bills')
    api.delay(/pages\/content\/102/, 1500)
    await open('Long notes')
    await open('Bills')
    await open('Long notes')
    await expect.poll(top, { timeout: 5000 }).toBe(900)
  })
})

for (const [place, open, own, id, other] of [
  ['a section', 101, 'Shopping list', 101, '.page-sidebar-item >> text=Bills'],
  ['a page group', 211, 'Spring', 212, 'text="Autumn"'],
]) {
  test(`a title typed just before another page of ${place} is opened stays with its own page`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 })
    const api = await serveNotebook(page, { open })
    await page.goto('/')
    const title = page.locator('h1.journal-page-title', { hasText: own })
    await title.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' x')
    await page.locator(other).first().click()
    await expect.poll(() => api.pages.find((made) => made.id === id).name).toBe(`${own} x`)
    expect(api.requests.filter(({ path }) => path.startsWith('/pages/name/')).map(({ path }) => path)).toEqual([`/pages/name/${id}`])
  })
}

test('what was typed on a Rich Text page just before another page is opened is saved', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  const api = await serveNotebook(page, { open: 101 })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  Object.assign(api.pages.find(({ id }) => id === 101), { type: 'RichText', content: JSON.stringify({ blocks: [{ type: 'paragraph', data: { text: 'Milk' } }] }) })
  const open = (name) => page.locator('.page-sidebar-item', { hasText: name }).click()
  const saves = () => api.requests.filter(({ method, path }) => method === 'PUT' && path === '/pages/101').map(({ body }) => JSON.parse(body.pageContent).blocks.map(({ data }) => data.text))
  await page.goto('/')
  await page.locator('.ce-paragraph').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' and bread')
  await open('Bills')
  await expect.poll(saves).toEqual([['Milk and bread']])
  // Nothing typed, nothing saved.
  await open('Shopping list')
  await page.locator('.ce-paragraph').waitFor()
  await page.waitForTimeout(1000)
  await open('Bills')
  await page.waitForTimeout(1200)
  expect(saves()).toHaveLength(1)
  expect(errors).toEqual([])
})

test('a wide window keeps the sidebars, and a narrow one swaps them for the bar', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await serveNotebook(page, { open: 101 })
  await page.goto('/')
  await expect(page.locator('.journal-left-sidebar')).toBeVisible()
  await expect(page.locator('.journal-right-sidebar')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 800 })
  await expect(bar(page)).toBeVisible()
  await expect(page.locator('.journal-left-sidebar')).toHaveCount(0)
  // The wide layout opens a page with the caret in it.
  await done(page).click()
  await expect(openName(page)).toHaveText('Shopping list')
  await page.setViewportSize({ width: 1200, height: 800 })
  await expect(page.locator('.journal-left-sidebar')).toBeVisible()
  await expect(page.locator('html')).not.toHaveClass(/phone-frame/)
})
