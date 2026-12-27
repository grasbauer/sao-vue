/* global Buffer, document, window, getComputedStyle */
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { argv } from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const mime = new Map(Object.entries({
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
}))

export function option(name, fallback) {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : fallback
}

export function normalizeBase(value) {
  if (!value || value === '/') return '/'
  const withLeading = value.startsWith('/') ? value : `/${value}`
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`
}

export function assert(condition, message) {
  if (!condition) throw new Error(message)
}

export async function readBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks)
}

function serveStatic(url, response, { base, dist, staticRequests }) {
  if (!url.pathname.startsWith(base)) {
    response.writeHead(404)
    response.end('not found')
    return
  }
  let relative = decodeURIComponent(url.pathname.slice(base.length))
  if (!relative || relative === 'index.html') relative = 'index.html'
  const fixtureFile = relative === 'custom.js' || relative === 'custom.css'
    ? path.join(repo, 'packages/client/tests/browser', relative)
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

export async function runBrowserSmoke(config, check) {
  const { dist, handleRequest } = config
  if (!existsSync(path.join(dist, 'index.html'))) throw new Error(`Missing production build: ${dist}`)
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (handleRequest(request, response, url)) return
    if (request.method === 'GET' || request.method === 'HEAD') return serveStatic(url, response, config)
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

    await check({ browser, page, port, errors, failedRequests })
  } finally {
    await browser?.close().catch(() => {})
    await new Promise(resolve => server.close(resolve))
  }
}

export async function assertAuthenticatedUser(page, name, timeout, message) {
  const summary = page.locator("details[data-kind='account'] > summary")
  await summary.waitFor({ state: 'visible' })
  await page.waitForFunction(
    user => document.querySelector("details[data-kind='account'] > summary")?.getAttribute('title')?.includes(user),
    name,
    { timeout },
  ).catch(() => {})
  assert((await summary.getAttribute('title'))?.includes(name), message)
}

export async function assertDeploymentPage(page, base, database) {
  assert((await page.locator('html').getAttribute('lang')) === 'en', 'document language was not applied')
  assert((await page.locator('html').getAttribute('dir')) === 'ltr', 'document direction was not applied')
  assert(await page.evaluate(() => window.customScriptLoaded) === true, 'custom.js deployment hook did not execute')
  assert(await page.evaluate(() => getComputedStyle(document.body).marginTop) === '7px', 'custom.css deployment hook did not apply')
  assert(page.url().includes(`${base}#${database}`), `database hash was not preserved under ${base}: ${page.url()}`)
}

export function assertDeploymentRequests({ base, database, errors, failedRequests, staticRequests, rpcCalls }) {
  assert(errors.length === 0, `browser errors:\n${errors.join('\n')}`)
  assert(failedRequests.length === 0, `failed browser requests:\n${failedRequests.join('\n')}`)
  const missingStatic = staticRequests.filter(request => request.status !== 200)
  assert(missingStatic.length === 0, `missing static assets: ${missingStatic.map(request => request.path).join(', ')}`)
  for (const required of ['assets/index-', 'images/tryton-icon.png', 'images/tryton-search.svg', 'custom.js', 'custom.css']) {
    assert(staticRequests.some(request => request.path.startsWith(base) && request.path.includes(required)),
      `required subpath asset was not requested below ${base}: ${required}`)
  }
  assert(rpcCalls.some(call => call.path === `${base}rpc/` && call.method === 'common.server.version'),
    'server discovery RPC did not stay below the deployment subpath')
  assert(rpcCalls.some(call => call.path === `${base}${database}/session/login` && call.method === 'common.db.login'),
    'login RPC did not stay below the deployment subpath')
  assert(rpcCalls.some(call => call.path === `${base}${database}/rpc/` && call.method === 'model.res.user.get_preferences'),
    'database RPC did not stay below the deployment subpath')
}

export function writeReport(reportPath, report) {
  mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true })
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
}
