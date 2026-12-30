import { afterEach, expect, test, vi } from 'vitest'
import { AuthApi } from './api'

afterEach(() => vi.unstubAllEnvs())

test.each([null, 'https://backend.example/'])(
  'a proxy bus override preserves backend notification availability (%s)', async busUrlHost => {
    vi.stubEnv('VITE_TRYTON_BUS_URL', '/')
    const send: typeof fetch = async () => Response.json({ id: 0, result: [11, busUrlHost] })
    const api = new AuthApi('https://client.example/', send)
    await expect(api.login('demo8.2', 'demo', null, 'en', async () => null)).resolves.toEqual({
      userId: 11, busUrlHost: busUrlHost ? 'https://client.example/' : null,
    })
  },
)

test('the default build preserves an explicitly configured backend bus host', async () => {
  vi.stubEnv('VITE_TRYTON_BUS_URL', '')
  const send: typeof fetch = async () => Response.json({ id: 0, result: [11, 'https://backend.example/'] })
  const api = new AuthApi('https://client.example/', send)
  await expect(api.login('fixture', 'demo', null, 'en', async () => null)).resolves.toEqual({
    userId: 11, busUrlHost: 'https://backend.example/',
  })
})
