/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/session.js; see COPYRIGHT and LICENSE.
import { stringifyRpc } from './protocol/codec'
import type { RpcObject, RpcValue } from './protocol/codec'
import { RpcError } from './protocol/errors'
import { createRpcTransport, readRpcResponse, rpcRequestHeaders } from './protocol/transport'
import type { RpcMutationHandlers, RpcRequest, RpcTransport } from './protocol/transport'
import type { RpcCache } from './protocol/cache'
import type { DataSession } from './data/types'
import { Model } from './data/model'

export interface LoginChallenge {
  readonly name: string
  readonly message: string
  readonly type: 'char' | 'password'
  readonly previousAnswerRejected: boolean
}

export type AskChallenge = (challenge: LoginChallenge) => Promise<string | null>

export class LoginCancelled extends Error {}

export interface SessionOptions {
  readonly database: string
  readonly baseUrl?: string
  readonly context?: RpcObject
  readonly fetch?: typeof fetch
  readonly cache?: RpcCache
  readonly mutations?: RpcMutationHandlers
}

export class Session implements DataSession {
  context: RpcObject
  locale?: RpcObject
  readonly database: string
  userId: number | null = null
  readonly #transport: RpcTransport
  readonly #models = new Map<string, Model>()

  constructor(options: SessionOptions) {
    this.database = options.database
    this.context = options.context ?? {}
    this.#transport = createRpcTransport({
      baseUrl: options.baseUrl,
      database: options.database,
      fetch: options.fetch,
      cache: options.cache,
      mutations: options.mutations,
      context: () => this.context,
    })
  }

  call(request: RpcRequest): Promise<RpcValue> {
    return this.#transport.call(request)
  }

  getModel(name: string): Model {
    let model = this.#models.get(name)
    if (!model) {
      model = new Model(name, this)
      this.#models.set(name, model)
    }
    return model
  }

  async getPreferences(language = 'en'): Promise<void> {
    const result = await this.call({
      method: 'model.res.user.get_preferences', params: [true], context: {},
    })
    if (result === null || typeof result !== 'object' || Array.isArray(result)
      || Object.getPrototypeOf(result) !== Object.prototype) {
      throw new RpcError({ kind: 'invalid-response' })
    }
    const locale = (result as RpcObject).locale
    this.locale = locale !== null && typeof locale === 'object' && !Array.isArray(locale)
      ? locale as RpcObject : undefined
    const context = Object.fromEntries(Object.entries(result)
      .filter(([key]) => key !== 'locale' && key !== 'client' && !key.endsWith('.rec_name')))
    if (typeof context.language !== 'string' || !context.language) context.language = language
    this.context = { ...context, ...this.context }
  }
}

export function createSession(options: SessionOptions): Session {
  return new Session(options)
}

export interface LoginOptions extends SessionOptions {
  readonly login: string
  readonly password?: string
  readonly language?: string
  readonly device?: string
  readonly ask?: AskChallenge
}

export interface AuthService {
  readonly name: string
  readonly url: string
  readonly icon: string | null
}

export interface ServiceIdentity {
  readonly database: string
  readonly login: string
  readonly userId: number
  readonly busUrlHost: string | null
  readonly loginService: string
}

async function postRpc(url: string, method: string, params: readonly RpcValue[],
  send: typeof fetch): Promise<RpcValue> {
  let response: Response
  try {
    response = await send(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: rpcRequestHeaders,
      body: stringifyRpc({ id: 0, method, params }),
    })
  } catch (cause) {
    throw new RpcError({ kind: 'network', cause })
  }
  if (!response.ok) {
    const { status, statusText } = response
    await response.body?.cancel()
    throw new RpcError({ kind: status === 401 ? 'unauthorized' : 'http', status, statusText })
  }
  let json: string
  try {
    json = await response.text()
  } catch (cause) {
    throw new RpcError({ kind: 'network', cause })
  }
  return readRpcResponse(json, 0)
}

export async function authenticationServices(options: Pick<SessionOptions, 'baseUrl' | 'fetch'>): Promise<AuthService[]> {
  const send = options.fetch ?? globalThis.fetch.bind(globalThis)
  const base = (options.baseUrl ?? '.').replace(/\/$/, '')
  const value = await postRpc(`${base}/rpc/#common.authentication.services`,
    'common.authentication.services', [], send)
  if (!Array.isArray(value)) throw new RpcError({ kind: 'invalid-response' })
  const services: AuthService[] = []
  for (const service of value) {
    if (service === null || typeof service !== 'object' || Array.isArray(service)
      || !('name' in service) || !('url' in service)
      || typeof service.name !== 'string' || typeof service.url !== 'string'
      || !service.url.startsWith('/') || service.url.startsWith('//')) {
      throw new RpcError({ kind: 'invalid-response' })
    }
    services.push({ name: service.name, url: service.url,
      icon: 'icon' in service && typeof service.icon === 'string' ? service.icon : null })
  }
  return services
}

export function serviceLoginUrl(options: {
  readonly database: string
  readonly service: string
  readonly next: string
  readonly renew?: number
  readonly baseUrl?: string
}): string | null {
  if (!options.service.startsWith('/') || options.service.startsWith('//')
    || /[\\\r\n]/.test(options.service)) return null
  const base = new URL(options.baseUrl ?? '.', globalThis.location?.href ?? 'http://localhost/')
  const next = new URL(options.next, base)
  next.searchParams.set('login_service', options.service)
  if (options.renew !== undefined) next.searchParams.set('renew', String(options.renew))
  const url = new URL(`${encodeURIComponent(options.database)}${options.service}`, base)
  if (!url.pathname.startsWith(`${base.pathname}${encodeURIComponent(options.database)}/`)) return null
  url.searchParams.set('next', next.href)
  return url.href
}

export function parseServiceCallback(url: string | URL): ServiceIdentity | null {
  const parsed = url instanceof URL ? url
    : new URL(url, globalThis.location?.href ?? 'http://localhost/')
  const loginService = parsed.searchParams.get('login_service')
  const database = parsed.searchParams.get('database')
  const login = parsed.searchParams.get('login')
  const userId = Number(parsed.searchParams.get('user_id'))
  if (loginService === null || !database || /[/\\]/.test(database) || !login
    || !Number.isSafeInteger(userId) || userId <= 0) return null
  if (parsed.searchParams.has('renew') && Number(parsed.searchParams.get('renew')) !== userId) return null
  return { database, login, userId, loginService,
    busUrlHost: parsed.searchParams.get('bus_url_host') || null }
}

export function popupDisabled(window: Window): boolean {
  return window.location.protocol === 'http:' && window.location.hostname === 'localhost'
}

export function handleServiceCallback(window: Window): boolean {
  const parsed = new URL(window.location.href)
  if (!parsed.searchParams.has('login_service')) return false
  const identity = parseServiceCallback(parsed)
  if (identity !== null && window.opener) {
    window.opener.postMessage({ type: 'sao-auth-callback', identity }, parsed.origin)
    window.setTimeout(() => window.close(), 1000)
  } else {
    window.close()
  }
  return true
}

export function openServicePopup(window: Window, options: {
  readonly database: string
  readonly service: string
  readonly renew?: ServiceIdentity
  readonly next?: string
  readonly baseUrl?: string
}): Promise<ServiceIdentity | null> {
  if (popupDisabled(window)) return Promise.resolve(null)
  const base = new URL(options.baseUrl ?? '.', window.location.href)
  const url = serviceLoginUrl({
    database: options.database, service: options.service,
    next: options.next ?? new URL(window.location.pathname, base).href,
    renew: options.renew?.userId, baseUrl: options.baseUrl,
  })
  if (url === null) return Promise.resolve(null)
  const popup = window.open(url, '_blank', 'popup=1')
  if (!popup) return Promise.resolve(null)
  return new Promise<ServiceIdentity | null>(resolve => {
    let closed = false
    const finish = (identity: ServiceIdentity | null) => {
      window.removeEventListener('message', onMessage)
      window.clearInterval(timer)
      resolve(identity)
    }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== base.origin || event.source !== popup
        || event.data?.type !== 'sao-auth-callback') return
      const identity = event.data.identity as ServiceIdentity | undefined
      if (identity?.database === options.database && identity.loginService === options.service
        && typeof identity.login === 'string' && identity.login
        && Number.isSafeInteger(identity.userId) && identity.userId > 0
        && (identity.busUrlHost === null || typeof identity.busUrlHost === 'string')
        && (!options.renew || (identity.userId === options.renew.userId
          && identity.login === options.renew.login))) {
        popup.close()
        finish({ database: options.database, login: identity.login, userId: identity.userId,
          busUrlHost: identity.busUrlHost, loginService: options.service })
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

export async function serviceSession(identity: ServiceIdentity,
  options: Omit<SessionOptions, 'database'> & { readonly language?: string } = {}): Promise<Session> {
  const session = createSession({ ...options, database: identity.database })
  session.userId = identity.userId
  await session.getPreferences(options.language)
  return session
}

export async function login(options: LoginOptions): Promise<Session> {
  const send = options.fetch ?? globalThis.fetch.bind(globalThis)
  const base = (options.baseUrl ?? '.').replace(/\/$/, '')
  const language = options.language ?? 'en'
  const database = encodeURIComponent(options.database)

  let answers: RpcObject = {}
  const answered = new Set<string>()
  for (;;) {
    let response: Response
    try {
      response = await send(`${base}/${database}/session/login`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: rpcRequestHeaders,
        body: stringifyRpc({
          id: 0, method: 'common.db.login',
          params: [options.login, { ...answers, device_cookie: options.device ?? null }, language],
        }),
      })
    } catch (cause) {
      throw new RpcError({ kind: 'network', cause })
    }
    if (!response.ok) {
      const { status, statusText } = response
      await response.body?.cancel()
      throw new RpcError({ kind: status === 401 ? 'unauthorized' : 'http', status, statusText })
    }
    let json: string
    try {
      json = await response.text()
    } catch (cause) {
      throw new RpcError({ kind: 'network', cause })
    }
    try {
      const result = readRpcResponse(json, 0)
      if (!Array.isArray(result) || typeof result[0] !== 'number') {
        throw new RpcError({ kind: 'invalid-response' })
      }
      const session = createSession(options)
      session.userId = result[0]
      await session.getPreferences(language)
      return session
    } catch (error) {
      if (!(error instanceof RpcError) || error.failure.kind !== 'server'
        || error.failure.name !== 'LoginException') throw error
      const details = error.failure.details
      if (!Array.isArray(details)) throw new RpcError({ kind: 'invalid-response' })
      const [name, message, type] = details
      if (typeof name !== 'string' || typeof message !== 'string'
        || (type !== 'char' && type !== 'password')) throw new RpcError({ kind: 'invalid-response' })
      const previousAnswerRejected = answered.has(name)
      const answer = name === 'password' && options.password !== undefined && !previousAnswerRejected
        ? options.password
        : await options.ask?.({ name, message, type, previousAnswerRejected }) ?? null
      if (answer === null) throw new LoginCancelled()
      answers = { ...answers, [name]: answer }
      answered.add(name)
    }
  }
}
