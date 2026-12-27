/* global process */
import { createServer, request } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium, expect } from '@playwright/test'

const [dist, backend, database, password] = process.argv.slice(2)
const timeout = { timeout: 10000 }
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.svg', 'image/svg+xml'], ['.png', 'image/png'],
])

async function serveBuiltClient(incoming, outgoing) {
  const url = new URL(incoming.url, 'http://127.0.0.1')
  if (url.pathname === '/rpc/' || url.pathname.startsWith('/avatar/')
      || url.pathname.startsWith(`/${encodeURIComponent(database)}/`)) {
    const target = new URL(backend)
    target.pathname = url.pathname
    target.search = url.search
    const upstream = request(target, { method: incoming.method, headers: incoming.headers }, response => {
      outgoing.writeHead(response.statusCode, response.headers)
      response.pipe(outgoing)
    })
    upstream.on('error', error => {
      outgoing.writeHead(502)
      outgoing.end(error.message)
    })
    incoming.pipe(upstream)
    return
  }

  const asset = decodeURIComponent(url.pathname.slice(1)) || 'index.html'
  const target = path.resolve(dist, asset)
  if (!target.startsWith(`${path.resolve(dist)}${path.sep}`)) {
    outgoing.writeHead(403).end()
    return
  }
  let contents
  try {
    contents = await readFile(target)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    if (asset !== 'custom.js' && asset !== 'custom.css') {
      outgoing.writeHead(404).end()
      return
    }
  }
  outgoing.writeHead(200, { 'content-type': contentTypes.get(path.extname(target)) ?? 'application/octet-stream' })
  outgoing.end(contents)
}

function observeBrowser(page) {
  const errors = []
  const pending = new Set()
  const rpc = []
  const invoicePersistence = []
  page.on('pageerror', error => errors.push(`pageerror: ${error.stack ?? error.message}`))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()}: ${request.failure()?.errorText}`))
  page.on('response', response => {
    const url = new URL(response.url())
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${url.pathname}`)
    if (!url.pathname.endsWith('/rpc/') && !url.pathname.endsWith('/session/login')) return
    const call = response.request().postDataJSON()
    const method = call?.method
    const inspection = response.json().then(({ error, result }) => {
      const challenge = method === 'common.db.login' && error?.[0] === 'LoginException' && error[1]?.[2] === 'password'
      rpc.push(`${response.status()} ${method}${error && !challenge ? `: ${JSON.stringify(error)}` : ''}`)
      if (error && !challenge) errors.push(`RPC ${method}: ${JSON.stringify(error)}`)
      if (method === 'model.account.invoice.create' || method === 'model.account.invoice.write') {
        const values = call.params[method.endsWith('.create') ? 0 : 1]
        invoicePersistence.push(`${method} ${JSON.stringify(values)} => ${JSON.stringify(result)}`)
      } else if (method === 'model.account.invoice.read' && Array.isArray(result)) {
        const amounts = result.map(({ id, lines, state, total_amount }) => ({ id, lines, state, total_amount }))
        invoicePersistence.push(`${method} => ${JSON.stringify(amounts)}`)
      }
    }).catch(error => errors.push(`Could not read RPC response for ${method}: ${error.message}`))
    pending.add(inspection)
    void inspection.finally(() => pending.delete(inspection))
  })
  return { errors, pending, rpc, invoicePersistence }
}

function field(scope, name) {
  return scope.locator(`[data-field-name="${name}"]`)
}

function input(scope, name) {
  return field(scope, name).locator('input')
}

async function chooseRecord(page, scope, fieldName, label) {
  const editor = input(scope, fieldName)
  await editor.fill(label)
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(editor).toHaveValue(label, timeout)
}

async function addLine(page, product, quantity, unitPrice) {
  await field(page, 'lines').getByRole('button', { name: 'New', exact: true }).click()
  const line = page.getByRole('dialog').filter({ has: field(page, 'product') })
  await chooseRecord(page, line, 'product', product)
  for (const [name, value] of [['quantity', quantity], ['unit_price', unitPrice]]) {
    await field(line, name).locator('input[type="text"]').click()
    await field(line, name).locator('input[type="number"]').fill(value)
    await field(line, name).locator('input[type="number"]').press('Tab')
  }
  await line.getByRole('button', { name: 'Add', exact: true }).and(line.locator('button[type="submit"]')).click()
  await expect(line).toBeHidden(timeout)
}

async function actionAndWaitForRpc(page, method, action) {
  const [response] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST'
      && response.request().postDataJSON()?.method === method, timeout),
    action(),
  ])
  expect(response.ok(), method).toBe(true)
  expect((await response.json()).error, method).toBeUndefined()
}

function expectAmount(scope, name, amount) {
  return expect(field(scope, name).locator('input[type="text"]')).toHaveValue(amount, timeout)
}

function expectState(page, state) {
  return expect(field(page, 'state').locator('select option:checked')).toHaveText(state, timeout)
}

async function runWorkflow(page, url) {
  console.log('Login: demo on invoices')
  await page.goto(url)
  await page.getByRole('textbox', { name: 'User name' }).fill('demo')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  const passwordInput = page.getByRole('dialog').locator('input')
  await passwordInput.fill(password)
  await passwordInput.press('Enter')
  await expect(page.locator('details[data-kind="account"] > summary')).toHaveAttribute('title', /Sao Demo User/, timeout)

  console.log('Menu: Financial > Invoices > Customer Invoices')
  const menu = page.getByRole('tree', { name: 'Menu' })
  await menu.getByRole('button', { name: 'Expand Financial', exact: true }).click()
  await menu.getByRole('button', { name: 'Expand Invoices', exact: true }).click()
  await menu.getByRole('button', { name: 'Customer Invoices', exact: true }).click()
  await expect(page.getByRole('tab', { name: /Customer Invoices/ })).toBeVisible(timeout)

  console.log('Create: Acme Customer GmbH, Consulting Service × 2 at 100.00')
  const toolbar = page.getByRole('toolbar', { name: 'Customer Invoices' })
  await toolbar.getByRole('button', { name: 'Create a new record' }).click()
  await chooseRecord(page, page, 'party', 'Acme Customer GmbH')
  await addLine(page, 'Consulting Service', '2', '100.00')
  const save = toolbar.getByRole('button', { name: 'Save this record' })
  await actionAndWaitForRpc(page, 'model.account.invoice.create', () => save.click())
  await expectState(page, 'Draft')
  await expectAmount(page, 'total_amount', '200.00')

  console.log('Edit: Support Hour × 3 at 50.00; save and reload')
  await addLine(page, 'Support Hour', '3', '50.00')
  await actionAndWaitForRpc(page, 'model.account.invoice.write', () => save.click())
  await expectAmount(page, 'total_amount', '350.00')
  await actionAndWaitForRpc(page, 'model.account.invoice.read', () => toolbar.getByRole('button', { name: 'Reload', exact: true }).click())
  await expectAmount(page, 'total_amount', '350.00')

  console.log('Validate')
  await page.getByRole('button', { name: 'Validate', exact: true }).click()
  await expectState(page, 'Validated')

  console.log('Post')
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  const confirmation = page.getByRole('dialog').filter({ hasText: 'Are you sure you want to post the invoices?' })
  await confirmation.getByRole('button', { name: 'OK', exact: true }).click()
  await expectState(page, 'Posted')
  await expect(input(page, 'number')).toHaveValue(/\S+/, timeout)

  console.log('Pay: Cash')
  await page.getByRole('button', { name: 'Pay', exact: true }).click()
  const wizard = page.getByRole('dialog', { name: /^Pay Invoice(?: \(1\))?$/ })
  await field(wizard, 'payment_method').locator('select').selectOption({ label: 'Cash' })
  await wizard.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(wizard).toBeHidden(timeout)
  await expectState(page, 'Paid')
  await page.getByRole('tab', { name: 'Payment', exact: true }).click()
  await expectAmount(page, 'amount_to_pay', '0.00')
}

const server = createServer((incoming, outgoing) => {
  serveBuiltClient(incoming, outgoing).catch(error => {
    outgoing.writeHead(500).end(String(error))
  })
})
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(timeout.timeout)
    const { errors, pending, rpc, invoicePersistence } = observeBrowser(page)
    try {
      await runWorkflow(page, `http://127.0.0.1:${server.address().port}/#${encodeURIComponent(database)}`)
      await Promise.all(pending)
      expect(errors, 'unexpected browser or Tryton errors').toEqual([])
      console.log('Tryton invoices E2E passed: Draft 200.00, edited 350.00, Validated, Posted and Paid (0.00 due).')
    } catch (error) {
      await Promise.all(pending)
      const detail = [...errors, 'Invoice persistence:', ...invoicePersistence, 'Recent RPC responses:', ...rpc.slice(-16)]
      console.error(detail.join('\n'))
      await page.screenshot({ path: path.join(dist, '..', 'invoices-failure.png') }).catch(() => {})
      throw error
    }
  } finally {
    await browser.close()
  }
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await new Promise(resolve => server.close(resolve))
}
