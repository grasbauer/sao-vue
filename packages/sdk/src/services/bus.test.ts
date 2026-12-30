import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { BusService, createBusId } from './bus'

const session = { database: 'demo #', busUrlHost: 'https://sao.example/mount/' }

function fixture(timeout?: number) {
  const polls: { url: string; init: RequestInit; respond: (response: Response) => void; fail: (error: Error) => void }[] = []
  const send: typeof fetch = (url, options) => new Promise((respond, fail) => {
    const init = options!
    polls.push({ url: String(url), init, respond, fail })
    init.signal?.addEventListener('abort', () => fail(new DOMException('Aborted', 'AbortError')), { once: true })
  })
  const notify = vi.fn()
  const bus = new BusService('tab-id', { fetch: send, timeout, notify })
  return { bus, polls, notify }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('generates independent v4 UUIDs for RPC context and client channels', () => {
  const id = createBusId()
  expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
  expect(createBusId()).not.toBe(id)
})

test('posts subscribed channels, restarts on registration and tracks the cursor across empty replies', async () => {
  const { bus, polls } = fixture()
  const first = vi.fn()
  const second = vi.fn()
  bus.connect(session)
  expect(bus.listening).toBe(true)
  expect(polls[0]).toMatchObject({
    url: 'https://sao.example/mount/demo%20%23/bus',
    init: {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ channels: ['client:tab-id'] }),
    },
  })
  bus.register('chat:1', first)
  bus.register('chat:1', second)
  expect(polls[0].init.signal?.aborted).toBe(true)
  await flush()
  expect(JSON.parse(String(polls[1].init.body))).toEqual({ channels: ['client:tab-id', 'chat:1'] })

  const message = { message_id: 'cursor-1', type: 'chat', payload: 'New message' }
  polls[1].respond(Response.json({ channel: 'chat:1', message }))
  await flush()
  expect(first).toHaveBeenCalledExactlyOnceWith(message)
  expect(second).toHaveBeenCalledExactlyOnceWith(message)

  bus.unregister('chat:1', first)
  bus.unregister('chat:1', second)
  expect(polls[2].init.signal?.aborted).toBe(false)
  expect(JSON.parse(String(polls[2].init.body))).toEqual({
    last_message: 'cursor-1', channels: ['client:tab-id', 'chat:1'],
  })
  polls[2].respond(Response.json({ channel: null, message: null }))
  await flush()
  expect(JSON.parse(String(polls[3].init.body))).toEqual({
    last_message: 'cursor-1', channels: ['client:tab-id'],
  })
  bus.disconnect()
})

test('only native notifications on the client channel reach the adapter', async () => {
  const { bus, polls, notify } = fixture()
  bus.connect(session)
  polls[0].respond(Response.json({ channel: 'other', message: {
    message_id: '1', type: 'notification', title: 'Ignored',
  } }))
  await flush()
  polls[1].respond(Response.json({ channel: 'client:tab-id', message: {
    message_id: '2', type: 'other', title: 'Ignored',
  } }))
  await flush()
  polls[2].respond(Response.json({ channel: 'client:tab-id', message: {
    message_id: '3', type: 'notification', title: 'Reminder', body: null,
  } }))
  await flush()
  expect(notify).toHaveBeenCalledExactlyOnceWith('Reminder', '')
  bus.disconnect()
})

test('renewing the active session retains the cursor and subscriptions on the new bus host', async () => {
  const { bus, polls } = fixture()
  bus.register('chat:1', vi.fn())
  bus.connect(session)
  polls[0].respond(Response.json({ channel: 'chat:1', message: { message_id: 'cursor' } }))
  await flush()
  bus.renew({ ...session, busUrlHost: 'https://new.example/' })
  await flush()
  expect(polls).toHaveLength(3)
  expect(polls[1].init.signal?.aborted).toBe(true)
  expect(polls[2].url).toBe('https://new.example/demo%20%23/bus')
  expect(JSON.parse(String(polls[2].init.body))).toEqual({
    last_message: 'cursor', channels: ['client:tab-id', 'chat:1'],
  })
  bus.disconnect()
})

test('timeouts repoll immediately while other failures back off and reset after success', async () => {
  const { bus, polls } = fixture(2500)
  bus.connect(session)
  await vi.advanceTimersByTimeAsync(2499)
  expect(polls).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(polls[0].init.signal?.aborted).toBe(true)
  expect(polls).toHaveLength(2)

  polls[1].fail(new Error('offline'))
  await flush()
  expect(bus.listening).toBe(false)
  await vi.advanceTimersByTimeAsync(999)
  expect(polls).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(polls).toHaveLength(3)
  expect(bus.listening).toBe(true)

  polls[2].respond(new Response(null, { status: 503 }))
  await vi.advanceTimersByTimeAsync(1999)
  expect(polls).toHaveLength(3)
  await vi.advanceTimersByTimeAsync(1)
  expect(polls).toHaveLength(4)

  polls[3].respond(new Response('invalid JSON'))
  await vi.advanceTimersByTimeAsync(2499)
  expect(polls).toHaveLength(4)
  await vi.advanceTimersByTimeAsync(1)
  expect(polls).toHaveLength(5)

  polls[4].respond(new Response(null, { status: 204 }))
  await flush()
  polls[5].respond(new Response(null, { status: 503 }))
  await vi.advanceTimersByTimeAsync(1000)
  expect(polls).toHaveLength(7)
  bus.disconnect()
})

test('a missing host or a 501 disables polling, including after registering channels', async () => {
  const { bus, polls } = fixture()
  bus.connect({ database: 'disabled', busUrlHost: null })
  expect(bus.listening).toBe(false)
  expect(polls).toHaveLength(0)

  vi.stubGlobal('location', new URL('https://client.example/'))
  bus.connect(session)
  expect(polls[0].init.headers).toEqual({ 'Content-Type': 'application/json' })
  polls[0].respond(new Response(null, { status: 501 }))
  await flush()
  expect(bus.listening).toBe(false)
  bus.register('chat:1', vi.fn())
  await vi.advanceTimersByTimeAsync(600_001)
  expect(polls).toHaveLength(1)
  bus.disconnect()
})

test('disconnect cancels backoff and dispose prevents a late reconnect', async () => {
  const { bus, polls } = fixture()
  bus.connect(session)
  polls[0].fail(new Error('offline'))
  await flush()
  expect(vi.getTimerCount()).toBe(1)
  bus.disconnect()
  expect(vi.getTimerCount()).toBe(0)
  bus.connect(session)
  bus.dispose()
  expect(polls[1].init.signal?.aborted).toBe(true)
  bus.connect(session)
  await flush()
  expect(bus.listening).toBe(false)
  expect(polls).toHaveLength(2)
})
