import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

function partyState(page: Page) {
  return page.evaluate(() => (window as unknown as { partyState(): unknown[] }).partyState())
}

function textEdge(locator: Locator, edge: 'left' | 'right') {
  return locator.evaluate((element, edge) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return range.getBoundingClientRect()[edge]
  }, edge)
}

test('many2one completion selects a record', async ({ page }) => {
  await page.goto('/tests/browser/relational.html')
  const input = page.locator('input[name="party"]')
  await page.getByRole('button', { name: 'Clear the field' }).click()
  await input.fill('Al')
  const completion = page.locator('.dropdown-completion')
  await expect(completion.getByText('Alpha')).toBeVisible()
  await input.press('ArrowDown')
  await expect(completion.getByText('Alpha')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(input).toHaveValue('Alpha')
  expect(await partyState(page)).toEqual([7, 'Alpha'])
})

test('many2one lookup applies the typed filter and selects a row', async ({ page }) => {
  await page.goto('/tests/browser/relational.html')
  const input = page.locator('input[name="party"]')
  await page.getByRole('button', { name: 'Clear the field' }).click()
  await input.fill('Beta')
  await page.getByRole('button', { name: 'Search a record' }).click()
  const dialog = page.getByRole('dialog', { name: 'Search Party' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('row', { name: 'Beta' })).toBeVisible()
  const searches = await page.evaluate(() => (window as unknown as {
    rpcRequests: { method: string; params?: unknown[] }[]
  }).rpcRequests.filter(request => request.method.endsWith('.search')))
  expect(String(searches[0]?.params?.[0])).toContain('rec_name')
  await expect(dialog.getByRole('row', { name: 'Alpha' })).toHaveCount(0)
  await dialog.getByRole('row', { name: 'Beta' }).click()
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(input).toHaveValue('Beta')
  expect(await partyState(page)).toEqual([2, 'Beta'])
})

test('search dialog keeps its controls in view while long results scroll', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 360 })
  await page.goto('/tests/browser/relational.html?long-search')
  await page.getByRole('button', { name: 'Clear the field' }).click()
  await page.getByRole('button', { name: 'Search a record' }).click()
  const dialog = page.getByRole('dialog', { name: 'Search Party' })
  const results = dialog.locator('.sao-window-search__results')
  const lastRow = dialog.getByRole('row', { name: 'Party 35' })
  const ok = dialog.getByRole('button', { name: 'OK' })
  const controls = [
    dialog.getByRole('heading', { name: 'Search Party' }),
    dialog.getByRole('searchbox'),
    dialog.getByRole('button', { name: 'Find' }),
    dialog.getByRole('button', { name: 'Cancel' }),
    ok,
  ]
  await expect(ok).toBeEnabled()
  for (const control of controls) await expect(control).toBeInViewport({ ratio: 1 })
  await expect(lastRow).not.toBeInViewport()
  const before = await Promise.all(controls.map(control => control.boundingBox()))

  const scrollTop = await results.evaluate(element => {
    element.scrollTop = element.scrollHeight
    return element.scrollTop
  })
  expect(scrollTop).toBeGreaterThan(0)
  await expect(lastRow).toBeInViewport({ ratio: 0.95 })
  expect(await Promise.all(controls.map(control => control.boundingBox()))).toEqual(before)
  expect(await dialog.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)

  await lastRow.click()
  await ok.click()
  await expect(dialog).toBeHidden()
  expect(await partyState(page)).toEqual([35, 'Party 35'])
})

test('search dialog keeps actions in view for empty results and errors', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 360 })
  await page.goto('/tests/browser/relational.html?long-search')
  await page.getByRole('button', { name: 'Clear the field' }).click()
  await page.getByRole('button', { name: 'Search a record' }).click()
  const dialog = page.getByRole('dialog', { name: 'Search Party' })
  const entry = dialog.getByRole('searchbox')
  const find = dialog.getByRole('button', { name: 'Find' })
  const ok = dialog.getByRole('button', { name: 'OK' })
  const cancel = dialog.getByRole('button', { name: 'Cancel' })

  await entry.fill('Missing')
  await find.click()
  await expect(dialog.getByText('No records found')).toBeInViewport({ ratio: 1 })
  await expect(ok).toBeInViewport({ ratio: 1 })
  await expect(cancel).toBeInViewport({ ratio: 1 })

  await entry.fill('Failed')
  await find.click()
  await expect(dialog.getByRole('alert')).toBeInViewport({ ratio: 1 })
  await expect(ok).toBeInViewport({ ratio: 1 })
  await expect(cancel).toBeInViewport({ ratio: 1 })
  await cancel.click()
  await expect(dialog).toBeHidden()
})

test('completion create action opens a defaulted new record', async ({ page }) => {
  await page.goto('/tests/browser/relational.html')
  const input = page.locator('input[name="party"]')
  await page.getByRole('button', { name: 'Clear the field' }).click()
  await input.fill('Created completion')
  const completion = page.locator('.dropdown-completion')
  await completion.getByText('Create "Created completion"...').click()
  const dialog = page.getByRole('dialog', { name: 'Party' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('input[name="name"]')).toHaveValue('Created completion')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(input).toHaveValue('Created completion')
  expect(await partyState(page)).toEqual([100, 'Created completion'])
})


test('search dialog New creates a record and fills the field', async ({ page }) => {
  await page.goto('/tests/browser/relational.html')
  const input = page.locator('input[name="party"]')
  await page.getByRole('button', { name: 'Clear the field' }).click()
  await input.fill('Missing')
  await page.getByRole('button', { name: 'Search a record' }).click()
  const search = page.getByRole('dialog', { name: 'Search Party' })
  await expect(search).toBeVisible()
  await search.getByRole('button', { name: 'New' }).click()
  const dialog = page.getByRole('dialog', { name: 'Party' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('input[name="name"]')).toHaveValue('')
  await dialog.locator('input[name="name"]').fill('Nested create')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(input).toHaveValue('Nested create')
  expect(await partyState(page)).toEqual([100, 'Nested create'])
})

test('many2many search New ignores a null sort direction and keeps the creation form open', async ({ page }) => {
  await page.goto('/tests/browser/relational.html')
  const categories = page.locator('.form-many2many')
  await categories.getByRole('button', { name: 'Add' }).click()
  const search = page.getByRole('dialog', { name: 'Search Categories to add' })
  await expect(search).toBeVisible()
  await search.getByRole('button', { name: 'New' }).click()
  const dialog = page.locator('dialog.sao-window-form')
  await page.waitForFunction(() => (window as unknown as { formViewPending: number }).formViewPending === 1)
  await expect(dialog).toBeHidden()
  await page.evaluate(() => (window as unknown as { releaseFormView: () => void }).releaseFormView())
  await expect(dialog).toBeVisible()
  await page.waitForTimeout(300)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('input[name="name"]')).toBeFocused()
  await page.keyboard.type('New Category')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect(categories.getByRole('row', { name: 'New Category' })).toBeVisible()
})

test('one2many New adds an editable row when the sort direction is null', async ({ page }) => {
  await page.goto('/tests/browser/relational.html')
  const lines = page.locator('.form-one2many')
  await lines.getByRole('button', { name: 'New' }).click()
  const editor = lines.locator('tbody tr.editing .widget-editable input')
  await expect(editor).toBeFocused()
  await editor.fill('Nested line')
  await expect(editor).toHaveValue('Nested line')
})

test('tree and one2many headers align with cell text', async ({ page }) => {
  await page.goto('/tests/browser/relational.html?align-tables')
  const standalone = page.getByRole('region', { name: 'Standalone tree' })
  const one2many = page.locator('.form-one2many')
  for (const view of [standalone, one2many]) {
    const table = view.getByRole('table')
    const quantity = table.getByRole('columnheader', { name: /^Quantity/ })
    await expect(table.getByRole('cell', { name: '4.1.1 - Goods' })).toBeVisible()
    await expect(table.getByRole('columnheader', { name: 'Code' })).not.toHaveAttribute('aria-sort')
    for (const sorted of [false, true]) {
      if (sorted) await quantity.click()
      await expect(quantity).toHaveAttribute('aria-sort', sorted ? 'ascending' : 'none')
      for (const [label, value, edge] of [
        ['Konto', '4.1.1 - Goods', 'left'],
        ['Quantity', '42', 'right'],
        ['Code', 'ABC', 'left'],
      ] as const) {
        const headerText = table.getByRole('columnheader').getByText(label, { exact: true })
        const cellText = table.getByRole('cell').getByText(value, { exact: true })
        expect(await textEdge(headerText, edge)).toBe(await textEdge(cellText, edge))
      }
    }
  }
})

test('F3 creates a party with the typed rec_name and fills the field', async ({ page }) => {
  await page.goto('/tests/browser/relational.html')
  const input = page.locator('input[name="party"]')
  await page.getByRole('button', { name: 'Clear the field' }).click()
  await input.fill('New Party')
  await input.press('F3')
  const dialog = page.getByRole('dialog', { name: 'Party' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('input[name="name"]')).toHaveValue('New Party')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(input).toHaveValue('New Party')
  expect(await partyState(page)).toEqual([100, 'New Party'])
})

test('primary action opens and saves the targeted record', async ({ page }) => {
  await page.goto('/tests/browser/relational.html')
  await page.getByRole('button', { name: 'Open the record' }).click()
  const dialog = page.getByRole('dialog', { name: 'Party' })
  await expect(dialog).toBeVisible()
  await dialog.locator('input[name="name"]').fill('Alpha Changed')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('input[name="party"]')).toHaveValue('Alpha Changed')
  expect(await partyState(page)).toEqual([7, 'Alpha Changed'])
})
