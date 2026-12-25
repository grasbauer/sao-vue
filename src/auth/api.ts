/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { MemoryRpcCache } from '../protocol/cache'
import { stringifyRpc } from '../protocol/codec'
import type { RpcObject, RpcValue } from '../protocol/codec'
import { RpcError } from '../protocol/errors'
import { createRpcTransport, readRpcResponse, rpcRequestHeaders } from '../protocol/transport'
import type { RpcMutationHandlers } from '../protocol/transport'
import { isDatabase, isUserId } from './repository'

export const trytonSeries = import.meta.env.VITE_TRYTON_SERIES || '8.3'

export interface AuthService {
  readonly name: string
  readonly url: string
  readonly icon: string | null
}

export interface Challenge {
  readonly name: string
  readonly message: string
  readonly type: 'char' | 'password'
  readonly previousAnswerRejected: boolean
}

export type AskChallenge = (challenge: Challenge, resetPassword: () => Promise<void>) => Promise<string | null>

export function authStatus(error: unknown, status: number): boolean {
  if (!(error instanceof RpcError)) return false
  const { failure } = error
  return 'status' in failure ? failure.status === status
    : failure.kind === 'server' && failure.name.startsWith(String(status))
}

function invalidResponse(): never {
  throw new RpcError({ kind: 'invalid-response' })
}

export class AuthCancelled extends Error {}

export class AuthApi {
  constructor(
    private readonly baseUrl: string,
    private readonly send: typeof fetch = globalThis.fetch.bind(globalThis),
    private readonly mutations?: RpcMutationHandlers,
  ) {}

  private async post(path: string, body: RpcObject): Promise<Response> {
    let response: Response
    try {
      response = await this.send(new URL(path, this.baseUrl), {
        method: 'POST',
        credentials: 'same-origin',
        headers: rpcRequestHeaders,
        body: stringifyRpc(body),
      })
    } catch (cause) {
      throw new RpcError({ kind: 'network', cause })
    }
    if (!response.ok) {
      const { status, statusText } = response
      await response.body?.cancel()
      throw new RpcError({ kind: status === 401 ? 'unauthorized' : 'http', status, statusText })
    }
    return response
  }

  private async request(path: string, method: string, params: readonly RpcValue[]): Promise<RpcValue> {
    const response = await this.post(path, { id: 0, method, params })
    let json: string
    try {
      json = await response.text()
    } catch (cause) {
      throw new RpcError({ kind: 'network', cause })
    }
    return readRpcResponse(json, 0)
  }

  async serverVersion(): Promise<string> {
    const value = await this.request('rpc/#common.server.version', 'common.server.version', [])
    return typeof value === 'string' ? value : invalidResponse()
  }

  async databases(): Promise<string[]> {
    const value = await this.request('rpc/#common.db.list', 'common.db.list', [])
    if (value === null) return []
    return Array.isArray(value) && value.every(isDatabase) ? value : invalidResponse()
  }

  async services(): Promise<AuthService[]> {
    const value = await this.request('rpc/#common.authentication.services', 'common.authentication.services', [])
    if (!Array.isArray(value)) return invalidResponse()
    return value.map((service: unknown) => {
      if (!service || typeof service !== 'object' || !('name' in service) || !('url' in service)
        || typeof service.name !== 'string' || typeof service.url !== 'string'
        || !service.url.startsWith('/') || service.url.startsWith('//')) return invalidResponse()
      return { name: service.name, url: service.url,
        icon: 'icon' in service && typeof service.icon === 'string' ? service.icon : null }
    })
  }

  async login(database: string, login: string, device: string | null, language: string, ask: AskChallenge) {
    const path = encodeURIComponent(database)
    const reset = async () => {
      await this.request(`${path}/rpc/#common.db.reset_password`, 'common.db.reset_password', [login, language])
    }
    let params: RpcObject = {}
    let retried = false
    let previousAnswerRejected = false
    for (;;) {
      try {
        const result = await this.request(`${path}/session/login`, 'common.db.login',
          [login, { ...params, device_cookie: device }, language])
        if (!Array.isArray(result) || !isUserId(result[0])
          || (result[1] !== null && typeof result[1] !== 'string')) return invalidResponse()
        const busUrl = import.meta.env.VITE_TRYTON_DEMO_PROXY_URL || import.meta.env.VITE_TRYTON_BUS_URL
        return { userId: result[0], busUrlHost: result[1] && busUrl
          ? new URL(busUrl, this.baseUrl).href : result[1] }
      } catch (error) {
        if (authStatus(error, 401) && !retried) {
          retried = true
          previousAnswerRejected = Object.keys(params).length > 0
          params = {}
          continue
        }
        if (!(error instanceof RpcError) || error.failure.kind !== 'server'
          || error.failure.name !== 'LoginException') throw error
        const args = error.failure.details
        if (!Array.isArray(args)) return invalidResponse()
        const [name, message, type] = args
        if (typeof name !== 'string' || typeof message !== 'string'
          || (type !== 'char' && type !== 'password')) return invalidResponse()
        const answer = await ask({ name, message, type, previousAnswerRejected }, reset)
        if (answer === null) throw new AuthCancelled()
        params = { ...params, [name]: answer }
        retried = false
        previousAnswerRejected = false
      }
    }
  }

  async logout(database: string): Promise<void> {
    const response = await this.post(`${encodeURIComponent(database)}/session/logout`, {})
    await response.body?.cancel()
  }

  transport(database: string, context: () => RpcObject, cache: MemoryRpcCache) {
    return createRpcTransport({ database, context, cache, baseUrl: this.baseUrl, fetch: this.send, mutations: this.mutations })
  }
}
