// @vitest-environment jsdom

import { expect, test, vi } from 'vitest'
import { BusService } from '@sao-vue/sdk'
import { AuthApi } from './api'
import { SessionRepository } from './repository'
import { SessionController } from './session'

test('concurrent unauthorized RPCs share renewed credentials and each retries once', async () => {
  const repository = new SessionRepository(localStorage, sessionStorage)
  repository.save({ database: 'fixture', login: 'demo', userId: 12, busUrlHost: null, loginService: null })
  let authorized = true
  let loginRequests = 0
  const modelCalls: string[] = []
  const send: typeof fetch = async (_input, init) => {
    const { method, id, params } = JSON.parse(String(init?.body))
    const result = (result: unknown) => Response.json({ id, result })
    switch (method) {
      case 'common.db.login':
        loginRequests++
        if (!params[1].password) {
          return Response.json({ id, error: ['LoginException', ['password', 'Password?', 'password']] })
        }
        authorized = true
        return result([12, null])
      case 'model.res.user.get_preferences':
        return result({ language: 'en' })
      case 'model.res.user.device.renew':
        return result('device')
      default:
        modelCalls.push(method)
        return authorized ? result(method) : new Response(null, { status: 401 })
    }
  }
  const ask = vi.fn(async () => 'fixture-password')
  const session = new SessionController(new AuthApi('https://sao.example/', send), repository,
    'client', 'en', ask, async () => null)
  await session.restore('fixture')
  authorized = false
  await expect(Promise.all([
    session.call({ method: 'model.example.first' }),
    session.call({ method: 'model.example.second' }),
  ])).resolves.toEqual(['model.example.first', 'model.example.second'])
  expect(ask).toHaveBeenCalledOnce()
  expect(loginRequests).toBe(2)
  expect(modelCalls).toEqual([
    'model.example.first', 'model.example.second', 'model.example.first', 'model.example.second',
  ])
  expect(repository.device('fixture', 'demo')).toBe('device')
})

test('a missing preference language falls back to the login language in the RPC context', async () => {
  const repository = new SessionRepository(localStorage, sessionStorage)
  repository.save({ database: 'fixture', login: 'demo', userId: 12, busUrlHost: null, loginService: null })
  const send: typeof fetch = async (_input, init) => {
    const { id, method } = JSON.parse(String(init?.body))
    expect(method).toBe('model.res.user.get_preferences')
    return Response.json({ id, result: { locale: { date: '%d.%m.%Y', grouping: [3] } } })
  }
  const session = new SessionController(new AuthApi('https://sao.example/', send), repository,
    'client', 'de_DE', async () => null, async () => null)
  await session.restore('fixture')
  expect(session.context).toMatchObject({ language: 'de_DE', client: 'client' })
  expect(session.context).not.toHaveProperty('locale')
  expect(session.locale).toEqual({ date: '%d.%m.%Y', grouping: [3] })
  expect(JSON.parse(sessionStorage.getItem('sao_context_fixture')!)).toEqual({ language: 'de_DE' })
})

test('clearCache invalidates only the selected cached RPC method', async () => {
  const repository = new SessionRepository(localStorage, sessionStorage)
  repository.save({ database: 'fixture', login: 'demo', userId: 12, busUrlHost: null, loginService: null })
  const results = { cached: 0, other: 0 }
  const send: typeof fetch = async (_input, init) => {
    const { id, method } = JSON.parse(String(init?.body))
    if (method === 'model.res.user.get_preferences') return Response.json({ id, result: { language: 'en' } })
    if (method === 'model.example.cached' || method === 'model.example.other') {
      const key = method.endsWith('.cached') ? 'cached' : 'other'
      results[key] += 1
      return Response.json({ id, result: results[key] }, { headers: { 'X-Tryton-Cache': '60' } })
    }
    throw new Error(`Unexpected RPC ${method}`)
  }
  const session = new SessionController(new AuthApi('https://sao.example/', send), repository,
    'client', 'en', async () => null, async () => null)
  await session.restore('fixture')

  const cached = { method: 'model.example.cached' }
  const other = { method: 'model.example.other' }
  expect(await session.call(cached)).toBe(1)
  expect(await session.call(cached)).toBe(1)
  expect(await session.call(other)).toBe(1)
  session.clearCache('model.example.cached')
  expect(await session.call(cached)).toBe(2)
  expect(await session.call(other)).toBe(1)
})

test('switching sessions resets bus state and logout aborts before the server responds', async () => {
  vi.useFakeTimers()
  try {
    const repository = new SessionRepository(localStorage, sessionStorage)
    const busUrlHost = 'https://sao.example/'
    repository.save({ database: 'first', login: 'demo', userId: 12, busUrlHost, loginService: null })
    repository.save({ database: 'second', login: 'other', userId: 13, busUrlHost, loginService: null })
    let finishLogout!: (response: Response) => void
    const pendingLogout = new Promise<Response>(resolve => { finishLogout = resolve })
    const send: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/session/logout')) return pendingLogout
      const { id, params } = JSON.parse(String(init?.body))
      expect(params).toMatchObject([true, { client: 'client-id' }])
      return Response.json({ id, result: {} })
    }
    const polls: { path: string; init?: RequestInit; respond: (response: Response) => void }[] = []
    const notify = vi.fn()
    const bus = new BusService('client-id', { notify, fetch: (url, init) => new Promise(respond => {
      polls.push({ path: new URL(String(url)).pathname, init, respond })
    }) })
    const session = new SessionController(new AuthApi(busUrlHost, send), repository,
      'client-id', 'en', async () => null, async () => null, bus)

    await session.restore('first')
    const oldSubscription = vi.fn()
    bus.register('chat:1', oldSubscription)
    polls[0].respond(Response.json({ message: null }))
    await vi.advanceTimersByTimeAsync(0)
    polls[1].respond(Response.json({ channel: 'chat:1', message: { message_id: 'old-cursor' } }))
    await vi.advanceTimersByTimeAsync(0)
    expect(polls[2].path).toBe('/first/bus')
    expect(JSON.parse(String(polls[2].init?.body))).toEqual({
      last_message: 'old-cursor', channels: ['client:client-id', 'chat:1'],
    })
    oldSubscription.mockClear()

    await session.restore('second')
    expect(polls[2].init?.signal?.aborted).toBe(true)
    expect(polls[3].path).toBe('/second/bus')
    expect(JSON.parse(String(polls[3].init?.body))).toEqual({ channels: ['client:client-id'] })
    polls[2].respond(Response.json({ channel: 'client:client-id', message: {
      message_id: 'stale', type: 'notification', title: 'From the old session',
    } }))
    await vi.advanceTimersByTimeAsync(0)
    polls[3].respond(Response.json({ channel: 'chat:1', message: { message_id: 'second-cursor' } }))
    await vi.advanceTimersByTimeAsync(0)
    expect(polls).toHaveLength(5)
    expect(oldSubscription).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()

    const logout = session.logout()
    expect(bus.listening).toBe(false)
    expect(polls[4].init?.signal?.aborted).toBe(true)
    polls[4].respond(Response.json({ channel: 'client:client-id', message: {
      message_id: 'late', type: 'notification', title: 'After logout',
    } }))
    finishLogout(new Response(null))
    await logout
    await vi.advanceTimersByTimeAsync(600_001)
    expect(polls).toHaveLength(5)
    expect(notify).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
