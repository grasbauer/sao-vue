import { expect, test, vi } from 'vitest'
import { DateOnly } from '../core/values/temporal'
import { Decimal } from '../core/values/decimal'
import { MemoryRpcCache } from './cache'
import { createRpcTransport, readRpcResponse } from './transport'

test.each(['ok', 'always'] as const)('skips a confirmed user warning (%s) before retrying the mutation', async decision => {
  const write = { method: 'model.demo.write', params: [[7], { name: 'New' }], context: { company: 2 } }
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ id: 0, error: ['UserWarning', ['warning-key', 'Proceed?', 'Details']] }))
    .mockResolvedValueOnce(Response.json({ id: 1, result: null }))
    .mockResolvedValueOnce(Response.json({ id: 2, result: null }))
  const warning = vi.fn(() => decision)
  const rpc = createRpcTransport({ fetch, mutations: { warning }, context: () => ({ language: 'en' }) })

  expect(await rpc.call(write)).toBe(null)
  expect(warning).toHaveBeenCalledWith({ kind: 'user-warning', name: 'warning-key', message: 'Proceed?', description: 'Details' })
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    { id: 0, method: write.method, params: [[7], { name: 'New' }, { language: 'en', company: 2 }] },
    { id: 1, method: 'model.res.user.warning.skip', params: ['warning-key', decision === 'always', { language: 'en' }] },
    { id: 2, method: write.method, params: [[7], { name: 'New' }, { language: 'en', company: 2 }] },
  ])
})

test('does not retry canceled or noninteractive warnings or offer an overwrite for a batch delete', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ id: 0, error: ['UserWarning', ['w', 'Proceed?', '']] }))
    .mockResolvedValueOnce(Response.json({ id: 1, error: ['UserWarning', ['w', 'Proceed?', '']] }))
    .mockResolvedValueOnce(Response.json({ id: 2, error: ['ConcurrencyException', 'Changed'] }))
  const warning = vi.fn(() => 'cancel' as const)
  const concurrency = vi.fn(() => true)
  const rpc = createRpcTransport({ fetch, mutations: { warning, concurrency } })

  await expect(rpc.call({ method: 'model.demo.write' })).rejects.toMatchObject({ failure: { kind: 'user-warning' } })
  await expect(rpc.call({ method: 'model.demo.on_change_name', processException: false }))
    .rejects.toMatchObject({ failure: { kind: 'user-warning' } })
  await expect(rpc.call({ method: 'model.demo.delete', params: [[1, 2]] }))
    .rejects.toMatchObject({ failure: { kind: 'concurrency' } })
  expect(warning).toHaveBeenCalledOnce()
  expect(concurrency).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(3)
})

test('POSTs a database-relative envelope with a shallow, trailing context merge', async () => {
  const params = [[1], new Decimal('10.25')]
  const context = { language: 'de', active_test: false, defaults: { company: 3 } }
  const session = { language: 'en', active_test: true, company: 2, defaults: { user: 1 } }
  const stop = vi.fn()
  const processing = vi.fn(() => stop)
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
    Response.json({ id: 0, result: { value: { __class__: 'Decimal', decimal: '10.25' } } }),
  )
  const rpc = createRpcTransport({ database: 'demo database', context: () => session, fetch, processing })

  const result = await rpc.call({ method: 'model.demo.write', params, context })
  expect(result).toEqual({ value: new Decimal('10.25') })
  expect(result).toMatchObject({ value: expect.any(Decimal) })
  expect(fetch).toHaveBeenCalledExactlyOnceWith('./demo%20database/rpc/#model.demo.write', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: '{"id":0,"method":"model.demo.write","params":[[1],{"__class__":"Decimal","decimal":"10.25"},{"language":"de","active_test":false,"company":2,"defaults":{"company":3}}]}',
  })
  expect(params).toHaveLength(2)
  expect(context.defaults).toEqual({ company: 3 })
  expect(session.defaults).toEqual({ user: 1 })
  expect(processing).toHaveBeenCalledOnce()
  expect(stop).toHaveBeenCalledOnce()
})

test('caches independent snapshots by method and full encoded params until the declared TTL expires', async () => {
  let now = 1000
  const cache = new MemoryRpcCache({ now: () => now })
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_, init) => {
    const { id } = JSON.parse(String(init?.body)) as { id: number }
    return Response.json({ id, result: [{ __class__: 'date', year: 2024, month: 2, day: 29 }] }, {
      headers: { 'X-Tryton-Cache': '2' },
    })
  })
  const processing = vi.fn(() => vi.fn())
  const rpc = createRpcTransport({ cache, fetch, processing })
  const request = { method: 'model.demo.read', params: [new Decimal('42.00')], context: { company: 1 } }

  const first = await rpc.call(request)
  expect(first).toEqual([new DateOnly({ year: 2024, month: 1, day: 29 })])
  if (Array.isArray(first)) first.splice(0)
  now = 3000
  expect(await rpc.call(request)).toEqual([expect.any(DateOnly)])
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(processing).toHaveBeenCalledTimes(1)
  await rpc.call({ ...request, context: { company: 2 } })
  await rpc.call({ ...request, params: [new Decimal('42.01')] })
  await rpc.call({ ...request, method: 'model.other.read' })
  now++
  await rpc.call(request)
  cache.clear(request.method)
  await rpc.call(request)
  expect(fetch).toHaveBeenCalledTimes(6)
})

test('caches null results but does not cache responses without a TTL', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ id: 0, result: null }))
    .mockResolvedValueOnce(Response.json({ id: 1, result: null }, { headers: { 'X-Tryton-Cache': '10' } }))
  const rpc = createRpcTransport({ cache: new MemoryRpcCache(), fetch })

  for (let i = 0; i < 3; i++) expect(await rpc.call({ method: 'model.demo.read' })).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('unpacks Tryton results and typed failure payloads', () => {
  expect(readRpcResponse('{"id":"0","result":false,"error":null}', 0)).toBe(false)
  const cases = [
    ['null', { kind: 'unreachable' }],
    ['not json', { kind: 'invalid-response' }],
    ['{"id":1,"result":null}', { kind: 'response-id', expected: 0, received: 1 }],
    ['{"id":0}', { kind: 'invalid-response' }],
    ['{"id":0,"error":{"message":"invalid"}}', { kind: 'invalid-response' }],
    ['{"id":0,"error":["UserWarning",["warning-key","Proceed?","Details"]]}',
      { kind: 'user-warning', name: 'warning-key', message: 'Proceed?', description: 'Details' }],
    ['{"id":0,"error":["UserError",["Invalid","Details",[[["id","=",3]],{}]]]}',
      { kind: 'user-error', message: 'Invalid', description: 'Details', domain: [[['id', '=', 3]], {}] }],
    ['{"id":0,"error":["ConcurrencyException","Changed by another user"]}',
      { kind: 'concurrency', message: 'Changed by another user' }],
    ['{"id":0,"error":["OtherException","Details"]}',
      { kind: 'server', name: 'OtherException', details: 'Details' }],
  ] as const
  for (const [json, failure] of cases) {
    expect(() => readRpcResponse(json, 0)).toThrow(expect.objectContaining({
      name: 'RpcError',
      failure: expect.objectContaining(failure),
    }))
  }
})

test('retries 503 with the same envelope up to five attempts and honors bounded Retry-After', async () => {
  const unavailable = (retry?: string) => new Response(null, {
    status: 503, headers: retry ? { 'Retry-After': retry } : {},
  })
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(unavailable())
    .mockResolvedValueOnce(unavailable('30'))
    .mockResolvedValueOnce(unavailable('2'))
    .mockResolvedValueOnce(unavailable())
    .mockResolvedValueOnce(unavailable())
  const wait = vi.fn(async () => {})
  const stop = vi.fn()
  const rpc = createRpcTransport({ fetch, wait, processing: () => stop })
  await expect(rpc.call({ method: 'model.demo.read' })).rejects.toMatchObject({
    failure: { kind: 'unavailable', status: 503 },
  })
  expect(wait.mock.calls).toEqual([[1000], [10000], [2000], [4000]])
  expect(fetch.mock.calls).toHaveLength(5)
  for (const call of fetch.mock.calls) expect(call).toEqual(fetch.mock.calls[0])
  expect(stop).toHaveBeenCalledOnce()
})

test('surfaces unauthorized, other HTTP, and network failures to the caller without retries', async () => {
  const cause = new TypeError('connection lost')
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockRejectedValueOnce(cause)
  const rpc = createRpcTransport({ fetch })
  for (const failure of [
    { kind: 'unauthorized', status: 401 },
    { kind: 'http', status: 403 },
    { kind: 'network', cause },
  ]) {
    await expect(rpc.call({ method: 'model.demo.read' })).rejects.toMatchObject({ failure })
  }
  expect(fetch).toHaveBeenCalledTimes(3)
})
