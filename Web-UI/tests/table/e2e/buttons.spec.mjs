import { expect, test } from '@playwright/test'

const fillStatus = "for (const row of rows) if (!String(row.value).trim()) row.value = 'todo'"

async function openTable(page, fixture = {}) {
    await page.addInitScript((value) => {
        window.tableFixture = value
    }, fixture)
    await page.goto('/tests/table/harness.html')
    const cells = page.locator('tbody [contenteditable]')
    await expect(cells.first()).toBeVisible()
    return cells
}

const lastSave = (page) => page.evaluate(() => window.tableSaves.at(-1)?.content)

test('a button fills only the rows its script picks, says so, and Ctrl+Z undoes it', async ({ page }) => {
    const cells = await openTable(page, {
        items: [{ value: 'A' }, { value: '' }, { value: 'C' }, { value: '' }],
        buttons: [
            { id: 'fill', label: 'Fill status', script: fillStatus },
            { id: 'empty', label: 'Not shown yet', script: '  ' },
        ],
    })
    await expect(page.getByRole('button', { name: 'Not shown yet' })).toHaveCount(0)
    const fill = page.getByRole('button', { name: 'Fill status', exact: true })
    await fill.click()
    await expect(cells).toHaveText(['A', 'todo', 'C', 'todo'])
    // One button shown, so the status does not repeat its name.
    await expect(page.getByRole('status')).toHaveText('Changed 2 rows')
    await expect.poll(async () => (await lastSave(page))?.items.map((row) => row.value)).toEqual(['A', 'todo', 'C', 'todo'])
    expect((await lastSave(page)).buttons.map((b) => b.id)).toEqual(['fill', 'empty'])

    await page.keyboard.press('Control+z')
    await expect(cells).toHaveText(['A', '', 'C', ''])
    await page.keyboard.press('Control+Shift+z')
    await expect(cells).toHaveText(['A', 'todo', 'C', 'todo'])

    await fill.click()
    await expect(page.getByRole('status')).toHaveText('No rows changed')
    // A confirmation goes on its own.
    await expect(page.getByRole('status')).toHaveText('', { timeout: 6000 })
})

test('with several buttons the status names the one pressed, and a failure stays', async ({ page }) => {
    const cells = await openTable(page, {
        items: [{ value: 'A' }],
        buttons: [
            { id: 'add', label: 'Add row', script: "await null; rows.push({ value: 'new' })" },
            { id: 'broken', label: 'Broken', script: "throw new Error('service down')" },
        ],
    })
    await page.getByRole('button', { name: 'Add row', exact: true }).click()
    await expect(cells).toHaveText(['A', 'new'])
    await expect(page.getByRole('status')).toHaveText('Add row: Added 1 row')
    await page.getByRole('button', { name: 'Broken', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('Broken: The script failed: service down')
    await page.waitForTimeout(4500)
    await expect(page.getByRole('status')).toHaveText('Broken: The script failed: service down')
    await expect(cells).toHaveText(['A', 'new'])
})

test('a slow script says it is running and keeps the buttons from a second press', async ({ page }) => {
    const cells = await openTable(page, {
        items: [{ value: 'A' }],
        buttons: [{ id: 'slow', label: 'Slow', script: "await new Promise((done) => setTimeout(done, 1500)); rows.push({ value: 'done' })" }],
    })
    const slow = page.getByRole('button', { name: 'Slow', exact: true })
    await slow.click()
    await expect(page.getByRole('status')).toHaveText('Running…')
    await expect(slow).toBeDisabled()
    // A real press on it while it runs, which must not start a second run.
    await slow.click({ force: true })
    await expect(cells).toHaveText(['A', 'done'])
    await expect(slow).toBeEnabled()
    await expect(page.getByRole('status')).toHaveText('Added 1 row')
    await page.waitForTimeout(2000)
    await expect(cells).toHaveText(['A', 'done'])
})

test('an edit made while the script runs is kept, and the script result is not applied', async ({ page }) => {
    const cells = await openTable(page, {
        items: [{ value: 'A' }],
        buttons: [{ id: 'slow', label: 'Slow', script: "await new Promise((done) => setTimeout(done, 1000)); rows[0].value = 'script'" }],
    })
    await page.getByRole('button', { name: 'Slow', exact: true }).click()
    await cells.first().click()
    await page.keyboard.press('End')
    await page.keyboard.type('x')
    await expect(page.getByRole('status')).toHaveText(/The table changed while the script ran/)
    await expect(cells).toHaveText(['Ax'])
})

test('buttons are added, labelled, scripted, reordered and deleted in Configure Table', async ({ page }) => {
    await openTable(page, { items: [{ value: '' }] })
    await page.evaluate(() => window.tableHarness.configure())
    await page.getByRole('button', { name: 'Add Button', exact: true }).click()
    const label = page.getByRole('textbox', { name: 'Button label' })
    await expect(label).toBeFocused()
    await page.keyboard.type('Second')
    await page.getByRole('button', { name: 'Add Button', exact: true }).click()
    await expect(label.nth(1)).toBeFocused()
    await page.keyboard.type('First')
    const buttonRows = page.locator('.config-button')
    await buttonRows.nth(1).getByRole('button', { name: 'Move Up', exact: true }).click()
    await expect(label.nth(0)).toHaveValue('First')
    await expect(buttonRows.nth(0).getByRole('button', { name: 'Move Up', exact: true })).toBeDisabled()
    await expect(buttonRows.nth(1).getByRole('button', { name: 'Move Down', exact: true })).toBeDisabled()

    const scriptOfFirst = page.locator('.config-button').first().locator('.cm-content')
    await scriptOfFirst.click()
    await page.keyboard.insertText(fillStatus)
    await expect.poll(async () => (await lastSave(page))?.buttons?.map((b) => [b.label, b.script])).toEqual([
        ['First', fillStatus],
        ['Second', ''],
    ])

    await page.locator('.config-button').nth(1).getByRole('button', { name: 'Delete', exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('Delete “Second”?')
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(label).toHaveCount(1)

    await page.evaluate(() => window.tableHarness.exitConfiguration())
    // Only the button with a script shows under the table.
    await page.getByRole('button', { name: 'First', exact: true }).click()
    await expect(page.locator('tbody [contenteditable]')).toHaveText(['todo'])
})
