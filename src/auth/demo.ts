/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Only the public-demo build uses a separate proxy. Normal installations keep
// their existing same-origin, HttpOnly-cookie transport.
export function demoConnection(pageUrl: string, storage: Storage,
  send: typeof fetch = globalThis.fetch.bind(globalThis)) {
  const configured = import.meta.env.VITE_TRYTON_DEMO_PROXY_URL
  if (!configured) return { baseUrl: new URL('.', pageUrl).href, send }
  const base = new URL(configured)
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash
    || base.pathname !== '/') throw new Error('The demo proxy must be an HTTPS origin')
  const key = `sao-demo-proxy:${base.origin}`
  let token = storage.getItem(key)
  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    token = Array.from(crypto.getRandomValues(new Uint8Array(32)),
      byte => byte.toString(16).padStart(2, '0')).join('')
    storage.setItem(key, token)
  }
  const sessionToken = token
  const proxyFetch: typeof fetch = (input, init) => {
    const target = new URL(input instanceof Request ? input.url : String(input), base)
    // Never send this bearer token to a backend-supplied bus or service host.
    if (target.origin !== base.origin) return Promise.reject(new Error('Unexpected demo proxy origin'))
    const headers = new Headers(input instanceof Request ? input.headers : undefined)
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value))
    headers.set('X-Sao-Demo-Session', sessionToken)
    headers.set('X-Requested-With', 'XMLHttpRequest')
    return send(input instanceof Request ? input : target,
      { ...init, credentials: 'omit', redirect: 'error', headers })
  }
  return { baseUrl: base.href, send: proxyFetch }
}
