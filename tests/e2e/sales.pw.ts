import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

const database = process.env.SAO_E2E_DATABASE!
const password = process.env.SAO_E2E_PASSWORD!

async function login(page: Page) {
  await page.goto(`/#${database}`)
  await page.getByRole('textbox', { name: 'User name' }).fill('demo')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  const prompt = page.getByRole('dialog').locator('input')
  await prompt.fill(password)
  await prompt.press('Enter')
  await expect(page.locator('details[data-kind="account"] > summary')).toHaveAttribute('title', /Sao Demo User/)
}

async function openSales(page: Page) {
  await page.getByRole('button', { name: 'Expand Sales', exact: true }).click()
  await page.getByRole('treeitem', { name: 'Sales Add to favorites' })
    .getByRole('button', { name: 'Sales', exact: true }).click()
}

async function relate(page: Page, sale: Locator, name: string) {
  await sale.locator('#relate').click()
  await sale.getByRole('menuitem', { name, exact: true }).click()
  const related = page.getByRole('tabpanel', { name: `${name} (1)` })
  await expect(related).toBeVisible()
  return related
}

test('creates, quotes and confirms a sale and relates to its shipment and invoice', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', async response => {
    if (!response.url().endsWith('/rpc/')) return
    const body = await response.json().catch(() => null)
    if (body?.error) errors.push(JSON.stringify(body.error))
  })

  await login(page)
  await openSales(page)
  await page.getByRole('button', { name: 'Create a new record' }).click()
  const sale = page.getByRole('tabpanel', { name: /^Sales/ })
  const state = sale.getByRole('combobox', { name: 'State', exact: true }).locator('option:checked')

  await sale.getByRole('combobox', { name: 'Party *', exact: true }).fill('Muster')
  await page.getByRole('option', { name: 'Musterkunde AG' }).click()
  await expect(sale.getByRole('combobox', { name: 'Invoice Address' })).toHaveValue('Musterkunde AG')

  await sale.getByRole('button', { name: 'New', exact: true }).click()
  const line = page.getByRole('dialog', { name: 'Lines' })
  const product = line.getByRole('combobox', { name: 'Product' })
  const quantity = line.getByRole('textbox', { name: 'Quantity *' })
  const unitPrice = line.getByRole('textbox', { name: 'Unit Price *' })

  await test.step('search for the first article and add and new', async () => {
    await product.fill('Stuhl')
    await line.getByRole('button', { name: 'Search a record' }).first().click()
    const search = page.getByRole('dialog', { name: 'Search Product' })
    await expect(search.getByRole('row', { name: /Stuhl Basis/ })).toBeVisible()
    await expect(search.getByRole('row', { name: /Schreibtisch Eiche/ })).toHaveCount(0)
    await search.getByRole('cell', { name: 'Stuhl Ergo', exact: true }).click()
    await search.getByRole('button', { name: 'OK' }).click()
    await expect(product).toHaveValue('Stuhl Ergo')
    await expect(unitPrice).toHaveValue('180.0000')
    await quantity.fill('4')
    await line.getByRole('button', { name: 'Add and New' }).click()
    await expect(product).toHaveValue('')
  })

  await test.step('complete the second article and add and new', async () => {
    await product.fill('Schreib')
    await page.getByRole('option', { name: 'Schreibtisch Eiche' }).click()
    await expect(unitPrice).toHaveValue('450.0000')
    await quantity.fill('1')
    await line.getByRole('button', { name: 'Add and New' }).click()
    await expect(product).toHaveValue('')
  })

  await test.step('add the last article', async () => {
    await product.fill('Monitor')
    await page.getByRole('option', { name: 'Monitorarm Duo' }).click()
    await expect(unitPrice).toHaveValue('75.0000')
    await quantity.fill('2')
    await line.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(line).toBeHidden()
  })

  const lines = [
    /Stuhl Ergo 4 u € 180\.0000 .*€ 720\.00/,
    /Schreibtisch Eiche 1 u € 450\.0000 .*€ 450\.00/,
    /Monitorarm Duo 2 u € 75\.0000 .*€ 150\.00/,
  ]
  const total = sale.getByRole('textbox', { name: 'Total', exact: true })
  for (const name of lines) await expect(sale.getByRole('row', { name })).toBeVisible()
  await expect(total).toHaveValue('1,320.00')

  await page.getByRole('button', { name: 'Save this record' }).click()
  await expect(page.getByRole('button', { name: 'Save this record' })).toBeDisabled()
  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  for (const name of lines) await expect(sale.getByRole('row', { name })).toBeVisible()
  await expect(state).toHaveText('Draft')

  await sale.getByRole('button', { name: 'Quote', exact: true }).click()
  await expect(state).toHaveText('Quotation')
  await expect(sale.getByRole('textbox', { name: 'Number', exact: true })).not.toHaveValue('')

  await sale.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(state).toHaveText('Processing')
  await expect(sale.getByRole('button', { name: 'Shipments 1' })).toBeVisible()
  await expect(sale.getByRole('button', { name: 'Invoices 1' })).toBeVisible()

  const shipments = await relate(page, sale, 'Shipments')
  await expect(shipments.getByRole('row', { name: /Musterkunde AG.*Waiting/ })).toBeVisible()

  await page.getByRole('tab', { name: /^Sales/ }).click()
  const invoices = await relate(page, sale, 'Invoices')
  const invoice = invoices.getByRole('row', { name: /Musterkunde AG/ })
  await expect(invoice).toContainText('Draft')
  await expect(invoice.getByRole('cell', { name: '€ 1,320.00' })).toHaveCount(2)

  expect(errors).toEqual([])
})
