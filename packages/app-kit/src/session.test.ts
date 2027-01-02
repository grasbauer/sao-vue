// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import { RpcError } from '@sao-vue/sdk'
import type { DataSession, RpcValue } from '@sao-vue/sdk'
import { deviceCookie, errorText, isUnauthorized, saveDeviceCookie, useSession } from './index'

function fakeSession(handler?: () => RpcValue): DataSession {
  return {
    context: {},
    call: async () => handler?.() as RpcValue,
  }
}

describe('useSession', () => {
  it('marks login as required on unauthorized and clears it on success', async () => {
    const kit = useSession({
      database: 'demo8.2',
      session: fakeSession(() => {
        throw new RpcError({ kind: 'unauthorized', status: 401, statusText: 'Unauthorized' })
      }),
    })

    await expect(kit.guard(s => s.call({ method: 'x', params: [] }))).rejects.toThrow()
    expect(kit.loginRequired).toBe(true)

    kit.session = fakeSession(() => 'ok')
    await expect(kit.guard(s => s.call({ method: 'x', params: [] }))).resolves.toBe('ok')
    expect(kit.loginRequired).toBe(false)
  })

  it('passes through non-auth errors without prompting login', async () => {
    const kit = useSession({
      database: 'demo8.2',
      session: fakeSession(() => {
        throw new RpcError({ kind: 'server', name: 'UserError', details: null })
      }),
    })

    await expect(kit.guard(s => s.call({ method: 'x', params: [] }))).rejects.toThrow()
    expect(kit.loginRequired).toBe(false)
  })

  it('holds unauthorized calls while re-authenticating and retries after a new session', async () => {
    const kit = useSession({
      database: 'demo8.2',
      session: fakeSession(() => {
        throw new RpcError({ kind: 'unauthorized', status: 401, statusText: 'Unauthorized' })
      }),
    })
    kit.identity = { login: 'demo', userId: 1 }

    let calls = 0
    const pending = kit.guard(async s => {
      calls += 1
      return await s.call({ method: 'x', params: [] })
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(kit.loginRequired).toBe(true)

    kit.session = fakeSession(() => 'ok')
    await expect(pending).resolves.toBe('ok')
    expect(calls).toBe(2)
    expect(kit.loginRequired).toBe(false)
  })

  it('rejects held calls when switching users', async () => {
    const kit = useSession({
      database: 'demo8.2',
      session: fakeSession(() => {
        throw new RpcError({ kind: 'unauthorized', status: 401, statusText: 'Unauthorized' })
      }),
    })
    kit.identity = { login: 'demo', userId: 1 }

    const pending = kit.guard(s => s.call({ method: 'x', params: [] }))
    await Promise.resolve()
    await Promise.resolve()
    expect(kit.loginRequired).toBe(true)

    kit.switchUser()
    await expect(pending).rejects.toThrow(RpcError)
    expect(kit.identity).toBeNull()
    expect(kit.loginRequired).toBe(true)
  })

  it('renews the session through a service popup', async () => {
    const kit = useSession({
      database: 'demo8.2',
      fetch: (async () => ({
        ok: true,
        headers: { get: () => null },
        text: async () => JSON.stringify({ id: 0, result: {} }),
      })) as unknown as typeof fetch,
      session: fakeSession(),
      openPopup: async () => ({
        database: 'demo8.2', login: 'demo', userId: 7,
        busUrlHost: null, loginService: 'oidc',
      }),
    })
    kit.identity = { login: 'demo', userId: 7, service: 'oidc' }
    kit.loginRequired = true

    await expect(kit.renewService()).resolves.toBe(true)
    expect(kit.loginRequired).toBe(false)
    expect(kit.identity).toEqual({ login: 'demo', userId: 7, service: 'oidc' })
  })
})

describe('device cookie store', () => {
  it('round-trips cookies per database and login', () => {
    expect(deviceCookie('demo8.2', 'demo')).toBeNull()
    saveDeviceCookie('demo8.2', 'demo', 'cookie-1')
    saveDeviceCookie('demo8.2', 'admin', 'cookie-2')
    expect(deviceCookie('demo8.2', 'demo')).toBe('cookie-1')
    expect(deviceCookie('demo8.2', 'admin')).toBe('cookie-2')
    expect(deviceCookie('other', 'demo')).toBeNull()
  })
})

describe('error helpers', () => {
  it('maps failures to text', () => {
    expect(isUnauthorized(new RpcError({ kind: 'unauthorized', status: 401, statusText: 'Unauthorized' }))).toBe(true)
    expect(isUnauthorized(new Error('x'))).toBe(false)
    expect(errorText(new RpcError({ kind: 'unauthorized', status: 401, statusText: 'Unauthorized' }))).toBe('unauthorized')
    expect(errorText(new Error('boom'))).toBe('boom')
  })
})
