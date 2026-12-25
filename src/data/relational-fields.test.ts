/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { expect, it, vi } from 'vitest'
import { parseRpc, stringifyRpc } from '../protocol/codec'
import type { RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { BinaryField, DataRecord, DictField, Group, Model, One2ManyField, ReferenceField } from './index'
import type { FieldDescription } from './index'

function setup(
  fields: Record<string, FieldDescription>,
  respond: (request: RpcRequest) => RpcValue | Promise<RpcValue> = () => [],
  id: number | null = 1,
) {
  const call = vi.fn(async (request: RpcRequest) => respond(request))
  const model = new Model('test.parent', { context: { company: 1 }, call })
  model.addFields(fields)
  return { record: new DataRecord(model, id), fields: model.fields, call }
}

const childFields = {
  parent: { name: 'parent', type: 'many2one', relation: 'test.parent' },
  name: { name: 'name', type: 'char' },
  sequence: { name: 'sequence', type: 'integer' },
}

it('keeps related labels separate from RPC ids and builds parent on-change values', async () => {
  const { record, fields, call } = setup({
    owner: { name: 'owner', type: 'one2one', relation: 'party.party', required: true },
    lines: { name: 'lines', type: 'one2many', relation: 'test.line', relation_field: 'parent',
      views: { tree: { fields: childFields } } },
  })
  await record.set({ owner: 0, 'owner.': { rec_name: 'Zero' }, lines: [11],
    'lines.': [{ id: 11, parent: 1, 'parent.': { rec_name: 'Parent' } }] })
  expect(fields.owner.checkRequired(record)).toBe(true)
  expect(record.fieldGetClient('owner')).toBe('Zero')
  expect(record.fieldGet('owner')).toBe(0)
  expect(call).not.toHaveBeenCalled()
  await record.fieldSetClient('owner', [4, 'Four'])
  expect(record.get()).toEqual({ owner: 4 })
  expect(record.fieldGetClient('owner')).toBe('Four')
  const group = record.fieldGetClient('lines') as Group
  const parent = group.model.fields.parent
  expect(parent.getOnChangeValue(group.get(11)!)).toEqual({ id: 1, owner: 4 })
  await record.fieldSetClient('owner', [-3, 'Unsaved'])
  expect(record.fieldGet('owner')).toBeNull()
  expect(record.fieldGetClient('owner')).toBe('')
})

it('reads a missing related name without overwriting a later client edit', async () => {
  let resolveName!: (rows: RpcValue) => void
  const { record, call } = setup({
    owner: { name: 'owner', type: 'many2one', relation: 'party.party' },
  }, () => new Promise(resolve => { resolveName = resolve }))
  const pending = record.set({ owner: 4 })
  expect(call).toHaveBeenCalledWith({
    method: 'model.party.party.read', params: [[4], ['rec_name']], context: { company: 1 },
  })
  await record.fieldSetClient('owner', [5, 'Five'])
  resolveName([{ id: 4, rec_name: 'Four' }])
  await pending
  expect(record.fieldGetClient('owner')).toBe('Five')
})

it('does not re-mark a canceled relation when its name lookup completes', async () => {
  let resolveName!: (rows: RpcValue) => void
  const { record } = setup({
    owner: { name: 'owner', type: 'many2one', relation: 'party.party' },
  }, () => new Promise(resolve => { resolveName = resolve }))
  await record.set({ owner: 1, 'owner.': { rec_name: 'One' } }, false)

  const pending = record.fieldSetClient('owner', 2)
  record.cancel()
  resolveName([{ id: 2, rec_name: 'Two' }])
  await pending
  expect(record.get()).toEqual({})
  expect(record.modified).toBe(false)
})

it('decodes reference model/id values and picks model-specific domains and order', async () => {
  const { record, fields, call } = setup({
    origin: { name: 'origin', type: 'reference', required: true,
      domain: '{"sale.sale":[["state","=","draft"]],"party.party":[["active","=",true]]}',
      search_order: '{"sale.sale":[["number","DESC"]]}' },
  }, () => [{ id: 9, rec_name: 'S009' }])
  const origin = fields.origin as ReferenceField
  await record.set({ origin: 'sale.sale,9' })
  expect(call).toHaveBeenCalledWith({
    method: 'model.sale.sale.read', params: [[9], ['rec_name']], context: { company: 1 },
  })
  expect(origin.getClient(record)).toEqual(['sale.sale', 'S009'])
  expect(origin.get(record)).toBe('sale.sale,9')
  expect(origin.getDomain(record)).toEqual([['state', '=', 'draft']])
  expect(origin.getSearchOrder(record)).toEqual([['number', 'DESC']])
  await origin.setClient(record, ['party.party', [2, 'Party']])
  expect(origin.getClient(record)).toEqual(['party.party', 'Party'])
  expect(origin.get(record)).toBe('party.party,2')
  expect(origin.getDomain(record)).toEqual([['active', '=', true]])
  expect(origin.getSearchOrder(record)).toBeNull()
  await origin.setClient(record, 'sale.sale,-1')
  expect(origin.get(record)).toBe('sale.sale,-1')
  expect(origin.checkRequired(record)).toBe(false)
  await origin.setClient(record, [null, 'free text'])
  expect(origin.getClient(record)).toEqual([null, 'free text'])
  expect(origin.get(record)).toBeNull()
})

it('preloads an ordered group and serializes create, update, link, unlink and delete diffs', async () => {
  const { record, fields, call } = setup({
    lines: { name: 'lines', type: 'one2many', relation: 'test.line', relation_field: 'parent',
      views: { tree: { fields: childFields } } },
  })
  const lines = fields.lines as One2ManyField
  await record.set({ lines: [4, 2, 3, 1], 'lines.': [
    { id: 4, name: 'Old', sequence: 20, _timestamp: 't4' },
    { id: 2, name: 'Unlink', _timestamp: 't2' },
    { id: 3, name: 'Delete', _timestamp: 't3' },
  ] })
  const group = lines.getClient(record)
  expect(await record.childrenGroup('lines')).toBe(group)
  expect(Object.keys(record.model.fields)).toEqual(['lines'])
  expect(lines.getEval(record)).toEqual([4, 2, 3, 1])
  expect(lines.get(record)).toEqual([])
  expect(call).not.toHaveBeenCalled()
  group.load([7, 6], true)
  const update = {
    add: [[1, { name: 'New', sequence: 21 }], [0, { name: 'First', sequence: 19 }]],
    update: [{ id: 4, name: 'Changed', parent: 1, 'parent.': { rec_name: 'Parent' } }],
    remove: [2],
    delete: [3],
  }
  await lines.setOnChange(record, update)
  const ids = lines.getEval(record)
  expect(ids[0]).toBeLessThan(0)
  expect(ids[1]).toBe(4)
  expect(ids[2]).toBeLessThan(0)
  expect(ids.slice(3)).toEqual([1, 7, 6])
  expect(record.get()).toEqual({
    lines: [
      ['add', [4, 7, 6]],
      ['create', [{ name: 'First', sequence: 19 }, { name: 'New', sequence: 21 }]],
      ['write', [4], { name: 'Changed' }],
      ['remove', [2]],
      ['delete', [3]],
    ],
  })
  expect(lines.getOnChangeValue(record)).toEqual([
    { id: ids[0], name: 'First', sequence: 19 },
    { id: 4, name: 'Changed' },
    { id: ids[2], name: 'New', sequence: 21 },
    { id: 1 }, { id: 7 }, { id: 6 },
  ])
  expect(record.getTimestamp()).toMatchObject({ 'test.line,2': 't2', 'test.line,3': 't3', 'test.line,4': 't4' })
  expect(update.add[0][1]).toEqual({ name: 'New', sequence: 21 })
})

it('replaces many2many ids without treating a reordered selection as an edit', async () => {
  const { record, fields } = setup({
    tags: { name: 'tags', type: 'many2many', relation: 'test.tag' },
  })
  const tags = fields.tags as One2ManyField
  await record.set({ tags: [3, 1] })
  await tags.setClient(record, [1, 3])
  expect(tags.getEval(record)).toEqual([3, 1])
  expect(record.get()).toEqual({})
  await tags.setClient(record, [1, 2])
  expect(tags.getOnChangeValue(record)).toEqual([1, 2])
  expect(record.get()).toEqual({ tags: [['add', [1, 2]], ['remove', [3]]] })
  await tags.setClient(record, [1, 3, 2])
  expect(tags.getEval(record)).toEqual([3, 1, 2])
  expect(record.get()).toEqual({ tags: [['add', [3, 1, 2]]] })
})

it('awaits unknown collection metadata before exposing preloaded and default rows', async () => {
  const { record, fields, call } = setup({
    lines: { name: 'lines', type: 'one2many', relation: 'test.line' },
  }, ({ method }) => method === 'model.test.parent.read'
    ? [{ id: 1, lines: [4], 'lines.': [{ id: 4, name: 'Remote' }] }]
    : { name: { name: 'name', type: 'char' } })
  const lines = fields.lines as One2ManyField
  await record.load('lines')
  expect(call).toHaveBeenCalledWith({
    method: 'model.test.line.fields_get', params: [['name']], context: { company: 1 },
  })
  expect(lines.getClient(record).get(4)?.fieldGet('name')).toBe('Remote')
  await record.setDefault({ lines: [{ name: 'Default' }] })
  expect(record.get()).toEqual({ lines: [['create', [{ name: 'Default' }]]] })
})

it('orders dict keys for comparison, returns a copy and validates schema key domains', async () => {
  const { record, fields, call } = setup({
    properties: { name: 'properties', type: 'dict', schema_model: 'test.property' },
  }, ({ method }) => method.endsWith('search_get_keys')
    ? [{ name: 'a', domain: '[["a",">",0]]' }] : [{ name: 'b' }])
  const properties = fields.properties as DictField
  await record.set({ properties: { b: 'B', a: 1 } })
  expect(Object.keys(properties.get(record))).toEqual(['a', 'b'])
  Object.assign(properties.get(record), { a: 5 })
  expect(properties.get(record).a).toBe(1)
  properties.setClient(record, { a: 1, b: 'B' })
  expect(record.get()).toEqual({})
  await properties.addKeys(['a'], record)
  expect(call).toHaveBeenCalledWith({
    method: 'model.test.property.search_get_keys',
    params: [[['name', 'in', ['a']], []], 1000],
    context: { company: 1 },
  })
  expect(await properties.addNewKeys([2], record)).toEqual(['b'])
  expect(properties.validate(record)).toBe(true)
  properties.setClient(record, { a: 0 })
  expect(properties.validate(record)).toBe(false)
  expect(properties.getStateAttrs(record).invalid).toBe('domain')
})

it('reads byte data lazily from a size placeholder and preserves the exact RPC bytes', async () => {
  const wire = '{"payload":{"__class__":"bytes","base64":"AH+A/w=="}}'
  const { record, fields, call } = setup({
    payload: { name: 'payload', type: 'binary' },
  }, ({ context }) => context?.['test.parent.payload'] === 'size' ? [{ id: 1, payload: 4 }] : [parseRpc(wire)])
  await record.load('payload')
  const payload = fields.payload as BinaryField
  expect(payload.getSize(record)).toBe(4)
  expect(record.identity).toBe('{"payload":4}')
  expect(call).toHaveBeenCalledTimes(1)
  expect(call.mock.calls[0][0].context).toMatchObject({ 'test.parent.payload': 'size' })
  const data = await payload.getData(record)
  expect(data).toEqual(Uint8Array.of(0, 127, 128, 255))
  expect(call).toHaveBeenLastCalledWith({
    method: 'model.test.parent.read', params: [[1], ['payload']], context: { company: 1 },
  })
  expect(await payload.getData(record)).toBe(data)
  expect(call).toHaveBeenCalledTimes(2)
  payload.setClient(record, data)
  expect(record.get()).toEqual({})
  payload.setClient(record, Uint8Array.of(0, 127, 128, 255))
  expect(stringifyRpc(record.get() as RpcValue)).toBe(wire)
  payload.setClient(record, new Uint8Array())
  expect(payload.getSize(record)).toBe(0)
  expect(stringifyRpc(record.get() as RpcValue)).toBe('{"payload":{"__class__":"bytes","base64":""}}')
  payload.setClient(record, null)
  expect(await payload.getData(record)).toBeNull()
  expect(call).toHaveBeenCalledTimes(2)
})
