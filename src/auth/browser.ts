/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { isDatabase, isUserId } from './repository'
import type { SessionIdentity } from './repository'

export function databaseFromHash(hash: string): string | undefined {
  const segment = hash.replace(/^#!?/, '').split('/', 1)[0]
  try {
    const database = decodeURIComponent(segment)
    return isDatabase(database) ? database : undefined
  } catch {
    return undefined
  }
}

export function popupDisabled(window: Window): boolean {
  return window.location.protocol === 'http:' && window.location.hostname === 'localhost'
}

export function handleServiceCallback(window: Window): boolean {
  const url = new URL(window.location.href)
  const loginService = url.searchParams.get('login_service')
  if (loginService === null) return false
  const database = url.searchParams.get('database')
  const login = url.searchParams.get('login')
  const userId = Number(url.searchParams.get('user_id'))
  const busUrlHost = url.searchParams.get('bus_url_host') || null
  if (isDatabase(database) && login && isUserId(userId)
    && (!url.searchParams.has('renew') || Number(url.searchParams.get('renew')) === userId)
    && window.opener) {
    const identity: SessionIdentity = { database, login, userId, busUrlHost, loginService }
    window.opener.postMessage({ type: 'sao-auth-callback', identity }, url.origin)
    window.setTimeout(() => window.close(), 1000)
  } else {
    window.close()
  }
  return true
}

export function openServicePopup(window: Window, database: string, service: string, renew?: SessionIdentity) {
  if (popupDisabled(window) || !service.startsWith('/') || /[\\\\\r\n]/.test(service)) return Promise.resolve(null)
  const base = new URL('.', window.location.href)
  const next = new URL(window.location.pathname, base)
  next.searchParams.set('login_service', service)
  if (renew) next.searchParams.set('renew', String(renew.userId))
  const url = new URL(encodeURIComponent(database) + service, base)
  if (!url.pathname.startsWith(base.pathname + encodeURIComponent(database) + '/')) return Promise.resolve(null)
  url.searchParams.set('next', next.href)
  const popup = window.open(url.href, '_blank', 'popup=1')
  if (!popup) return Promise.resolve(null)
  return new Promise<SessionIdentity | null>(resolve => {
    let closed = false
    function finish(identity: SessionIdentity | null) {
      window.removeEventListener('message', onMessage)
      window.clearInterval(timer)
      resolve(identity)
    }
    function onMessage(event: MessageEvent) {
      if (event.origin !== base.origin || event.source !== popup || event.data?.type !== 'sao-auth-callback') return
      const value = event.data.identity as Partial<SessionIdentity> | undefined
      if (value?.database === database && value.loginService === service
        && typeof value.login === 'string' && value.login && isUserId(value.userId)
        && (value.busUrlHost === null || typeof value.busUrlHost === 'string')
        && (!renew || (value.userId === renew.userId && value.login === renew.login))) {
        const { login, userId, busUrlHost } = value
        popup?.close()
        finish({ database, login, userId, busUrlHost, loginService: service })
      }
    }
    window.addEventListener('message', onMessage)
    const timer = window.setInterval(() => {
      if (!popup.closed) return
      if (closed) finish(null)
      else closed = true
    }, 250)
  })
}
