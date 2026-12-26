import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

type Request = { id: number; method: string; params: unknown[] }
const context = { language: 'en', date_format: '%d/%m/%Y' }

test.use({ timezoneId: 'UTC' })

async function openSearch(page: Page) {
  const requests: Request[] = []
  await page.route('**/search-fixture/rpc/', async route => {
    const request = route.request().postDataJSON() as Request
    requests.push(request)
    const { method, params: [domain, offset, limit] } = request
    let result: unknown
    if (method.endsWith('.search')) {
      result = offset === 2 ? [3] : JSON.stringify(domain).includes('"active"') ? [4] : [1, 2]
    } else if (method.endsWith('.search_count')) {
      result = limit === 1000 ? 101 : 3
    } else if (method.endsWith('.get')) {
      result = {
        'fixture.item': [
          [7, 'Shared', [['name', 'ilike', '%shared%']], false],
          [8, 'Not displayable', [['hidden_field', '=', 5]], true],
          [10, 'Call time', [['time', '=', {
            __class__: 'datetime', year: 1970, month: 1, day: 1, hour: 9, minute: 30, second: 0, microsecond: 0,
          }]], true],
        ],
      }
    } else if (method.endsWith('.set')) {
      result = 9
    } else {
      result = null
    }
    await route.fulfill({ json: { id: request.id, result } })
  })
  await page.goto('/tests/browser/search.html')
  await expect(page.getByTestId('screen-results')).toHaveText('1, 2')
  return requests
}

test('search text completion, paging, tab counters and inactive search drive the matching RPCs', async ({ page }) => {
  const requests = await openSearch(page)
  const search = page.getByRole('combobox', { name: 'Search', exact: true })
  await search.fill('Name: broken\\')
  await expect(page.locator('datalist option')).toHaveCount(0)
  await search.fill('Nam')
  await expect(page.locator('datalist option[value="Name:"]')).toHaveCount(1)
  await search.fill('name: bolt')
  await search.press('Enter')
  await expect(search).toHaveValue('Name: bolt')
  await expect(search).toBeFocused()
  await expect(page.getByRole('button', { name: 'All items 99+' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByTestId('screen-results')).toHaveText('3')
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled()
  await page.getByRole('button', { name: 'Previous' }).click()
  await expect(page.getByTestId('screen-results')).toHaveText('1, 2')
  await page.getByRole('button', { name: 'Open items 99+' }).click()
  await expect(page.getByRole('button', { name: 'Open items 99+' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Show inactive records' }).click()
  await expect(page.getByTestId('screen-results')).toHaveText('4')
  const searches = requests.filter(({ method }) => method.endsWith('.search'))
  const nameDomain = [['name', 'ilike', '%bolt%']]
  const tabDomain = [['state', '=', 'open']]
  expect(searches.map(({ params }) => params)).toEqual([
    [[], 0, 2, null, context],
    [nameDomain, 0, 2, null, context],
    [nameDomain, 2, 2, null, context],
    [nameDomain, 0, 2, null, context],
    [['AND', nameDomain, tabDomain], 0, 2, null, context],
    [['AND', [nameDomain, ['active', '=', false]], tabDomain], 0, 2, null, { ...context, active_test: false }],
  ])
})

test('typed filters compose localized range and choice clauses, and retain values until the text changes', async ({ page }) => {
  const requests = await openSearch(page)
  const search = page.getByRole('combobox', { name: 'Search', exact: true })
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Filters' })
  await dialog.getByLabel('Name').fill('two words')
  await dialog.getByLabel('Done').selectOption('False')
  const quantity = dialog.getByRole('group', { name: 'Quantity' })
  await quantity.getByRole('spinbutton', { name: 'From' }).fill('0')
  await quantity.getByRole('spinbutton', { name: 'From' }).press('Tab')
  await expect(quantity.getByRole('spinbutton', { name: 'To' })).toHaveValue('0')
  await quantity.getByRole('spinbutton', { name: 'To' }).fill('5')
  const date = dialog.getByRole('group', { name: 'Date' })
  await date.locator('input[type=date]').first().fill('2026-12-15')
  await expect(date.getByRole('textbox', { name: 'To', exact: true })).toHaveValue('15/12/2026')
  await date.locator('input[type=date]').last().fill('2026-12-16')
  await expect(date.getByRole('textbox', { name: 'To', exact: true })).toHaveValue('16/12/2026')
  await dialog.getByLabel('State').selectOption(['Closed', 'Open'])
  await dialog.getByRole('button', { name: 'Find' }).click()
  await expect(search).toHaveValue('Name: "two words" Done: False (Quantity: >=0 Quantity: <=5) (Date: >=15/12/2026 Date: <=16/12/2026) State: Closed;Open')
  await expect(search).toBeFocused()
  expect(requests.filter(({ method }) => method.endsWith('.search')).at(-1)?.params[0]).toEqual([
    ['name', 'ilike', '%two words%'], ['done', '=', false], [['quantity', '>=', 0], ['quantity', '<=', 5]],
    [['date', '>=', { __class__: 'date', year: 2026, month: 12, day: 15 }],
      ['date', '<=', { __class__: 'date', year: 2026, month: 12, day: 16 }]],
    ['state', 'in', ['closed', 'open']],
  ])
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await expect(dialog.getByLabel('Name')).toHaveValue('two words')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Clear Search' }).click()
  await expect(search).toBeFocused()
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await expect(dialog.getByLabel('Name')).toHaveValue('')
})

test('search shows removable chips only for valid, nonempty query text', async ({ page }) => {
  await openSearch(page)
  const search = page.getByRole('combobox', { name: 'Search', exact: true })
  const chips = page.getByRole('group', { name: 'Active filters' })

  await expect(page.getByRole('button', { name: 'Advanced', exact: true })).toHaveCount(0)
  await expect(chips).toHaveCount(0)
  await search.fill('Name: broken\\')
  await expect(chips).toHaveCount(0)
  await search.fill('Name: bolt')
  const chip = chips.getByRole('button', { name: 'Remove filter Name: bolt' })
  await expect(chip).toBeVisible()
  await chip.click()
  await expect(search).toHaveValue('')
  await expect(chips).toHaveCount(0)
})

for (const width of [375, 480]) {
  test(`mobile filters keep native date controls inside the dialog at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 })
    await openSearch(page)
    await page.getByRole('button', { name: 'Filters', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Filters' })
    await expect(dialog).toBeVisible()
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    const bounds = (await dialog.boundingBox())!
    for (const control of await dialog.locator('input, select').all()) {
      const box = (await control.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(bounds.x)
      expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width)
    }
    const timestamp = dialog.getByRole('group', { name: 'Timestamp', exact: true })
    const from = timestamp.getByRole('textbox', { name: 'From', exact: true })
    const to = timestamp.getByRole('textbox', { name: 'To', exact: true })
    const fromBox = (await from.boundingBox())!
    const toBox = (await to.boundingBox())!
    expect(toBox.y).toBe(fromBox.y)
    expect(toBox.x).toBeGreaterThanOrEqual(fromBox.x + fromBox.width)
    await dialog.getByRole('group', { name: 'Date', exact: true }).locator('input[type=date]').first().fill('2026-12-15')
    await dialog.getByRole('button', { name: 'Find', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('combobox', { name: 'Search', exact: true })).toHaveValue('Date: 15/12/2026')
  })
}

test('bookmarks load, respect accessibility flags, and can be saved, applied and removed', async ({ page }) => {
  const requests = await openSearch(page)
  const bookmarks = page.locator('details[data-sao-dropdown]').filter({ hasText: 'Saved views' })
  const toggle = bookmarks.getByText('Saved views', { exact: true })
  const shared = bookmarks.getByRole('button', { name: 'Shared', exact: true })
  const callTime = bookmarks.getByRole('button', { name: 'Call time', exact: true })
  const saved = bookmarks.getByRole('button', { name: 'My filter', exact: true })
  const search = page.getByRole('combobox', { name: 'Search', exact: true })
  const remove = bookmarks.getByRole('button', { name: 'Remove current view' })
  await toggle.click()
  await expect(bookmarks.getByText('My views', { exact: true })).toBeVisible()
  await expect(shared).toBeVisible()
  await expect(bookmarks.getByText('Not displayable', { exact: true })).toHaveCount(0)
  await callTime.click()
  await expect(search).toHaveValue('Time: "09:30:00"')
  await expect(search).not.toHaveAttribute('readonly')
  expect(requests.filter(({ method }) => method.endsWith('.search')).at(-1)?.params[0]).toEqual([
    ['time', '=', { __class__: 'time', hour: 9, minute: 30, second: 0, microsecond: 0 }],
  ])
  await toggle.click()
  await shared.click()
  await expect(search).toHaveValue('Name: shared')
  await toggle.click()
  await expect(remove).toHaveCount(0)
  await toggle.click()
  await search.fill('Name: test')
  await toggle.click()
  await bookmarks.getByRole('button', { name: 'Save current filter as view…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Bookmark Name:' })
  await dialog.getByRole('textbox').fill('My filter')
  await dialog.getByRole('button', { name: 'OK' }).click()
  await search.fill('')
  await toggle.click()
  await saved.click()
  await expect(search).toHaveValue('Name: test')
  await toggle.click()
  await remove.click()
  await toggle.click()
  await expect(saved).toHaveCount(0)
  await expect(shared).toBeVisible()
  await expect(callTime).toBeVisible()
  expect(requests.filter(({ method }) => method.includes('view_search')).map(({ method, params }) => [method, params])).toEqual([
    ['model.ir.ui.view_search.get', [context]],
    ['model.ir.ui.view_search.set', ['My filter', 'fixture.item', '[["name","ilike","%test%"]]', context]],
    ['model.ir.ui.view_search.unset', [9, context]],
  ])
})

test('phone filter tabs stay on one horizontally scrollable row', async ({ page }) => {
  await page.setViewportSize({ width: 200, height: 844 })
  await openSearch(page)
  const strip = page.getByRole('group', { name: 'Filters' })
  await expect(strip).toHaveCSS('flex-wrap', 'nowrap')
  await expect(strip).toHaveCSS('overflow-x', 'auto')
  const tops = await strip.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top))
  expect(new Set(tops).size).toBe(1)
  expect(await strip.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
})

test('filter tabs and search controls share one desktop row and wrap on narrow viewports', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openSearch(page)
  const strip = page.getByRole('group', { name: 'Filters' })
  const form = page.getByRole('search')
  const tabs = (await strip.boundingBox())!
  const controls = (await form.boundingBox())!
  expect(controls.x).toBeGreaterThanOrEqual(tabs.x + tabs.width)
  expect(controls.y).toBeLessThan(tabs.y + tabs.height)
  expect(tabs.y).toBeLessThan(controls.y + controls.height)
  expect(controls.x + controls.width).toBeLessThanOrEqual(1280)
  await page.setViewportSize({ width: 600, height: 800 })
  expect((await form.boundingBox())!.y).toBeGreaterThanOrEqual(
    (await strip.boundingBox())!.y + (await strip.boundingBox())!.height)
})
