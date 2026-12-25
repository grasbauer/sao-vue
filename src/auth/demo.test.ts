// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'
import { demoConnection } from './demo'
import { AuthApi } from './api'
import { MemoryRpcCache } from '../protocol/cache'

afterEach(() => { vi.unstubAllEnvs(); sessionStorage.clear() })

test('normal installations retain their prefixed same-origin cookie transport', () => {
  vi.stubEnv('VITE_TRYTON_DEMO_PROXY_URL', '')
  const send = vi.fn()
  expect(demoConnection('https://sao.example/client/#fixture', sessionStorage, send))
    .toEqual({ baseUrl: 'https://sao.example/client/', send })
})

test('Pages login, RPC and restored tabs use one isolated cookie-free demo session', async () => {
  vi.stubEnv('VITE_TRYTON_DEMO_PROXY_URL', 'https://proxy.example/')
  const send = vi.fn<typeof fetch>(async () => Response.json({ id: 0, result: [11, 'https://backend.example/'] }))
  const connection = demoConnection('https://grasbauer.github.io/sao-vue/', sessionStorage, send)
  const api = new AuthApi(connection.baseUrl, connection.send)
  const identity = await api.login('demo8.2', 'demo', null, 'en', async () => null)
  expect(identity).toEqual({ userId: 11, busUrlHost: 'https://proxy.example/' })
  send.mockImplementation(async () => Response.json({ id: 0, result: true }))
  await api.transport('demo8.2', () => ({}), new MemoryRpcCache()).call({ method: 'model.res.user.get_preferences' })
  const restored = demoConnection('https://grasbauer.github.io/sao-vue/', sessionStorage, send)
  await restored.send('demo8.2/bus')
  expect(String(send.mock.calls.at(-1)?.[0])).toBe('https://proxy.example/demo8.2/bus')
  const headers = send.mock.calls.map(([, init]) => new Headers(init?.headers))
  const token = headers[0].get('X-Sao-Demo-Session')
  expect(headers[2].get('X-Requested-With')).toBe('XMLHttpRequest')
  expect(token).toMatch(/^[a-f0-9]{64}$/)
  expect(headers.every(header => header.get('X-Sao-Demo-Session') === token)).toBe(true)
  for (const [, init] of send.mock.calls) expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
  await expect(restored.send('https://backend.example/demo8.2/bus')).rejects.toThrow('Unexpected demo proxy origin')
  expect(send).toHaveBeenCalledTimes(3)
})

test.each(['http://proxy.example/', 'https://proxy.example/prefix/', 'https://user:password@proxy.example/',
  'https://proxy.example/?target=evil', 'https://proxy.example/#secret'])(
  'demo configuration rejects unsafe proxy URLs (%s)', configured => {
    vi.stubEnv('VITE_TRYTON_DEMO_PROXY_URL', configured)
    expect(() => demoConnection('https://client.example/', sessionStorage)).toThrow('HTTPS origin')
  },
)
