/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it } from 'vitest'
import { DateTime } from '../core/values/temporal'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { DataRecord, getX2mSubFields, Group, Model } from './index'
import type { DataSession, RecordReadRow } from './index'

function createReadFixture(
  rowsById: Record<number, RecordReadRow>,
  options: { fail?: boolean; delayMs?: number } = {},
): {
  session: DataSession
  readCalls: Array<{ ids: number[]; fields: string[]; context: RpcObject | undefined }>
  otherCalls: RpcRequest[]
} {
  const readCalls: Array<{ ids: number[]; fields: string[]; context: RpcObject | undefined }> = []
  const otherCalls: RpcRequest[] = []

  const session: DataSession = {
    context: { language: 'en' },
    async call(request: RpcRequest): Promise<RpcValue> {
      if (options.delayMs) {
        await new Promise(resolve => setTimeout(resolve, options.delayMs))
      }
      if (request.method.endsWith('.read')) {
        const ids = (request.params?.[0] as number[]) ?? []
        const fields = (request.params?.[1] as string[]) ?? []
        readCalls.push({ ids: [...ids], fields: [...fields], context: request.context })
        if (options.fail) {
          throw new Error('Read failed')
        }
        return ids
          .map(id => rowsById[id])
          .filter((row): row is RecordReadRow => row !== undefined) as unknown as RpcValue
      }
      otherCalls.push(request)
      if (request.method.endsWith('.resources')) {
        return { attachment_count: 2, note_count: 1 }
      }
      if (request.method === 'model.ir.model.button.click.get_click') {
        return [1, 2]
      }
      return null
    },
  }

  return { session, readCalls, otherCalls }
}

describe('Record cache fixture (sao/src/model.js)', () => {
  it('prefetches sibling records outward around the requested record and caches subsequent reads', async () => {
    const rows: Record<number, RecordReadRow> = {}
    for (let id = 1; id <= 10; id++) {
      rows[id] = {
        id,
        name: `Party ${id}`,
        rec_name: `Party ${id}`,
        parent: id > 1 ? id - 1 : null,
        'parent.': id > 1 ? { rec_name: `Party ${id - 1}` } : {},
        state: 'active',
        'state:string': 'Active',
        avatar: 128,
        _timestamp: `ts-${id}`,
        _write: true,
        _delete: true,
      }
    }

    const { session, readCalls } = createReadFixture(rows)
    const model = new Model('party.party', session)
    model.addFields({
      name: { name: 'name', type: 'char', loading: 'eager' },
      parent: { name: 'parent', type: 'many2one', loading: 'eager' },
      state: { name: 'state', type: 'selection', loading: 'eager' },
      avatar: { name: 'avatar', type: 'binary', loading: 'eager' },
      notes: { name: 'notes', type: 'char', loading: 'lazy' },
    })

    // With 10 fields fetched and config.limit = 40 -> batch limit = trunc(40 / 10) = 4
    const group = new Group(model, { config: { limit: 40, displaySize: 20 } })
    group.load([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

    const target = group.get(5)!
    await target.load('name')

    expect(readCalls).toHaveLength(1)
    // Outward from index 4 (id 5): 5, 4, 6, 3 (limit = 4)
    expect(readCalls[0].ids).toEqual([5, 4, 6, 3])
    expect(readCalls[0].fields).toEqual([
      'name',
      'parent',
      'state',
      'avatar',
      'parent.rec_name',
      'state:string',
      'rec_name',
      '_timestamp',
      '_write',
      '_delete',
    ])
    // Binary fields request size in context
    expect(readCalls[0].context?.['party.party.avatar']).toBe('size')

    // Prefetched siblings are now cached — zero additional RPCs
    await group.get(4)!.load('name')
    await group.get(6)!.load('parent')
    await group.get(3)!.load('state')
    expect(readCalls).toHaveLength(1)
    expect(group.get(6)!.values['parent.']).toEqual({ rec_name: 'Party 5' })
    expect(group.get(6)!.values['state:string']).toBe('Active')
    expect(group.get(5)!.isLoaded('notes')).toBe(false)
  })

  it('serializes concurrent loads on the same group so prefetched siblings reuse one RPC', async () => {
    const { session, readCalls } = createReadFixture(
      {
        1: { id: 1, name: 'One', _timestamp: 't1', _write: true, _delete: true },
        2: { id: 2, name: 'Two', _timestamp: 't2', _write: true, _delete: true },
      },
      { delayMs: 10 },
    )
    const model = new Model('party.party', session)
    model.addFields({ name: { name: 'name', type: 'char', loading: 'eager' } })
    const group = new Group(model)
    group.load([1, 2])

    await Promise.all([group.get(1)!.load('name'), group.get(2)!.load('name')])

    expect(readCalls).toHaveLength(1)
    expect(readCalls[0].ids).toEqual([1, 2])
    expect(group.get(1)!.fieldGet('name')).toBe('One')
    expect(group.get(2)!.fieldGet('name')).toBe('Two')
  })

  it('prefetches across same-model parent children only when contexts match', async () => {
    const { session, readCalls } = createReadFixture({
      10: { id: 10, name: 'Child A', _timestamp: 't10', _write: true, _delete: true },
      11: { id: 11, name: 'Child B', _timestamp: 't11', _write: true, _delete: true },
      12: { id: 12, name: 'Child C', _timestamp: 't12', _write: true, _delete: true },
    })
    const model = new Model('product.category', session)
    model.addFields({ name: { name: 'name', type: 'char', loading: 'eager' } })

    const rootGroup = new Group(model)
    const [rootRecord] = rootGroup.load([1])

    const childGroupA = new Group(model, {
      context: { _datetime: DateTime.fromUTC({ year: 2026, month: 0, day: 1, hour: 10 }) },
    })
    childGroupA.setParent(rootRecord)
    childGroupA.load([10])

    const childGroupB = new Group(model, {
      context: { _datetime: DateTime.fromUTC({ year: 2026, month: 0, day: 1, hour: 10 }) },
    })
    childGroupB.setParent(rootRecord)
    childGroupB.load([11])

    const childGroupC = new Group(model, {
      context: { _datetime: DateTime.fromUTC({ year: 2026, month: 5, day: 15, hour: 10 }) },
    })
    childGroupC.setParent(rootRecord)
    childGroupC.load([12])

    await childGroupA.get(10)!.load('name')

    expect(readCalls).toHaveLength(1)
    expect(readCalls[0].ids).toEqual([10, 11])
    expect(childGroupB.get(11)!.isLoaded('name')).toBe(true)
    expect(childGroupC.get(12)!.isLoaded('name')).toBe(false)
  })

  it('expands visible x2m sub-fields on lazy load and sets related_read_limit', async () => {
    const subFields = getX2mSubFields(
      {
        name: 'lines',
        type: 'one2many',
        visible: true,
        views: {
          tree: {
            fields: {
              product: { name: 'product', type: 'many2one' },
              state: { name: 'state', type: 'selection' },
              taxes: {
                name: 'taxes',
                type: 'many2many',
                visible: true,
                views: {
                  tree: {
                    fields: {
                      code: { name: 'code', type: 'char' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      'lines',
    )
    expect(subFields).toEqual([
      'lines.product',
      'lines.product.rec_name',
      'lines.state',
      'lines.state:string',
      'lines.taxes',
      'lines.taxes.code',
      'lines.taxes._timestamp',
      'lines.taxes._write',
      'lines.taxes._delete',
      'lines._timestamp',
      'lines._write',
      'lines._delete',
    ])

    const { session, readCalls } = createReadFixture({
      1: {
        id: 1,
        lines: [101],
        'lines.': [{ id: 101, product: 7 }],
        _timestamp: 't1',
        _write: true,
        _delete: true,
      },
    })
    const model = new Model('sale.sale', session)
    model.addFields({
      lines: {
        name: 'lines',
        type: 'one2many',
        loading: 'lazy',
        visible: true,
        views: {
          tree: {
            fields: {
              product: { name: 'product', type: 'many2one' },
            },
          },
        },
      },
    })
    const group = new Group(model, { config: { displaySize: 15 } })
    group.load([1, 2])

    await group.get(1)!.load('lines')

    // Lazy load fetches only the requested record, not siblings
    expect(readCalls).toHaveLength(1)
    expect(readCalls[0].ids).toEqual([1])
    expect(readCalls[0].fields).toContain('lines.product.rec_name')
    expect(readCalls[0].context?.related_read_limit).toBe(15)
  })

  it('preserves dirty fields across load, keeps older timestamp, and invalidates on cancel', async () => {
    const { session, readCalls } = createReadFixture({
      1: {
        id: 1,
        name: 'Server Name',
        code: 'SRV',
        _timestamp: 'ts-newer',
        _write: true,
        _delete: true,
      },
    })
    const model = new Model('party.party', session)
    model.addFields({
      name: { name: 'name', type: 'char', loading: 'eager' },
      code: { name: 'code', type: 'char', loading: 'eager' },
    })
    const group = new Group(model)
    const [record] = group.load([1])

    record.set({ _timestamp: 'ts-older', name: 'Draft' }, false, false)
    record.fieldSetClient('name', 'Local Edit')

    await record.load('code')

    expect(record.fieldGet('name')).toBe('Local Edit')
    expect(record.fieldGet('code')).toBe('SRV')
    expect(record._timestamp).toBe('ts-older')
    expect(record.getTimestamp()).toEqual({ 'party.party,1': 'ts-older' })

    // cancel() clears cache so next load re-fetches
    record.cancel()
    expect(record.isLoaded('code')).toBe(false)
    expect(record._timestamp).toBeNull()
    await record.load('code')
    expect(readCalls).toHaveLength(2)
    expect(record.fieldGet('name')).toBe('Server Name')
    expect(record._timestamp).toBe('ts-newer')
  })

  it('marks records readonly with null fallback when read fails', async () => {
    const { session } = createReadFixture({}, { fail: true })
    const model = new Model('party.party', session)
    model.addFields({ name: { name: 'name', type: 'char', loading: 'eager' } })
    const group = new Group(model)
    const [record] = group.load([7])

    await record.load('name')

    expect(record.exception).toBe(true)
    expect(record.readonly).toBe(true)
    expect(record.isLoaded('name')).toBe(true)
    expect(record.values.name).toBeNull()
    expect(record.fieldGet('name')).toBe('')
  })

  it('caches resources and button clicks per record', async () => {
    const { session, otherCalls } = createReadFixture({})
    const model = new Model('sale.sale', session)
    const record = new DataRecord(model, 42)

    expect(await record.getResources()).toEqual({ attachment_count: 2, note_count: 1 })
    expect(await record.getResources()).toEqual({ attachment_count: 2, note_count: 1 })
    expect(otherCalls).toHaveLength(1)

    await record.getResources(true)
    expect(otherCalls).toHaveLength(2)

    expect(await record.getButtonClicks('confirm')).toEqual([1, 2])
    expect(await record.getButtonClicks('confirm')).toEqual([1, 2])
    expect(otherCalls).toHaveLength(3)
  })
})
