import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { request } from 'node:https'
import { PassThrough } from 'node:stream'
import { afterEach, expect, test, vi } from 'vitest'
import handler from '../../api/tryton.mjs'

vi.mock('node:https', () => ({ request: vi.fn() }))
let server

afterEach(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

async function serve(prepare = () => {}) {
  server = createServer((incoming, outgoing) => { prepare(incoming); return handler(incoming, outgoing) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

test('malformed lazy JSON receives 400 without opening an upstream request', async () => {
  const base = await serve(incoming => Object.defineProperty(incoming, 'body', {
    get() { throw new SyntaxError('Invalid JSON') },
  }))
  const response = await globalThis.fetch(`${base}/api/tryton?path=rpc/`, { method: 'POST', body: '{' })
  expect(response.status).toBe(400)
  expect(request).not.toHaveBeenCalled()
})

test('public demo proxy refuses arbitrary destinations and non-POST requests', async () => {
  vi.stubEnv('TRYTON_DATABASE', ' , demo8.2, second_db, ')
  const base = await serve()
  for (const path of ['https://other.example/rpc/', 'other/rpc/', 'demo8.2/../admin']) {
    const response = await globalThis.fetch(`${base}/api/tryton?path=${encodeURIComponent(path)}`, { method: 'POST' })
    expect(response.status).toBe(404)
  }
  const response = await globalThis.fetch(`${base}/api/tryton?path=rpc/`)
  expect(response.status).toBe(405)
  expect(response.headers.get('allow')).toBe('POST')
  expect(request).not.toHaveBeenCalled()
})

test('Vercel proxy uses the configured HTTPS backend and base path with unrestricted databases', async () => {
  vi.stubEnv('TRYTON_BACKEND_URL', 'https://backend.example/tryton//')
  vi.stubEnv('TRYTON_DATABASE', '')
  request.mockImplementation((target, options, receive) => {
    const stream = new PassThrough()
    stream.setTimeout = vi.fn()
    stream.resume()
    stream.on('finish', () => {
      const response = new PassThrough()
      response.statusCode = 200
      response.headers = { 'set-cookie': ['tryton_session=example; Path=/tryton/accounts-2_eu.test; HttpOnly'] }
      receive(response)
      response.end('ok')
    })
    return stream
  })
  const base = await serve()
  const response = await globalThis.fetch(`${base}/api/tryton?path=accounts-2_eu.test/session/login&x=1`, { method: 'POST' })
  expect(response.status).toBe(200)
  expect(response.headers.get('set-cookie')).toBe('tryton_session=example; Path=/accounts-2_eu.test; HttpOnly')
  expect(request.mock.calls[0][0].href).toBe('https://backend.example/tryton/accounts-2_eu.test/session/login?x=1')
  expect(request.mock.calls[0][1].headers.origin).toBe('https://backend.example')
  for (const path of ['accounts..test/rpc/', 'accounts-2_eu.test/admin', 'ignored/%2e%2e/rpc/']) {
    expect((await globalThis.fetch(`${base}/api/tryton?path=${encodeURIComponent(path)}`, { method: 'POST' })).status).toBe(404)
  }
  expect(request).toHaveBeenCalledTimes(1)
  vi.stubEnv('TRYTON_DATABASE', '_accounts')
  const underscored = await globalThis.fetch(`${base}/api/tryton?path=_accounts/rpc/`, { method: 'POST' })
  expect(underscored.status).toBe(200)
  expect(request.mock.calls[1][0].href).toBe('https://backend.example/tryton/_accounts/rpc/')
})

test('Vercel proxy rejects unsupported and malformed backend URLs', async () => {
  const base = await serve()
  for (const backend of ['ftp://backend.example', 'not a URL']) {
    vi.stubEnv('TRYTON_BACKEND_URL', backend)
    const response = await globalThis.fetch(`${base}/api/tryton?path=rpc/`, { method: 'POST' })
    expect(response.status).toBe(502)
    expect(await response.text()).toBe('Tryton backend unavailable')
  }
  expect(request).not.toHaveBeenCalled()
})

test('public demo proxy refuses avatar path traversal before URL normalization', async () => {
  const base = await serve()
  for (const path of [
    'avatar/a/..\\..\\rpc',
    'avatar/a/%2e%2e/%2e%2e/rpc',
    'avatar/a/..%2f..%2frpc',
  ]) {
    const response = await globalThis.fetch(`${base}/api/tryton?path=${encodeURIComponent(path)}`)
    expect(response.status).toBe(404)
  }
  expect(request).not.toHaveBeenCalled()
})

test('public demo proxy forwards avatar images with GET', async () => {
  vi.stubEnv('TRYTON_DATABASE', 'demo8.2')
  const calls = []
  request.mockImplementation((target, options, receive) => {
    const stream = new PassThrough()
    stream.setTimeout = vi.fn()
    stream.on('finish', () => {
      calls.push({ target: target.href, ...options })
      const response = new PassThrough()
      response.statusCode = 200
      response.headers = { 'content-type': 'image/jpeg' }
      receive(response)
      response.end('jpeg')
    })
    return stream
  })
  const base = await serve()
  const path = encodeURIComponent('avatar/ZGVtbzguMg/2488241001c745378801089fab92183e')
  const rejected = await globalThis.fetch(`${base}/api/tryton?path=${path}`, { method: 'POST' })
  expect(rejected.status).toBe(405)
  expect(rejected.headers.get('allow')).toBe('GET')
  const response = await globalThis.fetch(`${base}/api/tryton?path=${path}&s=30`)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('image/jpeg')
  expect(await response.text()).toBe('jpeg')
  const other = 'avatar/b3RoZXI=/2488241001c745378801089fab92183e'
  expect((await globalThis.fetch(`${base}/api/tryton?path=${encodeURIComponent(other)}`)).status).toBe(404)
  expect(calls).toEqual([{ target: 'https://demo8.2.tryton.org/avatar/ZGVtbzguMg/2488241001c745378801089fab92183e?s=30', method: 'GET',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest',
      origin: 'https://demo8.2.tryton.org' } }])
})

test('Vercel routes URL exports to the Tryton proxy with GET', async () => {
  const vercel = JSON.parse(await readFile(new URL('../../vercel.json', import.meta.url), 'utf8'))
  expect(vercel.rewrites).toContainEqual({
    source: '/:db/r/base/data/:model',
    destination: '/api/tryton?path=:db/r/base/data/:model',
  })

  vi.stubEnv('TRYTON_DATABASE', 'demo8.2')
  const calls = []
  request.mockImplementation((target, options, receive) => {
    const stream = new PassThrough()
    stream.setTimeout = vi.fn()
    stream.on('finish', () => {
      calls.push({ target: target.href, ...options })
      const response = new PassThrough()
      response.statusCode = 200
      response.headers = {
        'content-type': 'text/csv',
        'content-disposition': 'attachment; filename="party.party.csv"',
      }
      receive(response)
      response.end('Name\r\nAlpha')
    })
    return stream
  })
  const base = await serve()
  const path = encodeURIComponent('demo8.2/r/base/data/party.party')
  const response = await globalThis.fetch(
    `${base}/api/tryton?path=${path}&d=${encodeURIComponent('[]')}&f=name`)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('text/csv')
  expect(response.headers.get('content-disposition')).toBe('attachment; filename="party.party.csv"')
  expect(await response.text()).toBe('Name\r\nAlpha')
  expect(calls).toEqual([{
    target: 'https://demo8.2.tryton.org/demo8.2/r/base/data/party.party?d=%5B%5D&f=name',
    method: 'GET',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest',
      origin: 'https://demo8.2.tryton.org' },
  }])

  for (const invalid of [
    'other/r/base/data/party.party',
    'demo8.2/r/base/data/party..party',
    'demo8.2/r/base/data/party/party',
  ]) {
    expect((await globalThis.fetch(`${base}/api/tryton?path=${encodeURIComponent(invalid)}`)).status).toBe(404)
  }
  expect((await globalThis.fetch(`${base}/api/tryton?path=${path}`, { method: 'POST' })).status).toBe(405)
  expect(request).toHaveBeenCalledTimes(1)
})

test('an idle bus poll ends normally instead of triggering client error backoff', async () => {
  request.mockImplementation(() => {
    const stream = new PassThrough()
    let timeout
    stream.setTimeout = vi.fn((_delay, callback) => { timeout = callback })
    stream.resume()
    stream.on('finish', () => timeout())
    return stream
  })
  const base = await serve()
  const response = await globalThis.fetch(`${base}/api/tryton?path=demo8.2/bus`, {
    method: 'POST', body: '{"channels":[]}',
  })
  expect(response.status).toBe(204)
})

test('public demo proxy preserves session cookies without disclosing hosting credentials', async () => {
  const calls = []
  request.mockImplementation((target, options, receive) => {
    const stream = new PassThrough()
    stream.setTimeout = vi.fn()
    let body = ''
    stream.on('data', chunk => { body += chunk })
    stream.on('finish', () => {
      calls.push({ target: target.href, ...options, body })
      const response = new PassThrough()
      response.statusCode = 200
      response.headers = { 'content-type': 'application/json',
        'set-cookie': ['tryton_session=test; HttpOnly; Secure; SameSite=Strict; Path=/demo8.2'] }
      receive(response)
      response.end('{"id":1,"result":true}')
    })
    return stream
  })
  const base = await serve()
  const body = '{"id":1,"method":"common.db.login","params":[]}'
  const response = await globalThis.fetch(`${base}/api/tryton?path=demo8.2/session/login`, {
    method: 'POST', body,
    headers: { cookie: 'hosting_session=private; tryton_session=demo-token; analytics=tracking',
      authorization: 'Bearer hosting-token', origin: 'https://client.example' },
  })
  expect(await response.json()).toEqual({ id: 1, result: true })
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(response.headers.get('set-cookie')).toContain('HttpOnly; Secure; SameSite=Strict; Path=/demo8.2')
  expect(calls).toEqual([{ target: 'https://demo8.2.tryton.org/demo8.2/session/login', method: 'POST', body,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest',
      origin: 'https://demo8.2.tryton.org', cookie: 'tryton_session=demo-token' } }])
})
