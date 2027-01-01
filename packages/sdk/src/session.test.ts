import { expect, test, vi } from 'vitest'
import {
  LoginCancelled, authenticationServices, createSession, handleServiceCallback,
  login, openServicePopup, parseServiceCallback, serviceLoginUrl, serviceSession,
} from './session'
import { Model } from './data/model'

const prefsResult = {
  language: 'en', company: 1, 'company.rec_name': 'Acme',
  locale: { date: '%Y-%m-%d' },
}

function rpcReply(body: unknown) {
  return Promise.resolve(Response.json(body))
}

test('createSession makes a working DataSession merging static and call context', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(rpcReply({ id: 0, result: [42] }))
  const session = createSession({ database: 'demo', fetch, context: { company: 2 } })

  expect(await session.call({ method: 'model.m.read', params: [[1]] })).toEqual([42])
  const [, init] = fetch.mock.calls[0] as [string, RequestInit]
  expect(String((fetch.mock.calls[0] as [string])[0])).toBe('./demo/rpc/#model.m.read')
  expect(JSON.parse(String(init.body))).toEqual({
    id: 0, method: 'model.m.read', params: [[1], { company: 2 }],
  })
})

test('login answers the password challenge and loads the session context', async () => {
  const calls: unknown[] = []
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation((_url, init) => {
    const body = JSON.parse(String((init as RequestInit).body))
    calls.push(body.method)
    if (body.method === 'common.db.login') {
      const params = (body.params as unknown[])[1] as Record<string, unknown>
      if (!params.password) {
        return rpcReply({ id: 0, error: ['LoginException', ['password', 'Password', 'password']] })
      }
      return rpcReply({ id: 0, result: [7, null] })
    }
    return rpcReply({ id: body.id, result: prefsResult })
  })
  const session = await login({ database: 'demo', login: 'demo', password: 'secret', fetch })

  expect(session.userId).toBe(7)
  expect(session.context).toMatchObject({ language: 'en', company: 1 })
  expect(session.context).not.toHaveProperty('company.rec_name')
  expect(session.locale).toEqual({ date: '%Y-%m-%d' })
  expect(calls).toEqual(['common.db.login', 'common.db.login', 'model.res.user.get_preferences'])
})

test('login delegates non-password challenges to ask and cancels on null', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation((_url, init) => {
    const body = JSON.parse(String((init as RequestInit).body))
    if (body.method === 'common.db.login') {
      const params = (body.params as unknown[])[1] as Record<string, unknown>
      if (!params.totp) return rpcReply({ id: 0, error: ['LoginException', ['totp', 'Code', 'char']] })
      return rpcReply({ id: 0, result: [7, null] })
    }
    return rpcReply({ id: body.id, result: prefsResult })
  })
  const ask = vi.fn(async () => '123456')
  const session = await login({ database: 'demo', login: 'demo', ask, fetch })
  expect(ask).toHaveBeenCalledWith(
    { name: 'totp', message: 'Code', type: 'char', previousAnswerRejected: false })
  expect(session.userId).toBe(7)

  const cancel = vi.fn<typeof globalThis.fetch>().mockReturnValue(
    rpcReply({ id: 0, error: ['LoginException', ['totp', 'Code', 'char']] }))
  await expect(login({ database: 'demo', login: 'demo', ask: async () => null, fetch: cancel }))
    .rejects.toBeInstanceOf(LoginCancelled)
})

test('authenticationServices returns sanitized service list', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(rpcReply({
    id: 0, result: [
      { name: 'saml', url: '/saml/', icon: '/icon.png' },
      { name: 'plain', url: '/oauth/' },
    ],
  }))
  const services = await authenticationServices({ fetch })
  expect(services).toEqual([
    { name: 'saml', url: '/saml/', icon: '/icon.png' },
    { name: 'plain', url: '/oauth/', icon: null },
  ])
})

test('serviceLoginUrl builds a db-scoped redirect with login_service on next', () => {
  const url = serviceLoginUrl({
    database: 'demo db', service: '/saml/', next: 'http://app.test/client/',
    baseUrl: 'http://app.test/', renew: 7,
  })
  const parsed = new URL(url!)
  expect(parsed.pathname).toBe('/demo%20db/saml/')
  const next = new URL(parsed.searchParams.get('next')!)
  expect(next.searchParams.get('login_service')).toBe('/saml/')
  expect(next.searchParams.get('renew')).toBe('7')

  expect(serviceLoginUrl({ database: 'demo', service: 'https://evil.test/', next: 'x' })).toBeNull()
  expect(serviceLoginUrl({ database: 'demo', service: '//evil.test/', next: 'x' })).toBeNull()
})

test('parseServiceCallback reads the identity from the callback params', () => {
  const identity = parseServiceCallback(
    'http://app.test/client/?login_service=/saml/&database=demo&login=jan&user_id=7&bus_url_host=bus.test')
  expect(identity).toEqual({
    database: 'demo', login: 'jan', userId: 7, loginService: '/saml/', busUrlHost: 'bus.test',
  })
  expect(parseServiceCallback('http://app.test/?database=demo&login=jan&user_id=abc')).toBeNull()
  expect(parseServiceCallback('http://app.test/?login_service=/s/&database=d&login=j&user_id=7&renew=8'))
    .toBeNull()
})

function fakeWindow(href: string) {
  const listeners = new Map<string, ((event: unknown) => void)[]>()
  const popup = { closed: false, close: vi.fn(function (this: { closed: boolean }) { this.closed = true }) }
  const opened: string[] = []
  const opener = { postMessage: vi.fn() }
  const timers: { fn: () => void; cleared: boolean }[] = []
  const win = {
    location: new URL(href),
    opener,
    open: vi.fn((url: string) => { opened.push(url); return popup }),
    close: vi.fn(),
    setTimeout: vi.fn(() => 0),
    setInterval: vi.fn((fn: () => void) => { const t = { fn, cleared: false }; timers.push(t); return t }),
    clearInterval: vi.fn((t: { cleared: boolean }) => { t.cleared = true }),
    addEventListener: vi.fn((type: string, fn: (event: unknown) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), fn])
    }),
    removeEventListener: vi.fn((type: string, fn: (event: unknown) => void) => {
      listeners.set(type, (listeners.get(type) ?? []).filter(f => f !== fn))
    }),
  }
  return { win, popup, opened, opener, listeners, timers }
}

test('openServicePopup resolves the posted identity and rejects tampered ones', async () => {
  const { win, popup, opened, listeners } = fakeWindow('http://app.test/client/')
  const promise = openServicePopup(win as unknown as Window, {
    database: 'demo', service: '/saml/', next: 'http://app.test/client/',
  })
  expect(opened[0]).toContain('/demo/saml/?next=')

  const wrong = { type: 'sao-auth-callback',
    identity: { database: 'other', login: 'x', userId: 1, busUrlHost: null, loginService: '/saml/' } }
  for (const fn of listeners.get('message') ?? []) {
    fn({ origin: 'http://app.test', source: popup, data: wrong })
  }
  const good = { type: 'sao-auth-callback',
    identity: { database: 'demo', login: 'jan', userId: 7, busUrlHost: null, loginService: '/saml/' } }
  for (const fn of listeners.get('message') ?? []) {
    fn({ origin: 'http://app.test', source: popup, data: good })
  }
  const identity = await promise
  expect(identity).toMatchObject({ database: 'demo', login: 'jan', userId: 7 })
  expect(popup.close).toHaveBeenCalled()
})

test('openServicePopup resolves null when the popup is closed without message', async () => {
  const { win, popup, timers } = fakeWindow('http://app.test/client/')
  const promise = openServicePopup(win as unknown as Window, { database: 'demo', service: '/saml/' })
  popup.closed = true
  timers[0].fn(); timers[0].fn()
  expect(await promise).toBeNull()
})

test('handleServiceCallback posts to opener on a callback page only', () => {
  const cb = fakeWindow(
    'http://app.test/client/?login_service=/saml/&database=demo&login=j&user_id=7')
  expect(handleServiceCallback(cb.win as unknown as Window)).toBe(true)
  expect(cb.opener.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'sao-auth-callback' }), 'http://app.test')

  const plain = fakeWindow('http://app.test/client/')
  expect(handleServiceCallback(plain.win as unknown as Window)).toBe(false)
  expect(plain.opener.postMessage).not.toHaveBeenCalled()
})

test('serviceSession loads preferences into a ready session', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation((_url, init) => {
    const body = JSON.parse(String((init as RequestInit).body))
    return rpcReply({ id: body.id, result: prefsResult })
  })
  const session = await serviceSession(
    { database: 'demo', login: 'jan', userId: 7, busUrlHost: null, loginService: '/saml/' },
    { fetch })
  expect(session.userId).toBe(7)
  expect(session.context).toMatchObject({ language: 'en', company: 1 })
})

test('model.fieldsGet fetches field descriptions and model.group wires a group', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(rpcReply({
    id: 0, result: { name: { name: 'name', type: 'char', string: 'Name' } },
  }))
  const session = createSession({ database: 'demo', fetch })
  const model = new Model('party.party', session)

  expect(await model.fieldsGet()).toEqual(['name'])
  expect(model.fields.name.description.type).toBe('char')
  const group = model.group()
  expect(group.model).toBe(model)
})

test('getModel memoizes models so child groups share field metadata', () => {
  const session = createSession({ database: 'demo' })
  const parties = session.getModel('party.party')
  expect(parties).toBe(session.getModel('party.party'))
  expect(session.getModel('product.product')).not.toBe(parties)
})

test('fieldsGet is a no-op once field metadata exists', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
  const session = createSession({ database: 'demo', fetch })
  const model = new Model('party.party', session)
  model.addFields({ name: { name: 'name', type: 'char' } })

  expect(await model.fieldsGet()).toEqual([])
  expect(fetch).not.toHaveBeenCalled()
})
