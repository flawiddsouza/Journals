import { expect, test } from '@playwright/test'

// The stat cards of a table, opened from the app's own /page/42, with a real
// finger and a real mouse. The API is a stub.
const PAGE_ID = 42
const TITLES = ['Rows', 'Spent', 'Dearest', 'Cheapest', 'Average', 'Median']

const button = (page, name) => page.getByRole('button', { name, exact: true })
const card = (page, title) => page.locator('.widget', { hasText: title })
const onScreen = (page) => page.locator('.widget-title').allTextContents()

async function openStats(page, { touch = false, edit = true } = {}) {
    const saves = []
    const content = {
        columns: [{ name: 'item', label: 'Item' }],
        items: [{ item: 'Lamp' }, { item: 'Desk' }],
        totals: {},
        widths: {},
        stats: {
            widgets: TITLES.map((title, index) => ({ id: `w${index}`, title, type: 'stat', colSpan: 2, align: 'left', expression: 'return items.length' })),
        },
    }
    const { origin } = new URL(test.info().project.use.baseURL)
    await page.route(
        (url) => url.origin !== origin,
        async (route) => {
            const request = route.request()
            const { pathname } = new URL(request.url())
            if (request.method() === 'PUT' && pathname === `/pages/${PAGE_ID}`) {
                saves.push(JSON.parse(request.postDataJSON().pageContent).stats.widgets)
            }
            const answers = {
                [`/pages/info/${PAGE_ID}`]: { id: PAGE_ID, name: 'Costs', type: 'Table', locked: false, hide_title: true, view_only: false, parent_view_only: null, created_at: '2026-01-01 10:00:00' },
                [`/pages/content/${PAGE_ID}`]: { content: JSON.stringify(content), revision: 'one' },
                [`/pages/revision/${PAGE_ID}`]: { revision: 'one' },
            }
            const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' }
            await route.fulfill({ json: answers[pathname] ?? {}, headers })
        },
    )
    await page.addInitScript(() => localStorage.setItem('token', 'test'))
    await page.goto(`/page/${PAGE_ID}`)
    await expect(page.locator('.editable-table')).toBeVisible()
    for (const name of edit ? ['Stats', 'Edit Stats'] : ['Stats']) {
        if (touch) {
            await button(page, 'Page actions').tap()
            await button(page, name).tap()
        } else {
            await page.getByRole('link', { name, exact: true }).click()
        }
    }
    await expect(page.locator('.widget')).toHaveCount(TITLES.length)
    return saves
}

const lastSaved = (saves) => saves.at(-1)?.map(({ title }) => title)

const centre = async (locator) => {
    const box = await locator.boundingBox()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** A finger on the glass. Playwright itself can only tap. */
async function finger(page, from, to, { steps = 20, restMs = 0 } = {}) {
    const session = await page.context().newCDPSession(page)
    const touch = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints })
    await touch('touchStart', [from])
    for (let step = 1; step <= steps; step++) {
        await touch('touchMove', [
            { x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps },
        ])
        await page.waitForTimeout(16)
    }
    await page.waitForTimeout(restMs)
    await touch('touchEnd', [])
}

/** How far anything around the cards has scrolled. */
const scrolled = (page) =>
    page.locator('.widget-grid').evaluate((element) => {
        let top = 0
        for (let each = element; each; each = each.parentElement) top += each.scrollTop
        return top
    })

for (const width of [360, 412]) {
    test.describe(`stat cards on a touch screen at ${width}px`, () => {
        test.use({ viewport: { width, height: 560 }, isMobile: true, hasTouch: true })

        test('an upward swipe over a card scrolls and moves no card', async ({ page }) => {
            const saves = await openStats(page, { touch: true })
            const from = await centre(card(page, 'Dearest').locator('.widget-body'))
            await finger(page, from, { x: from.x, y: from.y - 240 }, { restMs: 300 })
            await expect.poll(() => scrolled(page)).toBeGreaterThan(100)
            expect(await onScreen(page)).toEqual(TITLES)
            expect(saves).toEqual([])
        })

        test('a card is dragged by its handle', async ({ page }) => {
            const saves = await openStats(page, { touch: true })
            const from = await centre(card(page, 'Rows').locator('.drag-handle'))
            const next = await card(page, 'Spent').boundingBox()
            await finger(page, from, { x: from.x, y: next.y + next.height / 2 }, { restMs: 500 })
            const moved = ['Spent', 'Rows', 'Dearest', 'Cheapest', 'Average', 'Median']
            await expect.poll(() => onScreen(page)).toEqual(moved)
            await expect.poll(() => lastSaved(saves)).toEqual(moved)
        })

        test('the keyboard moves a card from its handle', async ({ page }) => {
            const saves = await openStats(page, { touch: true })
            await card(page, 'Rows').getByRole('button', { name: 'Drag to reorder' }).press('Enter')
            await page.keyboard.press('ArrowDown')
            await page.keyboard.press('Enter')
            await expect.poll(() => lastSaved(saves)?.slice(0, 2)).toEqual(['Spent', 'Rows'])
        })

        test('the buttons on a card still answer a tap', async ({ page }) => {
            const saves = await openStats(page, { touch: true })
            await card(page, 'Spent').getByRole('button', { name: '1/2' }).tap()
            await expect.poll(() => saves.at(-1)?.[1].colSpan).toBe(3)
            await card(page, 'Spent').getByRole('button', { name: 'X', exact: true }).tap()
            await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).tap()
            await expect(page.locator('.widget')).toHaveCount(TITLES.length - 1)
        })

        test('nothing can be dragged while the cards are only shown', async ({ page }) => {
            const saves = await openStats(page, { touch: true, edit: false })
            await expect(page.locator('.drag-handle')).toHaveCount(0)
            const from = await centre(card(page, 'Dearest').locator('.widget-body'))
            await finger(page, from, { x: from.x, y: from.y - 150 }, { restMs: 300 })
            expect(await onScreen(page)).toEqual(TITLES)
            expect(saves).toEqual([])
        })
    })
}

test('with a mouse a stat card is dragged from anywhere on it', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const saves = await openStats(page)
    await expect(page.getByRole('button', { name: 'Drag to reorder' })).toHaveCount(0)
    const from = await centre(card(page, 'Rows').locator('.widget-body'))
    const to = await centre(card(page, 'Spent').locator('.widget-body'))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 20 })
    await page.waitForTimeout(500)
    await page.mouse.up()
    await expect.poll(() => lastSaved(saves)?.slice(0, 2)).toEqual(['Spent', 'Rows'])
})
