import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true })
const field = (scope: Page | Locator, name: string) => scope.locator(`[name="${name}"]:visible`)

const diagnostics = new WeakMap<Page, { errors: string[], rpc: string[] }>()

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  const rpc: string[] = []
  diagnostics.set(page, { errors, rpc })
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`))
  page.on('response', async response => {
    const url = new URL(response.url())
    if (!url.pathname.endsWith('/rpc/') || response.request().method() !== 'POST') return
    const request = response.request().postDataJSON() as { method?: string }
    const status = `${response.status()} ${url.pathname} ${request.method ?? '(unknown method)'}`
    const entry = rpc.push(status) - 1
    const reply = await response.json().catch(() => null) as { error?: unknown } | null
    if (reply?.error) rpc[entry] += ` ${JSON.stringify(reply.error)}`
  })

  await page.goto('/#lager')
  await page.getByRole('textbox', { name: 'User name' }).fill('admin')
  await button(page, 'Login').click()
  const password = page.getByRole('dialog').locator('input[type="password"]')
  await password.fill('sao-fixture-only')
  await password.press('Enter')
  await expect(page.getByRole('tree', { name: 'Menu' })).toBeVisible()
})

test.afterEach(async ({ page }, info) => {
  const { errors, rpc } = diagnostics.get(page)!
  if (info.status !== info.expectedStatus || errors.length) {
    const browserErrors = errors.join('\n') || '(none)'
    const trace = rpc.join('\n') || '(none)'
    await info.attach('browser errors', { body: browserErrors, contentType: 'text/plain' })
    await info.attach('RPC trace', { body: trace, contentType: 'text/plain' })
    console.log(`Browser errors:\n${browserErrors}\nRPC trace:\n${trace}`)
  }
  expect(errors).toEqual([])
})

async function openShipments(page: Page, name: string) {
  for (const label of ['Inventory & Stock', 'Shipments']) {
    const branch = page.getByRole('treeitem').filter({ has: button(page, label) })
    await branch.getByRole('button', { name: /^Expand/ }).click()
  }
  await button(page.getByRole('tree', { name: 'Menu' }), name).click()
  await expect(page.getByRole('tab', { name })).toBeVisible()
  await button(page, 'Create a new record').click()
  await expect(field(page, 'state')).toHaveValue(JSON.stringify('draft'))
}

async function choose(page: Page, scope: Page | Locator, name: string, value: string) {
  const input = field(scope, name)
  await input.fill(value)
  await page.getByRole('option', { name: value, exact: true }).click()
  await expect(input).toHaveValue(value)
}

async function fillNumber(scope: Locator, name: string, value: string) {
  await field(scope, name).click()
  const editor = scope.locator(`input[type="number"][name="${name}"]`)
  await editor.fill(value)
  await editor.press('Tab')
}

async function addAndEditMove(
  page: Page, tabName: string, product: string, initial: string, updated: string, price: string,
) {
  await page.getByRole('tab', { name: tabName, exact: true }).click()
  const moves = page.getByRole('group', { name: tabName, exact: true })
  const row = moves.getByRole('row').filter({ hasText: product })
  const line = page.getByRole('dialog')
  await button(moves, 'New').click()
  await choose(page, line, 'product', product)
  await fillNumber(line, 'quantity', initial)
  await fillNumber(line, 'unit_price', price)
  await choose(page, line, 'currency', 'Euro')
  await button(line, 'Add').click()
  await expect(line).toBeHidden()
  await expect(row).toBeVisible()
  await save(page)

  await row.dblclick()
  await expect(field(line, 'quantity')).toHaveValue(new RegExp(`^${initial}(?:\\.0+)?$`))
  await fillNumber(line, 'quantity', updated)
  await button(line, 'Apply changes').click()
  await expect(line).toBeHidden()
  await save(page)

  await button(page, 'Reload').click()
  await page.getByRole('tab', { name: tabName, exact: true }).click()
  await row.dblclick()
  await expect(field(line, 'quantity')).toHaveValue(new RegExp(`^${updated}(?:\\.0+)?$`))
  await button(line, 'Discard changes').click()
}

async function save(page: Page) {
  const save = button(page, 'Save this record')
  const saved = page.waitForResponse(response => {
    const request = response.request()
    if (!new URL(response.url()).pathname.endsWith('/rpc/') || request.method() !== 'POST') return false
    const { method } = request.postDataJSON() as { method: string }
    return /^model\.stock\.shipment\.(in|out)\.(create|write)$/.test(method)
  })
  const [reply] = await Promise.all([saved, save.click()])
  expect(reply.ok()).toBe(true)
  expect(await reply.json()).not.toHaveProperty('error')
  await expect(save).toBeDisabled()
}

async function transition(page: Page, action: string, state: string, confirm?: string) {
  await button(page, action).click()
  if (confirm) {
    const dialog = page.getByRole('dialog').filter({ hasText: confirm })
    await button(dialog, 'OK').click()
  }
  await expect(field(page, 'state')).toHaveValue(JSON.stringify(state))
}

test('Customer Shipment', async ({ page }) => {
  await openShipments(page, 'Customer Shipments')
  await choose(page, page, 'customer', 'Kunde Alpha')
  await addAndEditMove(page, 'Outgoing Moves', 'Test Artikel A', '3', '5', '10')
  await transition(page, 'Wait', 'waiting')
  await transition(page, 'Assign', 'assigned')
  await transition(page, 'Pick', 'picked')
  await transition(page, 'Pack', 'packed')
  await transition(page, 'Complete', 'done', 'Are you sure you want to complete the shipment?')
})

test('Supplier Shipment', async ({ page }) => {
  await openShipments(page, 'Supplier Shipments')
  await choose(page, page, 'supplier', 'Lieferant Beta')
  await addAndEditMove(page, 'Incoming Moves', 'Test Artikel B', '4', '6', '12')
  await transition(page, 'Receive', 'received', 'Are you sure you want to receive the shipment?')
  await transition(page, 'Complete', 'done')
})
