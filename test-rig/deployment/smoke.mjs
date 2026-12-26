/* global process */
import path from 'node:path'
import {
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

const staticRequests = []
const rpcCalls = []

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

function rpcResult(response, id, result) {
  sendJson(response, 200, { id, result })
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

function handleRequest(request, response, url) {
  if (request.method !== 'POST' || !(
    url.pathname === `${base}rpc/`
    || url.pathname === `${base}${database}/rpc/`
    || url.pathname === `${base}${database}/session/login`
  )) return false
  void readBody(request).then(body => handleRpc(url, body.toString('utf8'), response), error => {
    response.writeHead(400)
    response.end(String(error))
  })
  return true
}

function main() {
  return runBrowserSmoke({ dist, base, staticRequests, handleRequest }, async ({ browser, page, port, errors, failedRequests }) => {
    await page.goto(`http://127.0.0.1:${port}${base}`)
    await page.getByRole('textbox', { name: 'User name' }).fill('demo')
    await page.getByRole('button', { name: 'Login', exact: true }).click()
    const passwordDialog = page.getByRole('dialog', { name: 'Password?' })
    await passwordDialog.getByLabel('Password?').fill('smoke-password')
    await passwordDialog.getByLabel('Password?').press('Enter')
    await assertAuthenticatedUser(page, 'Smoke User', 5000, 'authenticated shell did not render the smoke user')
    await assertDeploymentPage(page, base, database)
    if (reportPath) {
      const screenshot = path.join(path.dirname(path.resolve(reportPath)), 'browser-smoke.png')
      await page.screenshot({ path: screenshot, fullPage: true })
    }
    assertDeploymentRequests({ base, database, errors, failedRequests, staticRequests, rpcCalls })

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
    if (reportPath) writeReport(reportPath, report)
    console.log(`Deployment browser smoke passed under ${base} with ${staticRequests.length} static requests and ${rpcCalls.length} RPC calls.`)
  })
}

main().catch(error => {
  if (reportPath) {
    writeReport(reportPath, {
      check: 'deployment-browser-smoke',
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      staticRequests,
      rpcCalls,
      finishedAt: new Date().toISOString(),
    })
  }
  console.error(error)
  process.exitCode = 1
})
