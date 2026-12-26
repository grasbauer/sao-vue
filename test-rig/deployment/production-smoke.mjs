/* global process, Buffer, document, window, getComputedStyle */
import { createServer } from 'node:http'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { argv } from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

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
const backend = new URL(option('--backend', 'http://127.0.0.1:8000'))
const database = option('--database', 'fixture')
const password = option('--password', 'sao-fixture-only')
const login = option('--login', 'demo')
const revision = option('--revision', 'unknown')
const reportPath = option('--report')
const basePrefix = base === '/' ? '' : base.slice(0, -1)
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
const cookieRewrites = []
const proxiedRequests = []

async function readBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks)
}

function rewriteCookie(cookie) {
  if (!basePrefix) return cookie
  return cookie.replace(/;\s*path=([^;]+)/i, (match, cookiePath) => {
    const original = cookiePath.trim()
    const rewritten = original === '/' ? `${basePrefix}/` : `${basePrefix}${original}`
    return `; Path=${rewritten}`
  })
}

function recordCookieRewrite(backendCookies, rewrittenCookies) {
  for (let index = 0; index < backendCookies.length; index += 1) {
    if (backendCookies[index] === rewrittenCookies[index]) continue
    const pathOf = cookie => /;\s*path=([^;]+)/i.exec(cookie)?.[1]?.trim() ?? ''
    cookieRewrites.push({
      backendPath: pathOf(backendCookies[index]),
      deployedPath: pathOf(rewrittenCookies[index]),
    })
  }
}

function isBackendRequest(pathname) {
  const encodedDatabase = encodeURIComponent(database)
  return pathname.startsWith(`${base}rpc/`)
    || pathname.startsWith(`${base}avatar/`)
    || pathname.startsWith(`${base}${encodedDatabase}/`)
}

async function proxyBackend(request, response, url) {
  const body = await readBody(request)
  if (body.length) {
    try {
      const call = JSON.parse(body.toString('utf8'))
      if (typeof call.method === 'string') rpcCalls.push({ path: url.pathname, method: call.method })
    } catch {
      // Non-RPC backend endpoints, such as authentication service callbacks, are proxied unchanged.
    }
  }
  const stripped = basePrefix ? url.pathname.slice(basePrefix.length) : url.pathname
  const target = new URL(backend.href)
  target.pathname = `${backend.pathname.replace(/\/$/, '')}${stripped}`
  target.search = url.search
  const headers = { ...request.headers }
  const transport = target.protocol === 'https:' ? httpsRequest : httpRequest
  await new Promise(resolve => {
    const backendRequest = transport(target, { method: request.method, headers }, backendResponse => {
      const responseHeaders = { ...backendResponse.headers }
      if (Array.isArray(responseHeaders['set-cookie'])) {
        const backendCookies = responseHeaders['set-cookie']
        const rewritten = backendCookies.map(rewriteCookie)
        recordCookieRewrite(backendCookies, rewritten)
        responseHeaders['set-cookie'] = rewritten
      }
      proxiedRequests.push({ path: url.pathname, status: backendResponse.statusCode ?? 0 })
      response.writeHead(backendResponse.statusCode ?? 502, responseHeaders)
      backendResponse.pipe(response)
      backendResponse.on('end', resolve)
    })
    backendRequest.on('error', error => {
      response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
      response.end(`backend unavailable: ${error.message}`)
      resolve()
    })
    backendRequest.end(body)
  })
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
    if (isBackendRequest(url.pathname)) {
      proxyBackend(request, response, url).catch(error => {
        response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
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

    await page.goto(`http://127.0.0.1:${port}${base}#${encodeURIComponent(database)}`)
    await page.getByRole('textbox', { name: 'User name' }).fill(login)
    await page.getByRole('button', { name: 'Login', exact: true }).click()
    const passwordDialog = page.getByRole('dialog')
    await passwordDialog.locator('input').fill(password)
    await passwordDialog.locator('input').press('Enter')
    await page.locator('.sao-user-menu__summary').waitFor({ state: 'visible' })
    await page.waitForFunction(
      () => document.querySelector('.sao-user-menu__summary')?.textContent?.includes('Sao Demo User'),
      undefined,
      { timeout: 10000 },
    ).catch(() => {})
    assert((await page.locator('.sao-user-menu__summary').textContent())?.includes('Sao Demo User'),
      'authenticated shell did not render the fixture user from the pinned backend')
    const avatar = page.locator('img.sao-user-menu__avatar')
    assert(await avatar.count() === 1, 'authenticated shell did not render the fixture user avatar')
    await avatar.waitFor({ state: 'visible' })
    await expect.poll(() => avatar.evaluate(image => image.complete && image.naturalWidth > 0), {
      message: 'fixture user avatar did not load through the deployment proxy',
    }).toBe(true)
    assert(proxiedRequests.some(request => request.path.startsWith(`${base}avatar/`) && request.status === 200),
      'fixture user avatar request did not stay below the deployment subpath')
    assert((await page.locator('html').getAttribute('lang')) === 'en', 'document language was not applied')
    assert((await page.locator('html').getAttribute('dir')) === 'ltr', 'document direction was not applied')
    assert(await page.evaluate(() => window.customScriptLoaded) === true, 'custom.js deployment hook did not execute')
    assert(await page.evaluate(() => getComputedStyle(document.body).marginTop) === '7px', 'custom.css deployment hook did not apply')
    assert(page.url().includes(`${base}#${encodeURIComponent(database)}`),
      `database hash was not preserved under ${base}: ${page.url()}`)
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
    assert(rpcCalls.some(call => call.path === `${base}${encodeURIComponent(database)}/session/login` && call.method === 'common.db.login'),
      'login RPC did not stay below the deployment subpath')
    assert(rpcCalls.some(call => call.path === `${base}${encodeURIComponent(database)}/rpc/` && call.method === 'model.res.user.get_preferences'),
      'database RPC did not stay below the deployment subpath')
    assert(cookieRewrites.some(entry => entry.backendPath === `/${database}` && entry.deployedPath === `${basePrefix}/${database}`),
      'session cookie path was not rewritten for the deployment subpath')
    assert(proxiedRequests.every(request => request.status < 500), 'pinned backend returned a server error')

    const report = {
      check: 'production-backend-smoke',
      status: 'passed',
      base,
      backend: backend.origin,
      trytonRevision: revision,
      database,
      browser: 'chromium',
      browserVersion: browser.version(),
      authenticatedUser: 'Sao Demo User',
      cookieRewrites,
      staticRequests,
      rpcCalls,
      proxiedRequests,
      finishedAt: new Date().toISOString(),
    }
    if (reportPath) {
      mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true })
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
    }
    console.log(`Production backend smoke passed under ${base} against Tryton ${revision} with ${rpcCalls.length} RPC calls.`)
  } finally {
    await browser?.close().catch(() => {})
    await new Promise(resolve => server.close(resolve))
  }
}

main().catch(error => {
  if (reportPath) {
    mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true })
    writeFileSync(reportPath, `${JSON.stringify({
      check: 'production-backend-smoke',
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      trytonRevision: revision,
      cookieRewrites,
      staticRequests,
      rpcCalls,
      proxiedRequests,
      finishedAt: new Date().toISOString(),
    }, null, 2)}\n`)
  }
  console.error(error)
  process.exitCode = 1
})
