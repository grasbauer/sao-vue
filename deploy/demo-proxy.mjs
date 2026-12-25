import { createServer } from 'node:http'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { pathToFileURL, URL } from 'node:url'
import { proxy } from '../api/tryton.mjs'

const routes = new Set(['/rpc/', '/demo8.2/rpc/', '/demo8.2/session/login',
  '/demo8.2/session/logout', '/demo8.2/bus'])
const allowedHeaders = new Set(['content-type', 'x-requested-with', 'x-sao-demo-session'])

// A single process on a host with stable egress keeps the official Tryton
// session cookie server-side. A tab-scoped bearer token avoids third-party
// cookies (which Safari and other browsers block between Pages and this host).
export function createDemoServer({ origin, ttl = 4 * 60 * 60 * 1000, maxSessions = 500 }) {
  const frontend = new URL(origin)
  if (frontend.protocol !== 'https:' || frontend.origin !== origin) {
    throw new Error('SAO_DEMO_ORIGIN must be an exact HTTPS origin, without a path')
  }
  const sessions = new Map()
  const sweep = () => {
    for (const [key, value] of sessions) if (value.expires <= Date.now()) sessions.delete(key)
  }
  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (incoming, outgoing) => {
    outgoing.setHeader('Cache-Control', 'private, no-store')
    outgoing.setHeader('Vary', 'Origin')
    outgoing.setHeader('X-Content-Type-Options', 'nosniff')
    let url
    try { url = new URL(incoming.url, 'http://localhost') }
    catch {
      outgoing.writeHead(400).end('Invalid request target')
      return
    }
    if (incoming.method === 'GET' && url.pathname === '/healthz') {
      outgoing.writeHead(200).end('ok')
      return
    }
    if (incoming.headers.origin !== origin) {
      outgoing.writeHead(403).end('Origin not allowed')
      return
    }
    outgoing.setHeader('Access-Control-Allow-Origin', origin)
    outgoing.setHeader('Access-Control-Expose-Headers', 'Retry-After, X-Tryton-Cache')
    if (url.pathname === '/rpc' || url.pathname === '/demo8.2/rpc') url.pathname += '/'
    if (url.search || !routes.has(url.pathname)) {
      outgoing.writeHead(404).end('Not found')
      return
    }
    incoming.url = url.pathname
    if (incoming.method === 'OPTIONS') {
      const headers = String(incoming.headers['access-control-request-headers'] ?? '')
        .toLowerCase().split(',').map(value => value.trim()).filter(Boolean)
      if (incoming.headers['access-control-request-method'] !== 'POST'
        || headers.some(header => !allowedHeaders.has(header))) {
        outgoing.writeHead(403).end('Preflight not allowed')
        return
      }
      outgoing.setHeader('Access-Control-Allow-Methods', 'POST')
      outgoing.setHeader('Access-Control-Allow-Headers', [...allowedHeaders].join(', '))
      outgoing.setHeader('Access-Control-Max-Age', '600')
      outgoing.writeHead(204).end()
      return
    }
    if (incoming.method !== 'POST') {
      outgoing.setHeader('Allow', 'POST, OPTIONS')
      outgoing.writeHead(405).end('Method not allowed')
      return
    }
    const token = incoming.headers['x-sao-demo-session']
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      outgoing.writeHead(400).end('Invalid demo session')
      return
    }
    if (incoming.headers['content-type']?.split(';')[0].trim() !== 'application/json'
      || incoming.headers['x-requested-with'] !== 'XMLHttpRequest') {
      outgoing.writeHead(415).end('JSON requests required')
      return
    }
    sweep()
    if (!sessions.has(token) && sessions.size >= maxSessions) {
      outgoing.setHeader('Retry-After', '60')
      outgoing.writeHead(503).end('Demo session capacity reached')
      return
    }
    try {
      const chunks = []
      let length = 0
      for await (const chunk of incoming) {
        length += chunk.length
        if (length > 2 * 1024 * 1024) {
          outgoing.writeHead(413).end('Request too large')
          return
        }
        chunks.push(chunk)
      }
      incoming.body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      if (!outgoing.destroyed) outgoing.writeHead(400).end('Invalid JSON')
      return
    }
    await proxy(incoming, outgoing, {
      cookie: sessions.get(token)?.cookie,
      update(cookies) {
        const cookie = (Array.isArray(cookies) ? cookies : [cookies])
          .find(value => value?.startsWith('tryton_session='))
        if (!cookie) return
        const pair = cookie.split(';')[0]
        if (pair === 'tryton_session=' || /;\s*Max-Age=0(?:;|$)/i.test(cookie)) sessions.delete(token)
        else if (sessions.has(token) || sessions.size < maxSessions) {
          sessions.set(token, { cookie: pair, expires: Date.now() + ttl })
        }
      },
    })
    if (url.pathname.endsWith('/session/logout')) sessions.delete(token)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createDemoServer({ origin: process.env.SAO_DEMO_ORIGIN })
  // Bind loopback by default; HTTPS termination belongs to Caddy/nginx.
  server.listen(Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1')
}
