import { expect, test } from '@playwright/test'

// Opens the app's own /page/42 rather than a harness: whether a swipe reaches
// the next board depends on every element around the cards. The API is a stub,
// and nothing outside the dev server is ever asked.
const PAGE_ID = 42

const card = (title) => ({
    id: title.toLowerCase().replaceAll(' ', '-'),
    title,
    description: '',
    createdAt: '2026-01-01T10:00:00.000Z',
})
const board = (title, cards) => ({ id: title, title, cards: cards.map(card) })

const shortBoards = () => [
    board('To Do', ['Paint fence', 'Call plumber', 'Sort photos']),
    board('Doing', ['Read manual']),
    board('Done', []),
]
const longBoards = () => [
    board('To Do', Array.from({ length: 20 }, (_, index) => `Card ${index + 1}`)),
    board('Doing', []),
]

async function openKanban(page, boards = shortBoards()) {
    const saves = []
    const { origin } = new URL(test.info().project.use.baseURL)
    await page.route(
        (url) => url.origin !== origin,
        async (route) => {
            const request = route.request()
            const { pathname } = new URL(request.url())
            if (request.method() === 'PUT' && pathname === `/pages/${PAGE_ID}`) {
                saves.push(JSON.parse(JSON.parse(request.postData()).pageContent).boards)
            }
            const answers = {
                [`/pages/info/${PAGE_ID}`]: { id: PAGE_ID, name: 'House', type: 'Kanban', locked: false, hide_title: true, view_only: false, parent_view_only: null, created_at: '2026-01-01 10:00:00' },
                [`/pages/content/${PAGE_ID}`]: { content: JSON.stringify({ boards }), revision: 'one' },
                [`/pages/revision/${PAGE_ID}`]: { revision: 'one' },
            }
            // The app sends credentials, so the answer must name the origin.
            const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' }
            await route.fulfill({ json: answers[pathname] ?? {}, headers })
        },
    )
    await page.addInitScript(() => localStorage.setItem('token', 'test'))
    await page.goto(`/page/${PAGE_ID}`)
    await expect(page.locator('.kanban-board')).toHaveCount(boards.length)
    return saves
}

/** What is on screen, as { board title: [card titles] }, in order. */
const onScreen = (page) =>
    page.locator('.kanban-board').evaluateAll((boards) =>
        boards.map((element) => [
            element.querySelector('h2').textContent,
            [...element.querySelectorAll('.kanban-card h3')].map((title) => title.textContent.trim()),
        ]),
    )

const lastSaved = (saves) => saves.at(-1)?.map(({ title, cards }) => [title, cards.map((item) => item.title)])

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

const cardHandle = (page, title) =>
    page.locator('.kanban-card', { hasText: title }).getByRole('button', { name: 'Drag card' })
const boardHandle = (page, title) =>
    page.locator('.kanban-board', { hasText: title }).getByRole('button', { name: 'Drag board' })

for (const width of [360, 412]) {
    test.describe(`touch board at ${width}px`, () => {
        test.use({ viewport: { width, height: 820 }, isMobile: true, hasTouch: true })

        test('drags a card by its handle within its board', async ({ page }) => {
            const saves = await openKanban(page)
            const from = await centre(cardHandle(page, 'Paint fence'))
            const below = await centre(page.locator('.kanban-card', { hasText: 'Sort photos' }))
            await finger(page, from, { x: from.x, y: below.y + 10 }, { restMs: 500 })
            const moved = [['To Do', ['Call plumber', 'Sort photos', 'Paint fence']], ['Doing', ['Read manual']], ['Done', []]]
            await expect.poll(() => onScreen(page)).toEqual(moved)
            await expect.poll(() => lastSaved(saves)).toEqual(moved)
        })

        test('drags a card by its handle to the next board', async ({ page }) => {
            const saves = await openKanban(page)
            const from = await centre(cardHandle(page, 'Paint fence'))
            const next = await page.locator('.kanban-cards').nth(1).boundingBox()
            // The finger stops where the next board starts to show.
            await finger(page, from, { x: next.x + 10, y: from.y }, { restMs: 500 })
            await expect.poll(async () => (await onScreen(page))[1][1]).toContain('Paint fence')
            await expect.poll(() => lastSaved(saves)?.[0][1]).toEqual(['Call plumber', 'Sort photos'])
        })

        test('drags a board by its handle', async ({ page }) => {
            const saves = await openKanban(page)
            const from = await centre(boardHandle(page, 'To Do'))
            const next = await page.locator('.kanban-board').nth(1).boundingBox()
            await finger(page, from, { x: next.x + 10, y: from.y }, { restMs: 500 })
            await expect.poll(async () => (await onScreen(page)).map(([title]) => title)).toEqual(['Doing', 'To Do', 'Done'])
            await expect.poll(() => lastSaved(saves)?.map(([title]) => title)).toEqual(['Doing', 'To Do', 'Done'])
        })

        test('a sideways swipe over the cards goes to the next board', async ({ page }) => {
            const saves = await openKanban(page)
            const from = await centre(page.locator('.kanban-card h3', { hasText: 'Call plumber' }))
            await finger(page, { x: 300, y: from.y }, { x: 60, y: from.y }, { restMs: 100 })
            await expect(page.locator('.kanban-board h2', { hasText: 'Doing' })).toBeInViewport({ ratio: 1 })
            await expect.poll(() => page.locator('.kanban-container').evaluate((element) => element.scrollLeft)).toBeGreaterThan(150)
            expect(await onScreen(page)).toEqual([['To Do', ['Paint fence', 'Call plumber', 'Sort photos']], ['Doing', ['Read manual']], ['Done', []]])
            expect(saves).toEqual([])
        })

        test('an upward swipe over the cards scrolls the board and moves no card', async ({ page }) => {
            const saves = await openKanban(page, longBoards())
            await finger(page, { x: 200, y: 600 }, { x: 200, y: 300 }, { restMs: 100 })
            await expect.poll(() => page.locator('.kanban-cards').first().evaluate((element) => element.scrollTop)).toBeGreaterThan(150)
            expect((await onScreen(page))[0][1][0]).toBe('Card 1')
            expect(saves).toEqual([])
        })

        test('moves a card and a board with the keyboard from their handles', async ({ page }) => {
            const saves = await openKanban(page)
            await cardHandle(page, 'Paint fence').press('Enter')
            await page.keyboard.press('ArrowDown')
            await page.keyboard.press('Enter')
            await expect.poll(async () => (await onScreen(page))[0][1]).toEqual(['Call plumber', 'Paint fence', 'Sort photos'])
            await boardHandle(page, 'To Do').press('Enter')
            await page.keyboard.press('ArrowRight')
            await page.keyboard.press('Enter')
            await expect.poll(() => lastSaved(saves)).toEqual([['Doing', ['Read manual']], ['To Do', ['Call plumber', 'Paint fence', 'Sort photos']], ['Done', []]])
        })
    })
}

test('with a mouse a card is dragged from anywhere on it and has no handle', async ({ page }) => {
    const saves = await openKanban(page)
    await expect(page.getByRole('button', { name: 'Drag card' })).toHaveCount(0)
    const from = await centre(page.locator('.kanban-card h3', { hasText: 'Paint fence' }))
    const to = await centre(page.locator('.kanban-card h3', { hasText: 'Read manual' }))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 20 })
    await page.waitForTimeout(500)
    await page.mouse.up()
    await expect.poll(async () => (await onScreen(page))[1][1]).toContain('Paint fence')
    await expect.poll(() => lastSaved(saves)?.[0][1]).toEqual(['Call plumber', 'Sort photos'])
})

test('on a computer the keyboard moves a card within its board, to another board, and a board', async ({ page }) => {
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const saves = await openKanban(page)
    await page.locator('.kanban-card', { hasText: 'Paint fence' }).press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await onScreen(page))[0][1]).toEqual(['Call plumber', 'Paint fence', 'Sort photos'])
    // "Done" is empty: its text is not an item, so the card can still go there.
    await page.locator('.kanban-card', { hasText: 'Read manual' }).press('Enter')
    await page.locator('.kanban-cards').nth(2).focus()
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await onScreen(page))[2][1]).toEqual(['Read manual'])
    await page.locator('.kanban-board', { hasText: 'To Do' }).press('Enter')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect.poll(() => lastSaved(saves)).toEqual([['Doing', []], ['To Do', ['Call plumber', 'Paint fence', 'Sort photos']], ['Done', ['Read manual']]])
    expect(errors).toEqual([])
})

test('a title opened during a keyboard drag can be typed in, and the arrows stay in it', async ({ page }) => {
    const saves = await openKanban(page)
    const card = page.locator('.kanban-card', { hasText: 'Paint fence' })
    await card.press('Enter')
    await card.getByTitle('Edit Title').press('Enter')
    await page.keyboard.press('End')
    await page.keyboard.type('s', { delay: 50 })
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.type('!', { delay: 50 })
    await page.keyboard.press('Enter')
    await expect.poll(() => lastSaved(saves)?.[0]).toEqual(['To Do', ['Paint fence!s', 'Call plumber', 'Sort photos']])
})

test('Enter in an emptied title asks before the card is deleted', async ({ page }) => {
    await openKanban(page)
    await page.locator('.kanban-card', { hasText: 'Paint fence' }).getByTitle('Edit Title').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await expect(page.locator('.app-dialog-message')).toHaveText('Are you sure you want to delete this card?')
    await page.waitForTimeout(300)
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.locator('.app-dialog')).toHaveCount(0)
    expect((await onScreen(page))[0][1]).toEqual(['Paint fence', 'Call plumber', 'Sort photos'])
})

test('a board dropped in the empty space right of the last one becomes the last', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 820 })
    const saves = await openKanban(page)
    const from = await centre(page.locator('.kanban-board h2', { hasText: 'To Do' }))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 1050, from.y, { steps: 25 })
    await page.waitForTimeout(500)
    await page.mouse.up()
    await expect.poll(async () => (await onScreen(page)).map(([title]) => title)).toEqual(['Doing', 'Done', 'To Do'])
    await expect.poll(() => lastSaved(saves)?.map(([title]) => title)).toEqual(['Doing', 'Done', 'To Do'])
})

test('Add Board stands after the last board and adds the first one', async ({ page }) => {
    const saves = await openKanban(page, [])
    await page.getByRole('button', { name: 'Add Board +' }).click()
    await page.keyboard.type('Later')
    await page.keyboard.press('Enter')
    await expect.poll(() => lastSaved(saves)).toEqual([['Later', []]])
    const board = await page.locator('.kanban-board').boundingBox()
    const add = await page.getByRole('button', { name: 'Add Board +' }).boundingBox()
    expect(add.x - (board.x + board.width)).toBe(16)
})
