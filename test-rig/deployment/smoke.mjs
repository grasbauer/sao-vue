/* global process, Buffer, document, window, getComputedStyle */
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { argv } from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

function option(name, fallback) {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : fallback
}

function normalizeBase(value) {
  if (!value || value === '/') return '/'
  const withLeading = value.startsWith('/') ? value : `/${value}`
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const dist = path.resolve(option('--dist', 'dist'))
const base = normalizeBase(option('--base', '/sao/'))
const reportPath = option('--report')
const database = 'fixture'
const menuAction = JSON.stringify({
  type: 'ir.action.act_window',
  name: 'Menu',
  res_model: 'ir.ui.menu',
  views: [[10, 'tree']],
  pyson_context: '{}',
  pyson_domain: '[["parent","=",null]]',
  pyson_order: 'null',
  pyson_search_value: '[]',
  domains: [],
})
const mime = new Map(Object.entries({
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
}))

const staticRequests = []
const rpcCalls = []

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

function rpcResult(response, id, result) {
  sendJson(response, 200, { id, result })
}

async function readBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

function preferences(contextOnly) {
  const basePreferences = {
    language: 'en',
    'company.rec_name': 'Deployment Smoke',
    locale: { grouping: [] },
  }
  return contextOnly ? basePreferences : {
    ...basePreferences,
    status_bar: 'Smoke User',
    actions: [],
    pyson_menu: menuAction,
  }
}

function handleRpc(url, body, response) {
  const call = JSON.parse(body)
  rpcCalls.push({ path: url.pathname, method: call.method })
  const result = value => rpcResult(response, call.id, value)
  switch (call.method) {
    case 'common.server.version': return result('8.3')
    case 'common.db.list': return result([database])
    case 'common.authentication.services': return result([])
    case 'common.db.login': {
      const [, params] = call.params
      if (!params.password) {
        return sendJson(response, 200, {
          id: call.id,
          error: ['LoginException', ['password', 'Password?', 'password']],
        })
      }
      if (params.password !== 'smoke-password') return sendJson(response, 401, {})
      return result([12, null])
    }
    case 'model.res.user.device.renew': return result('smoke-device')
    case 'model.res.user.get_preferences': return result(preferences(call.params[0] === true))
    case 'model.ir.model.list_history': return result([])
    case 'model.ir.model.list_models': return result(['ir.ui.menu', 'res.user', 'res.notification'])
    case 'model.ir.model.get_names': return result({ 'ir.ui.menu': 'Menu' })
    case 'model.ir.model.access.get_access': {
      return result(Object.fromEntries(call.params[0].map(model => [model, {
        read: true, write: true, create: true, delete: true,
      }])))
    }
    case 'model.ir.ui.menu.search_read': return result([])
    case 'model.ir.ui.menu.favorite.get': return result([])
    case 'model.res.notification.get_count': return result(0)
    case 'model.res.notification.get': return result([])
    default: return result(null)
  }
}

function serveStatic(url, response) {
  if (!url.pathname.startsWith(base)) {
    response.writeHead(404)
    response.end('not found')
    return
  }
  let relative = decodeURIComponent(url.pathname.slice(base.length))
  if (!relative || relative === 'index.html') relative = 'index.html'
  const fixtureFile = relative === 'custom.js' || relative === 'custom.css'
    ? path.join(repo, 'tests/browser', relative)
    : undefined
  const target = fixtureFile ?? path.resolve(dist, relative)
  if (!fixtureFile && !target.startsWith(`${dist}${path.sep}`)) {
    response.writeHead(403)
    response.end('forbidden')
    return
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    staticRequests.push({ path: url.pathname, status: 404 })
    response.writeHead(404)
    response.end('not found')
    return
  }
  staticRequests.push({ path: url.pathname, status: 200 })
  response.writeHead(200, { 'content-type': mime.get(path.extname(target)) ?? 'application/octet-stream' })
  response.end(readFileSync(target))
}

async function main() {
  if (!existsSync(path.join(dist, 'index.html'))) throw new Error(`Missing production build: ${dist}`)
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (request.method === 'POST' && (
      url.pathname === `${base}rpc/`
      || url.pathname === `${base}${database}/rpc/`
      || url.pathname === `${base}${database}/session/login`
    )) {
      void readBody(request).then(body => handleRpc(url, body, response), error => {
        response.writeHead(400)
        response.end(String(error))
      })
      return
    }
    if (request.method === 'GET' || request.method === 'HEAD') return serveStatic(url, response)
    response.writeHead(405)
    response.end('method not allowed')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const errors = []
  const failedRequests = []
  let browser
  try {
    browser = await chromium.launch()
    const page = await browser.newPage()
    page.on('console', message => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    })
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`))
    page.on('requestfailed', request => failedRequests.push(`${request.url()} (${request.failure()?.errorText ?? 'failed'})`))

    await page.goto(`http://127.0.0.1:${port}${base}`)
    await page.getByRole('textbox', { name: 'User name' }).fill('demo')
    await page.getByRole('button', { name: 'Login', exact: true }).click()
    const passwordDialog = page.getByRole('dialog', { name: 'Password?' })
    await passwordDialog.getByLabel('Password?').fill('smoke-password')
    await passwordDialog.getByLabel('Password?').press('Enter')
    await page.locator('.sao-user-menu__summary').waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.querySelector('.sao-user-menu__summary')?.textContent?.includes('Smoke User'), undefined, { timeout: 5000 })
      .catch(() => {})
    assert((await page.locator('.sao-user-menu__summary').textContent())?.includes('Smoke User'), 'authenticated shell did not render the smoke user')
    assert((await page.locator('html').getAttribute('lang')) === 'en', 'document language was not applied')
    assert((await page.locator('html').getAttribute('dir')) === 'ltr', 'document direction was not applied')
    assert(await page.evaluate(() => window.customScriptLoaded) === true, 'custom.js deployment hook did not execute')
    assert(await page.evaluate(() => getComputedStyle(document.body).marginTop) === '7px', 'custom.css deployment hook did not apply')
    assert(page.url().includes(`${base}#${database}`), `database hash was not preserved under ${base}: ${page.url()}`)
    if (reportPath) {
      const screenshot = path.join(path.dirname(path.resolve(reportPath)), 'browser-smoke.png')
      await page.screenshot({ path: screenshot, fullPage: true })
    }
    assert(errors.length === 0, `browser errors:\n${errors.join('\n')}`)
    assert(failedRequests.length === 0, `failed browser requests:\n${failedRequests.join('\n')}`)
    const missingStatic = staticRequests.filter(request => request.status !== 200)
    assert(missingStatic.length === 0, `missing static assets: ${missingStatic.map(request => request.path).join(', ')}`)
    for (const required of ['assets/index-', 'images/tryton-menu.svg', 'custom.js', 'custom.css']) {
      assert(staticRequests.some(request => request.path.startsWith(base) && request.path.includes(required)),
        `required subpath asset was not requested below ${base}: ${required}`)
    }
    assert(rpcCalls.some(call => call.path === `${base}rpc/` && call.method === 'common.server.version'),
      'server discovery RPC did not stay below the deployment subpath')
    assert(rpcCalls.some(call => call.path === `${base}${database}/session/login` && call.method === 'common.db.login'),
      'login RPC did not stay below the deployment subpath')
    assert(rpcCalls.some(call => call.path === `${base}${database}/rpc/` && call.method === 'model.res.user.get_preferences'),
      'database RPC did not stay below the deployment subpath')

    const report = {
      check: 'deployment-browser-smoke',
      status: 'passed',
      base,
      browser: 'chromium',
      browserVersion: browser.version(),
      authenticatedUser: 'Smoke User',
      staticRequests,
      rpcCalls,
      finishedAt: new Date().toISOString(),
    }
    if (reportPath) {
      mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true })
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
    }
    console.log(`Deployment browser smoke passed under ${base} with ${staticRequests.length} static requests and ${rpcCalls.length} RPC calls.`)
  } finally {
    await browser?.close().catch(() => {})
    await new Promise(resolve => server.close(resolve))
  }
}

main().catch(error => {
  if (reportPath) {
    mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true })
    writeFileSync(reportPath, `${JSON.stringify({
      check: 'deployment-browser-smoke',
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      staticRequests,
      rpcCalls,
      finishedAt: new Date().toISOString(),
    }, null, 2)}\n`)
  }
  console.error(error)
  process.exitCode = 1
})
