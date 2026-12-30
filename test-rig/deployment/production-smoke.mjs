/* global process */
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import path from 'node:path'
import { expect } from '@playwright/test'
import {
  assert,
  assertAuthenticatedUser,
  assertDeploymentPage,
  assertDeploymentRequests,
  normalizeBase,
  option,
  readBody,
  runBrowserSmoke,
  writeReport,
} from './smoke-harness.mjs'

const dist = path.resolve(option('--dist', 'dist'))
const base = normalizeBase(option('--base', '/sao/'))
const backend = new URL(option('--backend', 'http://127.0.0.1:8000'))
const database = option('--database', 'fixture')
const password = option('--password', 'sao-fixture-only')
const login = option('--login', 'demo')
const revision = option('--revision', 'unknown')
const reportPath = option('--report')
const basePrefix = base === '/' ? '' : base.slice(0, -1)

const staticRequests = []
const rpcCalls = []
const cookieRewrites = []
const proxiedRequests = []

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

function handleRequest(request, response, url) {
  if (!isBackendRequest(url.pathname)) return false
  proxyBackend(request, response, url).catch(error => {
    response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
    response.end(String(error))
  })
  return true
}

function main() {
  return runBrowserSmoke({ dist, base, staticRequests, handleRequest }, async ({ browser, page, port, errors, failedRequests }) => {
    await page.goto(`http://127.0.0.1:${port}${base}#${encodeURIComponent(database)}`)
    await page.getByRole('textbox', { name: 'User name' }).fill(login)
    await page.getByRole('button', { name: 'Login', exact: true }).click()
    const passwordDialog = page.getByRole('dialog')
    await passwordDialog.locator('input').fill(password)
    await passwordDialog.locator('input').press('Enter')
    await assertAuthenticatedUser(page, 'Sao Demo User', 10000,
      'authenticated shell did not render the fixture user from the pinned backend')
    const avatar = page.locator("details[data-kind='account'] > summary img:not([data-badge])")
    assert(await avatar.count() === 1, 'authenticated shell did not render the fixture user avatar')
    await avatar.waitFor({ state: 'visible' })
    await expect.poll(() => avatar.evaluate(image => image.complete && image.naturalWidth > 0), {
      message: 'fixture user avatar did not load through the deployment proxy',
    }).toBe(true)
    assert(proxiedRequests.some(request => request.path.startsWith(`${base}avatar/`) && request.status === 200),
      'fixture user avatar request did not stay below the deployment subpath')
    await assertDeploymentPage(page, base, encodeURIComponent(database))
    assertDeploymentRequests({ base, database: encodeURIComponent(database), errors, failedRequests, staticRequests, rpcCalls })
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
    if (reportPath) writeReport(reportPath, report)
    console.log(`Production backend smoke passed under ${base} against Tryton ${revision} with ${rpcCalls.length} RPC calls.`)
  })
}

main().catch(error => {
  if (reportPath) {
    writeReport(reportPath, {
      check: 'production-backend-smoke',
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      trytonRevision: revision,
      cookieRewrites,
      staticRequests,
      rpcCalls,
      proxiedRequests,
      finishedAt: new Date().toISOString(),
    })
  }
  console.error(error)
  process.exitCode = 1
})
