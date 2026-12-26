import { request } from 'node:https'
import { createServer, request as httpRequest } from 'node:http'
import { PassThrough } from 'node:stream'
import { afterEach, expect, test, vi } from 'vitest'
import { createDemoServer } from '../../deploy/demo-proxy.mjs'

vi.mock('node:https', () => ({ request: vi.fn() }))
let server
let backendServer
const origin = 'https://grasbauer.github.io'
const token = 'a'.repeat(64)
const headers = { origin, 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest',
  'x-sao-demo-session': token }

afterEach(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  if (backendServer) await new Promise(resolve => backendServer.close(resolve))
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

async function serve(options) {
  server = createDemoServer({ origin, ...options })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

function upstream(calls) {
  request.mockImplementation((target, options, receive) => {
    const stream = new PassThrough()
    stream.setTimeout = vi.fn()
    stream.resume()
    stream.on('finish', () => {
      calls.push({ target: target.href, ...options })
      const response = new PassThrough()
      response.statusCode = 200
      response.headers = { 'content-type': 'application/json', 'x-tryton-cache': '30' }
      if (target.pathname.endsWith('/login')) response.headers['set-cookie'] = [
        'hosting=never-forward', 'tryton_session=upstream-secret; HttpOnly; Secure; Path=/demo8.2',
      ]
      receive(response)
      response.end('{"id":0,"result":true}')
    })
    return stream
  })
}

test('Pages proxy allows only its configured origin, POST preflights and fixed routes', async () => {
  const base = await serve()
  const options = { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST',
    'access-control-request-headers': 'Content-Type,X-Requested-With,X-Sao-Demo-Session' } }
  const preflight = await globalThis.fetch(`${base}/rpc`, options)
  expect(preflight.status).toBe(204)
  expect(preflight.headers.get('access-control-allow-origin')).toBe(origin)
  expect(preflight.headers.get('access-control-allow-credentials')).toBeNull()
  for (const badOrigin of ['', 'null', 'https://evil.example']) {
    expect((await globalThis.fetch(`${base}/rpc/`, { ...options, headers: { ...options.headers, origin: badOrigin } })).status).toBe(403)
  }
  expect((await globalThis.fetch(`${base}/rpc/`, { ...options,
    headers: { ...options.headers, 'access-control-request-headers': 'authorization' } })).status).toBe(403)
  for (const path of ['/admin', '/rpc/?path=https://evil.example', '/demo8.2/other']) {
    expect((await globalThis.fetch(`${base}${path}`, { method: 'POST', headers, body: '{}' })).status).toBe(404)
  }
  const traversalStatus = await new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port: server.address().port, method: 'POST',
      path: '/ignored/%2e%2e/rpc/', headers }, response => {
      response.resume()
      response.on('end', () => resolve(response.statusCode))
    })
    req.on('error', reject)
    req.end('{}')
  })
  expect(traversalStatus).toBe(404)
  expect(request).not.toHaveBeenCalled()
})

test('Pages sessions hide upstream cookies, isolate browsers and clear on logout', async () => {
  const calls = []
  upstream(calls)
  const base = await serve()
  const post = (path, session = token) => globalThis.fetch(`${base}${path}`, { method: 'POST', body: '{}',
    headers: { ...headers, 'x-sao-demo-session': session, cookie: 'tryton_session=attacker', authorization: 'Bearer private' } })
  const login = await post('/demo8.2/session/login')
  expect(login.headers.get('set-cookie')).toBeNull()
  expect(login.headers.get('access-control-allow-origin')).toBe(origin)
  expect(login.headers.get('cache-control')).toBe('private, no-store')
  await post('/demo8.2/rpc')
  await post('/demo8.2/bus')
  await post('/demo8.2/rpc/', 'b'.repeat(64))
  await post('/demo8.2/session/logout')
  await post('/demo8.2/rpc/')
  expect(calls.map(call => call.headers.cookie)).toEqual([undefined, 'tryton_session=upstream-secret',
    'tryton_session=upstream-secret', undefined, 'tryton_session=upstream-secret', undefined])
  for (const call of calls) {
    expect(call.target).toMatch(/^https:\/\/demo8\.2\.tryton\.org\//)
    expect(call.headers.authorization).toBeUndefined()
    expect(call.headers['x-sao-demo-session']).toBeUndefined()
  }
})

test('Pages proxy uses an HTTP backend from its environment and scopes sessions to each database', async () => {
  const calls = []
  backendServer = createServer((incoming, outgoing) => {
    calls.push({ path: incoming.url, cookie: incoming.headers.cookie })
    if (incoming.url.endsWith('/session/login')) outgoing.setHeader('Set-Cookie', 'tryton_session=one')
    outgoing.end('ok')
  })
  await new Promise(resolve => backendServer.listen(0, '127.0.0.1', resolve))
  vi.stubEnv('TRYTON_BACKEND_URL', `http://127.0.0.1:${backendServer.address().port}/tryton/`)
  vi.stubEnv('TRYTON_DATABASE', undefined)
  const base = await serve()
  const post = path => globalThis.fetch(`${base}${path}`, { method: 'POST', headers, body: '{}' })
  for (const path of ['/team.v2/session/login', '/team.v2/rpc', '/team-3_eu/bus', '/rpc']) {
    expect((await post(path)).status).toBe(200)
  }
  expect(calls).toEqual([
    { path: '/tryton/team.v2/session/login', cookie: undefined },
    { path: '/tryton/team.v2/rpc/', cookie: 'tryton_session=one' },
    { path: '/tryton/team-3_eu/bus', cookie: undefined },
    { path: '/tryton/rpc/', cookie: undefined },
  ])
})

test('Pages proxy options restrict RPC, session and bus requests to configured databases', async () => {
  const calls = []
  upstream(calls)
  vi.stubEnv('TRYTON_DATABASE', 'environment-db')
  const base = await serve({ backend: 'https://backend.example', databases: ' first_db, , second.db ' })
  const post = path => globalThis.fetch(`${base}${path}`, { method: 'POST', headers, body: '{}' })
  for (const path of ['/first_db/rpc', '/second.db/bus', '/second.db/session/logout', '/rpc/']) {
    expect((await post(path)).status).toBe(200)
  }
  for (const path of ['/environment-db/rpc/', '/other/session/login', '/first_db/other', '/first..db/bus']) {
    expect((await post(path)).status).toBe(404)
  }
  expect(calls.map(call => call.target)).toEqual([
    'https://backend.example/first_db/rpc/',
    'https://backend.example/second.db/bus',
    'https://backend.example/second.db/session/logout',
    'https://backend.example/rpc/',
  ])
})

test('Pages proxy expires server sessions and bounds their memory', async () => {
  const calls = []
  upstream(calls)
  const base = await serve({ ttl: 1000, maxSessions: 1 })
  const post = (path, session = token) => globalThis.fetch(`${base}${path}`, { method: 'POST', body: '{}',
    headers: { ...headers, 'x-sao-demo-session': session } })
  await post('/demo8.2/session/login')
  expect((await post('/demo8.2/session/login', 'b'.repeat(64))).status).toBe(503)
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + 2000)
  await post('/demo8.2/rpc/')
  expect(calls.at(-1).headers.cookie).toBeUndefined()
  expect((await post('/demo8.2/session/login', 'b'.repeat(64))).status).toBe(200)
})

test('Pages proxy rejects malformed sessions, non-JSON bodies and oversized input before upstream', async () => {
  const base = await serve()
  const malformedStatus = await new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port: server.address().port, path: 'http://[' }, response => {
      response.resume()
      response.on('end', () => resolve(response.statusCode))
    })
    req.on('error', reject)
    req.end()
  })
  expect(malformedStatus).toBe(400)
  expect((await globalThis.fetch(`${base}/healthz`)).status).toBe(200)
  const post = (body, extra = {}) => globalThis.fetch(`${base}/rpc/`, { method: 'POST', headers: { ...headers, ...extra }, body })
  expect((await post('{}', { 'x-sao-demo-session': 'invalid' })).status).toBe(400)
  expect((await post('{}', { 'content-type': 'text/plain' })).status).toBe(415)
  expect((await post('{')).status).toBe(400)
  expect((await post('x'.repeat(2 * 1024 * 1024 + 1))).status).toBe(413)
  expect(request).not.toHaveBeenCalled()
})
