import { access } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { Agent } from 'node:https'
import { expect, test } from '@playwright/test'
import type { Locator } from '@playwright/test'
import { preview } from 'vite'
import { proxy } from '../../api/tryton.mjs'

let frontend: Awaited<ReturnType<typeof preview>>
let baseUrl: string
const agent = new Agent({ keepAlive: true, maxSockets: 1 })
let finishWorkflow: () => void
const workflowFinished = new Promise<void>(resolve => { finishWorkflow = resolve })

test.beforeAll(async () => {
  const dist = new URL('../../dist/', import.meta.url)
  await access(new URL('index.html', dist))
  const missingHooks = new Map(Object.entries({
    '/custom.js': 'text/javascript; charset=utf-8',
    '/custom.css': 'text/css; charset=utf-8',
  }).filter(([path]) => !existsSync(new URL(path.slice(1), dist))))
  frontend = await preview({
    preview: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'real-tryton-demo',
      configurePreviewServer(server) {
        server.middlewares.use((incoming, outgoing, next) => {
          const { pathname } = new URL(incoming.url ?? '/', 'http://localhost')
          const contentType = missingHooks.get(pathname)
          if (incoming.method === 'GET' && contentType) {
            outgoing.writeHead(200, { 'Content-Type': contentType }).end()
          } else if (pathname === '/rpc/' || pathname.startsWith('/demo8.2/') || pathname.startsWith('/avatar/')) {
            const forward = () => {
              if (!outgoing.destroyed) {
                return proxy(incoming, outgoing, undefined, {
                  agent, backend: 'https://demo8.2.tryton.org/', databases: ['demo8.2'],
                })
              }
            }
            // Keep the long poll from occupying the only upstream socket during the workflow.
            void (pathname === '/demo8.2/bus' ? workflowFinished.then(forward) : Promise.resolve(forward())).catch(next)
          } else next()
        })
      },
    }],
  })
  const url = frontend.resolvedUrls?.local[0]
  if (!url) throw new Error('The purchase test server did not publish a local URL')
  baseUrl = url
})

test.afterAll(async () => {
  finishWorkflow()
  agent.destroy()
  await frontend?.close()
})

async function openRelated(purchase: Locator, action: string) {
  await purchase.locator('summary#relate').click()
  await purchase.getByRole('menuitem', { name: action, exact: true }).click()
}

test('creates, quotes and confirms a purchase and opens its related records', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`))
  page.on('console', message => {
    if (message.type() !== 'error') return
    const path = URL.parse(message.location().url)?.pathname
    errors.push(`console.error: ${message.text()}${path ? ` (${path})` : ''}`)
  })

  const description = `E2E Purchase ${new Date().toISOString()}`
  const supplier = 'Saber'
  const product = 'A4 Paper 250'
  const purchase = page.getByRole('tabpanel', { name: /^Purchases/ })
  const state = purchase.locator('select[name="state"] option:checked')

  try {
    await test.step('Log in to the live demo and open Purchases', async () => {
      await page.goto(baseUrl)
      await expect(page.getByRole('textbox', { name: 'Database' })).toHaveValue('demo8.2')
      await page.getByRole('textbox', { name: 'User name' }).fill('demo')
      await page.getByRole('button', { name: 'Login', exact: true }).click()
      const menu = page.getByRole('tree', { name: 'Menu' })
      const password = page.getByLabel('Password?')
      await expect(password.or(menu)).toBeVisible()
      if (await password.isVisible()) {
        await password.fill('demo')
        await password.press('Enter')
      }

      const purchases = (level: string) => menu.getByRole('treeitem')
        .and(menu.locator(`[aria-level="${level}"]`)).getByRole('button', { name: 'Purchases', exact: true })
      await purchases('1').click()
      await purchases('2').click()
      await expect(purchase).toBeVisible()
    })

    await test.step('Create a purchase with one line and save the draft', async () => {
      await purchase.getByRole('button', { name: /Create a new record/ }).click()
      await purchase.locator('input[name="party"]').fill(supplier)
      await purchase.locator('.dropdown-completion').getByText(supplier, { exact: true }).click()
      await purchase.locator('input[name="description"]').fill(description)

      const lines = purchase.locator('.form-one2many')
      await lines.getByRole('button', { name: 'New', exact: true }).click()
      const line = page.getByRole('dialog', { name: /^lines$/i })
      await line.locator('input[name="product"]').fill(product)
      await line.locator('.dropdown-completion').getByText(product, { exact: true }).click()
      await line.getByRole('textbox', { name: /^Quantity\b/ }).fill('2')
      await line.getByRole('button', { name: 'Add', exact: true }).click()

      await expect(lines.getByRole('row', { name: /A4 Paper 250/ })).toBeVisible()
      await purchase.getByRole('button', { name: /Save this record/ }).click()
      await expect(purchase.getByText('Record saved.', { exact: true })).toBeVisible()
      await expect(state).toHaveText('Draft')
      await purchase.getByRole('tab', { name: 'Other Info', exact: true }).click()
      await expect(purchase.locator('select[name="invoice_method"] option:checked')).toHaveText('On Order')
      await purchase.getByRole('tab', { name: 'Purchase', exact: true }).click()
    })

    await test.step('Quote and confirm the saved purchase', async () => {
      await purchase.getByRole('button', { name: 'Quote', exact: true }).click()
      await expect(state).toHaveText('Quotation')
      await purchase.getByRole('button', { name: 'Confirm', exact: true }).click()
      await expect(state).toHaveText(/^(Confirmed|Processing)$/)
    })

    await test.step('Open related incoming shipments before receiving the goods', async () => {
      const [response] = await Promise.all([
        page.waitForResponse(response => response.ok() && new URL(response.url()).pathname === '/demo8.2/rpc/'
          && response.request().postDataJSON()?.method === 'model.stock.shipment.in.search', { timeout: 15_000 }),
        openRelated(purchase, 'Shipments'),
      ])
      // Tryton creates incoming moves on confirmation, not a shipment receipt.
      expect(await response.json()).toMatchObject({ result: [] })
      const shipments = page.getByRole('tabpanel', { name: /^Shipments\b/ })
      await expect(shipments.getByRole('columnheader', { name: 'Supplier', exact: true })).toBeVisible()
      await expect(shipments.locator('tbody').getByRole('row')).toHaveCount(0)
      await page.getByRole('tab', { name: 'Purchases', exact: true }).click()
    })

    await test.step('Open the related incoming stock move', async () => {
      await openRelated(purchase, 'Stock Moves')
      const moves = page.getByRole('tabpanel', { name: /^Stock Moves\b/ })
      await expect(moves.getByRole('row', { name: /A4 Paper 250/ })).toHaveCount(1)
      await page.getByRole('tab', { name: 'Purchases', exact: true }).click()
    })

    await test.step('Open the related supplier invoice', async () => {
      await openRelated(purchase, 'Invoices')
      const invoices = page.getByRole('tabpanel', { name: /^Invoices\b/ })
      const supplierInvoice = invoices.getByRole('row').filter({
        has: page.getByRole('cell', { name: supplier, exact: true }),
      })
      await expect(supplierInvoice).toHaveCount(1)
      await supplierInvoice.dblclick()
      await expect(invoices.getByRole('row', { name: /A4 Paper 250/ })).toBeVisible()
    })
  } finally {
    finishWorkflow()
    expect.soft(errors, 'Unhandled browser errors').toEqual([])
  }
})
