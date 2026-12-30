import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

const database = process.env.SAO_E2E_DATABASE!
const password = process.env.SAO_E2E_PASSWORD!

test.use({ viewport: { width: 1440, height: 900 } })

function field(scope: Page | Locator, name: string) {
  return scope.locator(`[data-field-name="${name}"]`)
}

async function login(page: Page) {
  await page.goto(`/#${database}`)
  await page.getByRole('textbox', { name: 'User name' }).fill('demo')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  const prompt = page.getByRole('dialog').locator('input')
  await prompt.fill(password)
  await prompt.press('Enter')
  await expect(page.locator('details[data-kind="account"] > summary')).toHaveAttribute('title', /Sao Demo User/)
  await expect(page.getByRole('tree', { name: 'Menu' })).toBeVisible()
}

async function openModel(page: Page, model: string) {
  await page.evaluate(hash => { window.location.hash = hash }, `#${database}/model/${model}`)
}

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(100)
}

test('visual baseline for sales, invoices, line tables and sidebar states', async ({ page }) => {
  await login(page)
  const layout = page.locator('.sao-layout')
  const menuToggle = page.locator('.sao-menu > header button[aria-label="Menu"]')

  await expect(layout).toHaveAttribute('data-menu-collapsed', 'false')
  await settle(page)
  await expect(page).toHaveScreenshot('sidebar-expanded.png', { animations: 'disabled' })

  await menuToggle.click()
  await expect(layout).toHaveAttribute('data-menu-collapsed', 'true')
  await settle(page)
  await expect(page).toHaveScreenshot('sidebar-collapsed.png', { animations: 'disabled' })

  await menuToggle.click()
  await expect(layout).toHaveAttribute('data-menu-collapsed', 'false')

  await openModel(page, 'sale.sale')
  const panel = page.locator('[role="tabpanel"]:visible')
  await expect(panel.getByRole('row', { name: /Musterkunde AG/ })).toBeVisible()
  await expect(panel.getByRole('row', { name: /Alpha Kundenservice GmbH/ })).toBeVisible()
  await expect(panel.getByRole('row', { name: /Bäcker & Sohn KG/ })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('sales-list.png', { animations: 'disabled' })

  await page.evaluate(hash => { window.location.hash = hash }, `#${database}/model/account.invoice/1`)
  const form = page.locator('.sao-form:visible')
  await expect(field(form, 'party').locator('input').first()).toHaveValue('Musterkunde AG')
  await expect(field(form, 'reference').locator('input').first()).toHaveValue('VB-2024-001')
  await expect(field(form, 'total_amount').locator('input[type="text"]')).toHaveValue('1,320')
  await settle(page)
  await expect(page).toHaveScreenshot('customer-invoice-form.png', { animations: 'disabled' })

  const lines = field(form, 'lines')
  await expect(lines.getByRole('row', { name: /Stuhl Ergo/ })).toBeVisible()
  await expect(lines.getByRole('row', { name: /Schreibtisch Eiche/ })).toBeVisible()
  await expect(lines.getByRole('row', { name: /Monitorarm Duo/ })).toBeVisible()
  await settle(page)
  await expect(lines).toHaveScreenshot('invoice-lines-table.png', { animations: 'disabled' })
})
