import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

const customScript = readFileSync(new URL('./custom.js', import.meta.url), 'utf8')
const customStyle = readFileSync(new URL('./custom.css', import.meta.url), 'utf8')

async function serveCustomization(page: import('@playwright/test').Page) {
  await page.route('**/custom.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: customScript,
  }))
  await page.route('**/custom.css', route => route.fulfill({
    contentType: 'text/css',
    body: customStyle,
  }))
}

test('index loads the sample custom script and style hooks after the application assets', async ({ page }) => {
  await serveCustomization(page)
  await page.goto('/')

  await expect(page.locator('html')).toHaveAttribute('theme', 'default')
  await expect(page.locator('script[data-sao-custom-script]')).toHaveAttribute('src', /custom\.js$/)
  await expect(page.locator('link[data-sao-custom-style]')).toHaveAttribute('href', /custom\.css$/)
  await expect.poll(() => page.evaluate(() => (
    window as unknown as { customScriptLoaded?: boolean }
  ).customScriptLoaded)).toBe(true)
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).marginTop)).toBe('7px')
})

test('authorized translation access exposes Translate view and opens its translation tab', async ({ page }) => {
  await page.goto('/tests/browser/workspace.html?dirty=1')
  await expect(page.locator('.sao-plugin-menu')).toHaveCount(0)
  const menu = page.locator('.sao-record-toolbar__action-menu').filter({ has: page.locator('summary#action') })
  const translate = menu.getByRole('menuitem', { name: 'Translate view' })
  await menu.locator('summary').click()
  await expect(translate).toHaveCount(0)

  await page.evaluate(() => {
    const fixture = (window as unknown as {
      workspaceFixture: {
        workspace: {
          tabs: [{
            screen: { modelAccess?: unknown }
            changed(): void
          }]
        }
      }
    }).workspaceFixture
    const tab = fixture.workspace.tabs[0]
    const rights: Record<string, { read: boolean, write: boolean, create: boolean, delete: boolean }> = {}
    tab.screen.modelAccess = {
      get: (model: string) => rights[model],
      load: async (model: string) => {
        await new Promise(resolve => setTimeout(resolve, 0))
        rights[model] = { read: true, write: true, create: false, delete: false }
      },
    }
    tab.changed()
  })

  await translate.click()
  await expect(page.getByRole('tab', { name: 'Translate view' })).toHaveCount(1)
  await expect(page.locator('.sao-plugin-menu')).toHaveCount(0)
})

test('a sample custom plugin runs with the upstream payload and opens a tab', async ({ page }) => {
  await page.addInitScript(customScript)
  await page.goto('/tests/browser/workspace.html?dirty=1')

  const menu = page.locator('.sao-record-toolbar__action-menu').filter({ has: page.locator('summary#action') })
  await menu.locator('summary').click()
  await menu.getByRole('menuitem', { name: 'Sample custom plugin' }).click()

  await expect(page.getByRole('tab', { name: 'Custom plugin' })).toHaveCount(1)
  await expect.poll(() => page.evaluate(() => (
    window as unknown as { customPluginData?: unknown }
  ).customPluginData)).toEqual({
    model: 'fixture.record',
    model_context: null,
    id: 7,
    ids: [7],
    paths: [],
  })
})
