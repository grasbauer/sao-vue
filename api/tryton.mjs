import { Buffer } from 'node:buffer'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import process from 'node:process'
import { URL } from 'node:url'

function backendUrl(value = process.env.TRYTON_BACKEND_URL ?? 'https://demo8.2.tryton.org/') {
  const url = URL.parse(value)
  if (!url || !['http:', 'https:'].includes(url.protocol)
    || url.username || url.password || url.search || url.hash) return null
  url.pathname = url.pathname.replace(/\/+$/, '') + '/'
  return url
}

export function trytonRoute(pathname, databases = process.env.TRYTON_DATABASE) {
  if (pathname.trim() !== pathname) return null
  if (pathname === '/rpc' || pathname === '/rpc/') return { pathname: '/rpc/', method: 'POST' }
  const scoped = /^\/([^/]+)\/(rpc\/?|session\/login|session\/logout|bus)$/.exec(pathname)
  const urlExport = /^\/([^/]+)\/r\/base\/data\/([^/]+)$/.exec(pathname)
  const avatar = /^\/avatar\/([A-Za-z0-9_-]+={0,2})\/[0-9a-f]{32}$/i.exec(pathname)
  let database
  if (scoped) database = scoped[1]
  else if (urlExport) database = urlExport[1]
  else if (avatar) {
    const encoded = avatar[1]
    database = Buffer.from(encoded, 'base64url').toString('utf8')
    const canonical = Buffer.from(database).toString('base64url')
    if (encoded !== canonical && encoded !== canonical.padEnd(Math.ceil(canonical.length / 4) * 4, '=')) return null
  } else return null
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(database) || database.includes('..')) return null
  const allowed = (Array.isArray(databases) ? databases : (databases ?? '').split(','))
    .map(value => value.trim()).filter(Boolean)
  if (allowed.length && !allowed.includes(database)) return null
  if (scoped) {
    return { pathname: scoped[2] === 'rpc' ? pathname + '/' : pathname, method: 'POST', database }
  }
  if (urlExport) {
    const model = urlExport[2]
    if (!/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/.test(model)) return null
    return { pathname, method: 'GET', database }
  }
  return { pathname, method: 'GET', database }
}

export default async function handler(incoming, outgoing) {
  return proxy(incoming, outgoing)
}

/** @param {{backend?: string, databases?: string | string[], agent?: import('node:http').Agent}} [options] */
export async function proxy(incoming, outgoing, session, options = {}) {
  outgoing.setHeader('Cache-Control', 'private, no-store')
  const url = URL.parse(incoming.url, 'http://localhost')
  if (!url) {
    outgoing.writeHead(400).end('Invalid request target')
    return
  }
  const route = incoming.query?.path ?? url.searchParams.get('path')
  const match = trytonRoute(typeof route === 'string' ? `/${route}` : incoming.url.split('?')[0], options.databases)
  if (!match) {
    outgoing.writeHead(404).end('Not found')
    return
  }
  const { pathname, method } = match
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

  const backend = backendUrl(options.backend)
  if (!backend) {
    outgoing.writeHead(502).end('Tryton backend unavailable')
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
    const target = new URL(pathname.slice(1), backend)
    for (const [name, value] of url.searchParams) {
      if (name !== 'path') target.searchParams.append(name, value)
    }
    const request = backend.protocol === 'https:' ? httpsRequest : httpRequest
    const upstream = request(target, { method, headers, ...(options.agent && { agent: options.agent }) }, response => {
      for (const name of ['content-type', 'content-disposition', 'set-cookie', 'retry-after', 'x-tryton-cache']) {
        if (name === 'set-cookie' && session) {
          session.update(response.headers[name])
          continue
        }
        if (response.headers[name] === undefined) continue
        if (name === 'set-cookie' && backend.pathname !== '/') {
          outgoing.setHeader(name, response.headers[name].map(cookie => cookie.replace(
            /(;\s*path=)([^;]*)/i, (attribute, prefix, path) => path.startsWith(backend.pathname)
              ? `${prefix}/${path.slice(backend.pathname.length)}`
              : path === backend.pathname.slice(0, -1) ? `${prefix}/` : attribute)))
        } else outgoing.setHeader(name, response.headers[name])
      }
      outgoing.writeHead(response.statusCode ?? 502)
      response.pipe(outgoing)
      response.once('end', resolve)
      response.once('error', () => { outgoing.destroy(); resolve() })
    })
    upstream.setTimeout(55_000, () => {
      // A serverless execution limit is normal idle completion for long polling.
      if (pathname.endsWith('/bus') && !outgoing.headersSent) outgoing.writeHead(204).end()
      upstream.destroy(new Error('Upstream timeout'))
    })
    upstream.once('error', () => {
      if (!outgoing.writableEnded) {
        if (!outgoing.headersSent) outgoing.writeHead(502).end('Tryton backend unavailable')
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
