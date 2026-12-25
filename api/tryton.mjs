import { request } from 'node:https'
import { URL } from 'node:url'

const backend = new URL('https://demo8.2.tryton.org/')
const paths = new Set([
  '/rpc/',
  '/demo8.2/rpc/',
  '/demo8.2/session/login',
  '/demo8.2/session/logout',
  '/demo8.2/bus',
])

function avatarPath(pathname) {
  return /^\/avatar\/[A-Za-z0-9_-]+\/[0-9a-f]{32}$/i.test(pathname)
}

// This is deliberately a proxy for the public Tryton demo, not an arbitrary URL proxy.
export default async function handler(incoming, outgoing) {
  return proxy(incoming, outgoing)
}

/** @param {import('node:https').Agent} [agent] */
export async function proxy(incoming, outgoing, session, agent) {
  const url = new URL(incoming.url, 'http://localhost')
  const route = incoming.query?.path ?? url.searchParams.get('path')
  const pathname = typeof route === 'string' ? `/${route}` : url.pathname
  outgoing.setHeader('Cache-Control', 'private, no-store')
  const avatar = avatarPath(pathname)
  if (!paths.has(pathname) && !avatar) {
    outgoing.writeHead(404).end('Not found')
    return
  }
  const method = avatar ? 'GET' : 'POST'
  if (incoming.method !== method) {
    outgoing.setHeader('Allow', method)
    outgoing.writeHead(405).end('Method not allowed')
    return
  }

  let body
  try {
    const parsed = incoming.body
    if (parsed !== undefined) body = typeof parsed === 'string' ? parsed : JSON.stringify(parsed)
  } catch {
    outgoing.writeHead(400).end('Invalid JSON')
    return
  }

  const headers = {
    'content-type': 'application/json',
    'x-requested-with': 'XMLHttpRequest',
    origin: backend.origin,
  }
  // Do not disclose hosting-provider cookies or authorization headers to Tryton.
  const cookie = (session ? session.cookie : incoming.headers.cookie)?.split(';')
    .map(value => value.trim()).filter(value => value.startsWith('tryton_session=')).join('; ')
  if (cookie) headers.cookie = cookie

  await new Promise(resolve => {
    const target = new URL(pathname, backend)
    for (const [name, value] of url.searchParams) {
      if (name !== 'path') target.searchParams.append(name, value)
    }
    const upstream = request(target, { method, headers, ...(agent && { agent }) }, response => {
      for (const name of ['content-type', 'set-cookie', 'retry-after', 'x-tryton-cache']) {
        if (name === 'set-cookie' && session) {
          session.update(response.headers[name])
          continue
        }
        if (response.headers[name] !== undefined) outgoing.setHeader(name, response.headers[name])
      }
      outgoing.writeHead(response.statusCode ?? 502)
      response.pipe(outgoing)
      response.once('end', resolve)
      response.once('error', () => { outgoing.destroy(); resolve() })
    })
    upstream.setTimeout(55_000, () => {
      // A serverless execution limit is normal idle completion for long polling.
      if (pathname === '/demo8.2/bus' && !outgoing.headersSent) outgoing.writeHead(204).end()
      upstream.destroy(new Error('Upstream timeout'))
    })
    upstream.once('error', () => {
      if (!outgoing.writableEnded) {
        if (!outgoing.headersSent) outgoing.writeHead(502).end('Tryton demo unavailable')
        else outgoing.destroy()
      }
      resolve()
    })
    incoming.once('aborted', () => upstream.destroy())
    outgoing.once('close', () => {
      if (!outgoing.writableFinished) upstream.destroy()
      resolve()
    })
    // Vercel parses JSON bodies; a plain Node server provides the request stream instead.
    if (body !== undefined) upstream.end(body)
    else incoming.pipe(upstream)
  })
}
