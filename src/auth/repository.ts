/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { parseRpc, stringifyRpc } from '../protocol/codec'
import type { RpcObject } from '../protocol/codec'

export interface SessionIdentity {
  readonly database: string
  readonly login: string
  readonly userId: number
  readonly busUrlHost: string | null
  readonly loginService: string | null
}

export function isDatabase(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !/[/\\]/.test(value)
    && value !== '.' && value !== '..'
}

export function isUserId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function read<T>(storage: Storage, key: string, parse: (text: string) => T): T | null {
  try {
    const raw = storage.getItem(key)
    return raw === null ? null : parse(raw)
  } catch {
    return null
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype
    ? value as Record<string, unknown> : undefined
}

export class SessionRepository {
  constructor(private readonly local: Storage, private readonly tab: Storage) {}

  restore(database: string, login?: string): SessionIdentity | null {
    const value = record(read(this.local, `sao_session_${database}`, JSON.parse))
    if (!value || typeof value.login !== 'string' || !value.login
      || (login !== undefined && login !== value.login) || !isUserId(value.user_id)) return null
    return {
      database,
      login: value.login,
      userId: value.user_id,
      busUrlHost: typeof value.bus_url_host === 'string' ? value.bus_url_host : null,
      loginService: typeof value.login_service === 'string' ? value.login_service : null,
    }
  }

  save(session: SessionIdentity): void {
    this.local.setItem(`sao_session_${session.database}`, JSON.stringify({
      login: session.login,
      user_id: session.userId,
      bus_url_host: session.busUrlHost,
      login_service: session.loginService,
    }))
  }

  remove(database: string): void {
    this.local.removeItem(`sao_session_${database}`)
    this.tab.removeItem(`sao_context_${database}`)
  }

  context(database: string): RpcObject {
    return (record(read(this.tab, `sao_context_${database}`, parseRpc)) ?? {}) as RpcObject
  }

  saveContext(database: string, context: RpcObject): void {
    this.tab.setItem(`sao_context_${database}`, stringifyRpc(context))
  }

  device(database: string, login: string): string | null {
    const cookies = record(read(this.local, 'sao_device_cookies', JSON.parse))
    const users = record(cookies && Object.hasOwn(cookies, database) ? cookies[database] : undefined)
    const value = users && Object.hasOwn(users, login) ? users[login] : null
    return typeof value === 'string' ? value : null
  }

  saveDevice(database: string, login: string, cookie: string): void {
    const cookies = record(read(this.local, 'sao_device_cookies', JSON.parse))
    const users = record(cookies && Object.hasOwn(cookies, database) ? cookies[database] : undefined)
    this.local.setItem('sao_device_cookies', JSON.stringify({
      ...cookies, [database]: { ...users, [login]: cookie },
    }))
  }
}
