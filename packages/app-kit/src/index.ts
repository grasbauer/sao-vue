import { reactive, shallowRef, watch } from 'vue'
import { createSession, login, openServicePopup, RpcError, serviceSession } from '@sao-vue/sdk'
import type { DataSession } from '@sao-vue/sdk'

export { default as SaoAuthGate } from './SaoAuthGate.vue'

const DEVICE_KEY = 'sao_device_cookies'

function deviceCookies(): Record<string, Record<string, string>> {
  try {
    const raw = globalThis.localStorage?.getItem(DEVICE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, Record<string, string>>
      : {}
  } catch {
    return {}
  }
}

export function deviceCookie(database: string, login: string): string | null {
  const value = deviceCookies()[database]?.[login]
  return typeof value === 'string' ? value : null
}

export function saveDeviceCookie(database: string, login: string, cookie: string): void {
  const cookies = deviceCookies()
  try {
    globalThis.localStorage?.setItem(DEVICE_KEY, JSON.stringify({
      ...cookies, [database]: { ...cookies[database], [login]: cookie },
    }))
  } catch { /* storage unavailable */ }
}

export function isUnauthorized(cause: unknown): boolean {
  return cause instanceof RpcError && cause.failure.kind === 'unauthorized'
}

export function errorText(cause: unknown): string {
  return cause instanceof RpcError ? cause.failure.kind
    : cause instanceof Error ? cause.message : String(cause)
}

export interface SessionIdentity {
  readonly login: string
  readonly userId: number | null
  readonly service?: string
}

export interface SessionKitOptions {
  readonly database: string
  readonly baseUrl?: string
  readonly language?: string
  readonly fetch?: typeof fetch
  readonly session?: DataSession
  readonly openPopup?: typeof openServicePopup
}

export function useSession(options: SessionKitOptions) {
  const session = shallowRef<DataSession>(options.session ?? createSession({
    baseUrl: options.baseUrl,
    database: options.database,
    fetch: options.fetch,
  }))
  const identity = shallowRef<SessionIdentity | null>(null)
  const loginRequired = shallowRef(false)
  const loginBusy = shallowRef(false)
  const loginError = shallowRef('')

  let renewal: Promise<boolean> | null = null
  let settleRenewal: ((ok: boolean) => void) | null = null

  function awaitRenewal(): Promise<boolean> {
    renewal ??= new Promise<boolean>(resolve => {
      settleRenewal = resolve
    })
    return renewal
  }

  function finishRenewal(ok: boolean): void {
    settleRenewal?.(ok)
    renewal = null
    settleRenewal = null
  }

  watch(session, () => {
    if (renewal === null) return
    loginRequired.value = false
    finishRenewal(true)
  })

  async function renewDevice(name: string, previous: string | null): Promise<void> {
    const cookie = await session.value.call({
      method: 'model.res.user.device.renew',
      params: [previous],
    }).catch(() => null)
    if (typeof cookie === 'string') saveDeviceCookie(options.database, name, cookie)
  }

  async function signIn(name: string, password: string): Promise<boolean> {
    loginBusy.value = true
    loginError.value = ''
    try {
      const device = deviceCookie(options.database, name)
      const s = await login({
        baseUrl: options.baseUrl,
        database: options.database,
        login: name,
        password,
        language: options.language ?? 'de',
        device: device ?? undefined,
        fetch: options.fetch,
      })
      identity.value = { login: name, userId: s.userId }
      session.value = s
      loginRequired.value = false
      await renewDevice(name, device)
      return true
    } catch (cause) {
      loginError.value = errorText(cause)
      return false
    } finally {
      loginBusy.value = false
    }
  }

  async function renewService(): Promise<boolean> {
    const id = identity.value
    const host = (globalThis as { window?: Window }).window
    if (!id?.service || !host) return false
    loginBusy.value = true
    loginError.value = ''
    try {
      const opened = await (options.openPopup ?? openServicePopup)(host, {
        database: options.database,
        service: id.service,
        baseUrl: options.baseUrl,
        ...(id.userId === null ? {} : {
          renew: { database: options.database, login: id.login, userId: id.userId,
            busUrlHost: null, loginService: id.service },
        }),
      })
      if (opened === null) return false
      session.value = await serviceSession(opened, {
        baseUrl: options.baseUrl,
        language: options.language ?? 'de',
        fetch: options.fetch,
      })
      identity.value = { login: opened.login, userId: opened.userId, service: opened.loginService }
      loginRequired.value = false
      return true
    } catch (cause) {
      loginError.value = errorText(cause)
      return false
    } finally {
      loginBusy.value = false
    }
  }

  function switchUser(): void {
    identity.value = null
    finishRenewal(false)
    loginRequired.value = true
  }

  async function guard<T>(run: (session: DataSession) => Promise<T>): Promise<T> {
    try {
      const result = await run(session.value)
      loginRequired.value = false
      return result
    } catch (cause) {
      if (!isUnauthorized(cause)) throw cause
      loginRequired.value = true
      if (identity.value === null || !(await awaitRenewal())) throw cause
      return await run(session.value)
    }
  }

  return reactive({ session, identity, loginRequired, loginBusy, loginError,
    signIn, renewService, switchUser, guard })
}

export type SessionKit = ReturnType<typeof useSession>
