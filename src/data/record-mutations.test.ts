/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { expect, it, vi } from 'vitest'
import { RpcError } from '../protocol/errors'
import type { RpcObject, RpcValue } from '../protocol/codec'
import { createRpcTransport } from '../protocol/transport'
import type { RpcMutationHandlers, RpcRequest } from '../protocol/transport'
import { Group, Model } from './index'
import type { DataSession, FieldDescription } from './types'

function setup(fields: Record<string, Omit<FieldDescription, 'name'> & Pick<FieldDescription, 'type'>>, session: DataSession) {
  const model = new Model('fixture.record', session)
  model.addFields(Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, { name, ...field }])))
  return new Group(model, { context: { warehouse: 3 } })
}

function persistedFixture(mutations?: RpcMutationHandlers) {
  const persisted = new Map<number, RpcObject>()
  const requests: { method: string; params: RpcValue[] }[] = []
  let nextId = 1
  let nextVersion = 1
  const rpc = createRpcTransport({
    mutations,
    fetch: vi.fn<typeof fetch>(async (_, init) => {
      const { id, method, params } = JSON.parse(String(init?.body)) as {
        id: number; method: string; params: RpcValue[]
      }
      requests.push({ method, params })
      const context = params.at(-1) as RpcObject
      const reply = (result: RpcValue) => Response.json({ id, result })
      const error = (...error: RpcValue[]) => Response.json({ id, error })
      switch (method) {
        case 'model.fixture.record.create': {
          return reply((params[0] as RpcObject[]).map(values => {
            const key = nextId++
            persisted.set(key, { ...values, id: key, _timestamp: `v${nextVersion++}` })
            return key
          }))
        }
        case 'model.fixture.record.read':
          return reply((params[0] as number[]).flatMap(key => persisted.get(key) ?? []))
        case 'model.fixture.record.write':
        case 'model.fixture.record.delete': {
          const ids = params[0] as number[]
          const timestamps = context._timestamp as RpcObject | undefined
          if (timestamps && ids.some(key => timestamps[`fixture.record,${key}`] !== persisted.get(key)?._timestamp)) {
            return error('ConcurrencyException', 'Record changed')
          }
          const values = params[1] as RpcObject | undefined
          if (values?.name === 'invalid') return error('UserError', ['Invalid name', 'Try another name'])
          for (const key of ids) {
            if (method.endsWith('.delete')) persisted.delete(key)
            else persisted.set(key, { ...persisted.get(key), ...values, _timestamp: `v${nextVersion++}` })
          }
          return reply(null)
        }
        default: throw new Error(`Unexpected RPC: ${method}`)
      }
    }),
  })
  const group = setup({ name: { type: 'char', required: true }, computed: { type: 'char', readonly: true } }, {
    context: { language: 'en' }, call: rpc.call.bind(rpc),
  })
  return { group, persisted, requests }
}

it('creates, reads, updates and deletes with Tryton payloads and persisted state', async () => {
  const { group, persisted, requests } = persistedFixture()
  const record = group.add(group.newRecord())
  await record.fieldSetClient('name', 'Draft')
  await record.fieldSetClient('computed', 'Not sent')
  await Promise.all([record.save(), record.save()])
  expect(record.id).toBe(1)
  expect(record.modified).toBe(false)
  expect(persisted.get(1)).toEqual({ id: 1, name: 'Draft', _timestamp: 'v1' })
  expect(requests[0]).toEqual({
    method: 'model.fixture.record.create', params: [[{ name: 'Draft' }], { language: 'en', warehouse: 3 }],
  })
  expect(requests.filter(request => request.method.endsWith('.create'))).toHaveLength(1)

  await record.fieldSetClient('name', 'Saved')
  await record.save()
  expect(requests.find(request => request.method.endsWith('.write'))?.params).toEqual([
    [1], { name: 'Saved' }, { language: 'en', warehouse: 3, _timestamp: { 'fixture.record,1': 'v1' } },
  ])
  expect(record.fieldGet('name')).toBe('Saved')
  expect(persisted.get(1)).toEqual({ id: 1, name: 'Saved', _timestamp: 'v2' })

  group.remove(record, false)
  await Promise.all([group.save(), group.save()])
  expect(requests.filter(request => request.method.endsWith('.delete'))).toEqual([{
    method: 'model.fixture.record.delete',
    params: [[1], { language: 'en', warehouse: 3, _timestamp: { 'fixture.record,1': 'v2' } }],
  }])
  expect(group.records).toEqual([])
  expect(record.destroyed).toBe(true)
  expect(persisted.size).toBe(0)
})

it('keeps failed edits and staged deletes available for retry or rollback', async () => {
  const resolveConflict = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const { group, requests, persisted } = persistedFixture({ concurrency: resolveConflict })
  persisted.set(7, { id: 7, name: 'Original', _timestamp: 'original' })
  const [record] = group.load([7])
  await record.reload()
  await record.fieldSetClient('name', 'invalid')
  await expect(record.save()).rejects.toMatchObject({ failure: { kind: 'user-error' } })
  expect(record.get()).toEqual({ name: 'invalid' })
  expect(persisted.get(7)?.name).toBe('Original')
  record.cancel()
  await record.reload()
  expect(record.fieldGet('name')).toBe('Original')

  persisted.set(7, { id: 7, name: 'Concurrent edit', _timestamp: 'other' })
  group.remove(record, false)
  await expect(group.save()).rejects.toMatchObject({ failure: { kind: 'concurrency' } })
  expect(record.destroyed).toBe(false)
  expect(group.recordDeleted).toEqual([record])
  expect(persisted.get(7)?.name).toBe('Concurrent edit')

  await group.save()
  expect(resolveConflict).toHaveBeenCalledWith('fixture.record', 7, {
    language: 'en', warehouse: 3, _timestamp: { 'fixture.record,7': 'original' },
  })
  expect(requests.at(-1)?.params).toEqual([[7], { language: 'en', warehouse: 3 }])
  expect(persisted.has(7)).toBe(false)
})

it('runs default and dependent changes in order, then validates and prevalidates the payload', async () => {
  const call = vi.fn<DataSession['call']>(async ({ method, params }): Promise<RpcValue> => {
    switch (method.split('.').at(-1)) {
      case 'default_get': return { quantity: 2, price: 5 }
      case 'on_change': return { price: 6 }
      case 'on_change_quantity': return { price: 7 }
      case 'on_change_with_subtotal': {
        const { quantity, price } = params?.[0] as RpcObject
        return { subtotal: Number(quantity) * Number(price) }
      }
      case 'on_change_with_total': return { total: Number((params?.[0] as RpcObject).subtotal) + 1 }
      case 'on_change_notify': return [['info', 'Price changed']]
      case 'autocomplete_name': return ['Result']
      case 'pre_validate': throw new RpcError({ kind: 'user-error', message: 'Invalid', description: '', domain: undefined })
      case 'on_scan_code': return { name: 'Scanned' }
      default: throw new Error(method)
    }
  })
  const group = setup({
    quantity: { type: 'integer', on_change: ['quantity'] },
    price: { type: 'integer' },
    subtotal: { type: 'integer', on_change_with: ['quantity', 'price'] },
    total: { type: 'integer', on_change_with: ['quantity', 'subtotal', 'id'] },
    name: { type: 'char', required: true, autocomplete: ['quantity'] },
  }, { context: { language: 'en', default_quantity: 2 }, call, notificationFields: () => ['price'] })
  const screen = { recordNotify: vi.fn(), recordModified: vi.fn(), display: vi.fn() }
  group.screens.push(screen)
  const record = group.newRecord()
  expect(await record.preValidate()).toBe(true)
  await record.defaultGet({ quantity: 3, price: 5 })
  const context = { language: 'en', warehouse: 3, default_quantity: 2 }
  expect(call.mock.calls.map(([request]) => request)).toEqual([
    { method: 'model.fixture.record.default_get', params: [['quantity', 'price', 'subtotal', 'total', 'name']],
      context: { ...context, default_price: 5 } },
    { method: 'model.fixture.record.on_change', params: [{ quantity: 2, id: record.id }, ['quantity', 'price']],
      context, processException: false },
    { method: 'model.fixture.record.on_change_notify', params: [{ price: 6 }], context },
    { method: 'model.fixture.record.on_change_with_subtotal', params: [{ quantity: 2, price: 6, subtotal: null }],
      context, processException: false },
    { method: 'model.fixture.record.on_change_with_total', params: [{ quantity: 2, subtotal: 12, id: record.id, total: null }],
      context, processException: false },
    { method: 'model.fixture.record.on_change_notify', params: [{ price: 6 }], context },
  ])
  expect(screen.recordNotify).toHaveBeenCalledWith([['info', 'Price changed']])
  expect(screen.display).toHaveBeenCalledOnce()
  expect(record.fieldGet('total')).toBe(13)
  expect(record.validate()).toBe(false)
  expect(record.invalidFields()).toEqual({ name: 'required' })

  await record.fieldSetClient('quantity', 3)
  expect(record.fieldGet('total')).toBe(22)
  expect(record.autocompletion.name).toEqual(['Result'])
  expect(call.mock.calls.map(([request]) => request.method)).toContain('model.fixture.record.on_change_quantity')
  expect(await record.onScanCode('123', ['quantity'])).toBe(true)
  expect(record.validate()).toBe(true)
  await expect(record.preValidate()).rejects.toMatchObject({ failure: { kind: 'user-error' } })
  expect(call).toHaveBeenLastCalledWith({
    method: 'model.fixture.record.pre_validate', context,
    params: [{ id: record.id, quantity: 3, price: 7, subtotal: 21, total: 22, name: 'Scanned' }],
  })
})

it('waits for changes before writing and ignores responses discarded by cancel', async () => {
  let finish!: (changes: RpcValue) => void
  const call = vi.fn<DataSession['call']>(({ method }: RpcRequest) => {
    if (method.endsWith('.on_change_name')) return new Promise(resolve => { finish = resolve })
    return Promise.resolve([4])
  })
  const group = setup({ name: { type: 'char', on_change: ['name'] }, copy: { type: 'char' } }, { context: {}, call })
  const record = group.newRecord()
  const first = record.fieldSetClient('name', 'First')
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1))
  record.cancel()
  finish({ copy: 'Discarded' })
  await first
  expect(record.modified).toBe(false)
  expect(record.fieldGet('copy')).toBe('')

  const edited = record.fieldSetClient('name', 'Second')
  const saving = record.save(false)
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2))
  finish({ copy: 'Applied' })
  await Promise.all([edited, saving])
  expect(call).toHaveBeenLastCalledWith({
    method: 'model.fixture.record.create', params: [[{ name: 'Second', copy: 'Applied' }]], context: { warehouse: 3 },
  })
})

it('lets a parent change default a new field on the line that triggered it', async () => {
  const call = vi.fn<DataSession['call']>(async ({ method }): Promise<RpcValue> => {
    switch (method) {
      case 'model.fixture.line.on_change_name': return {}
      case 'model.fixture.record.on_change_lines': return { lines: { update: [{ id: lineId, extra: 'Computed' }] } }
      case 'model.fixture.line.fields_get': return { extra: { name: 'extra', type: 'char', on_change: ['extra'] } }
      case 'model.fixture.line.default_get': return { extra: 'Default' }
      case 'model.fixture.line.on_change_extra': return {}
      default: throw new Error(method)
    }
  })
  const group = setup({
    lines: { type: 'one2many', relation: 'fixture.line', on_change: ['lines'] },
  }, { context: {}, call })
  const record = group.newRecord()
  const lines = record.fieldGetClient('lines') as Group
  lines.model.addFields({ name: { name: 'name', type: 'char', on_change: ['name'] } })
  const line = lines.add(lines.newRecord(), -1, false)
  const lineId = line.id

  await line.fieldSetClient('name', 'Updated')
  expect(line.fieldGet('extra')).toBe('Computed')
  expect(call.mock.calls.map(([request]) => request.method)).toEqual([
    'model.fixture.line.on_change_name', 'model.fixture.record.on_change_lines',
    'model.fixture.line.fields_get', 'model.fixture.line.default_get', 'model.fixture.line.on_change_extra',
  ])
})

it('waits for a newly added line before deciding whether a persisted parent needs a write', async () => {
  let finish!: (changes: RpcValue) => void
  const change = new Promise<RpcValue>(resolve => { finish = resolve })
  const call = vi.fn<DataSession['call']>(({ method }) => {
    switch (method) {
      case 'model.fixture.record.read': return Promise.resolve([{ id: 7, rec_name: 'Parent' }])
      case 'model.fixture.line.on_change_parent': return change
      default: return Promise.resolve(null)
    }
  })
  const group = setup({
    lines: { type: 'one2many', relation: 'fixture.line', relation_field: 'parent' },
  }, { context: {}, call })
  const [record] = group.load([7])
  await record.set({ lines: [], _timestamp: 'parent-version' }, false)
  const lines = record.fieldGetClient('lines') as Group
  lines.model.addFields({
    parent: { name: 'parent', type: 'many2one', relation: 'fixture.record', on_change: ['parent'] },
    name: { name: 'name', type: 'char' },
  })
  lines.add(lines.newRecord())

  const saving = record.save(false)
  await vi.waitFor(() => expect(call).toHaveBeenCalledWith(expect.objectContaining({
    method: 'model.fixture.line.on_change_parent',
  })))
  expect(call.mock.calls.some(([request]) => request.method.endsWith('.write'))).toBe(false)
  finish({ name: 'Computed line' })
  await saving
  expect(call).toHaveBeenLastCalledWith({
    method: 'model.fixture.record.write',
    params: [[7], { lines: [['create', [{ name: 'Computed line' }]]] }],
    context: { warehouse: 3, _timestamp: {
      'fixture.record,7': 'parent-version',
      [`fixture.line,${lines.at(0)?.id}`]: null,
    } },
  })
})

it('applies the next line edit after the previous parent response', async () => {
  let finish!: (changes: RpcValue) => void
  const response = new Promise<RpcValue>(resolve => { finish = resolve })
  let parentChanges = 0
  const call = vi.fn<DataSession['call']>(({ method }) => {
    switch (method) {
      case 'model.fixture.line.on_change_name': return Promise.resolve({})
      case 'model.fixture.record.on_change_lines':
        return ++parentChanges === 1 ? response : Promise.resolve({})
      case 'model.fixture.record.create': return Promise.resolve([7])
      default: return Promise.resolve(null)
    }
  })
  const group = setup({
    lines: { type: 'one2many', relation: 'fixture.line', on_change: ['lines'] },
  }, { context: {}, call })
  const record = group.newRecord()
  const lines = record.fieldGetClient('lines') as Group
  lines.model.addFields({ name: { name: 'name', type: 'char', on_change: ['name'] } })
  const line = lines.add(lines.newRecord(), -1, false)

  const first = line.fieldSetClient('name', 'First')
  await vi.waitFor(() => expect(call).toHaveBeenCalledWith(expect.objectContaining({
    method: 'model.fixture.record.on_change_lines',
  })))
  const second = line.fieldSetClient('name', 'Second')
  expect(line.fieldGet('name')).toBe('First')
  finish({ lines: { update: [{ id: line.id, name: 'First, normalized by parent' }] } })
  await Promise.all([first, second])
  await record.save(false)

  expect(call).toHaveBeenLastCalledWith({
    method: 'model.fixture.record.create',
    params: [[{ lines: [['create', [{ name: 'Second' }]]] }]],
    context: { warehouse: 3 },
  })
})
