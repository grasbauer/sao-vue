import { request } from 'node:https'
import { request as httpRequest } from 'node:http'
import { PassThrough } from 'node:stream'
import { afterEach, expect, test, vi } from 'vitest'
import { createDemoServer } from '../../deploy/demo-proxy.mjs'

vi.mock('node:https', () => ({ request: vi.fn() }))
let server
const origin = 'https://grasbauer.github.io'
const token = 'a'.repeat(64)
const headers = { origin, 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest',
  'x-sao-demo-session': token }

afterEach(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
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
