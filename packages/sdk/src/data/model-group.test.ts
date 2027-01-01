/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { Decimal } from '../core/values/decimal'
import { Duration } from '../core/values/duration'
import { DateOnly, DateTime } from '../core/values/temporal'
import { Encoder, Eval } from '../domain/pyson'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { ModelAccess } from '../services/metadata'
import {
  createEvalEnvironment,
  Group,
  Model,
} from './index'
import type { DataSession } from './index'

function createSession(
  handler: (request: RpcRequest) => RpcValue | Promise<RpcValue>,
  context: RpcObject = { language: 'en', company: 1 },
): { session: DataSession; calls: RpcRequest[] } {
  const calls: RpcRequest[] = []
  return {
    calls,
    session: {
      context,
      async call(request: RpcRequest) {
        calls.push(request)
        return handler(request)
      },
    },
  }
}

describe('Model typed read/search/copy contracts', () => {
  it('dispatches typed read, search, searchCount, searchRead, and copy RPCs', async () => {
    const { session, calls } = createSession(request => {
      switch (request.method) {
        case 'model.party.party.search':
          return [10, 20]
        case 'model.party.party.search_count':
          return 2
        case 'model.party.party.read':
          return [{ id: 10, name: 'Acme' }, { id: 20, name: 'Beta' }]
        case 'model.party.party.search_read':
          return [{ id: 10, name: 'Acme' }]
        case 'model.party.party.copy':
          return [30]
        default:
          throw new Error(`Unexpected method: ${request.method}`)
      }
    })

    const model = new Model('party.party', session)
    expect(model.addFields({ name: { name: 'name', type: 'char' } })).toEqual(['name'])
    // Re-adding merges description and does not report as newly added
    expect(model.addFields({ name: { name: 'name', type: 'char', readonly: true } })).toEqual([])
    expect(model.fields.name.description.readonly).toBe(true)

    const ids = await model.search([['active', '=', true]], {
      offset: 0,
      limit: 50,
      order: [['name', 'ASC']],
      context: { active_test: false },
    })
    expect(ids).toEqual([10, 20])
    expect(calls[0]).toEqual({
      method: 'model.party.party.search',
      params: [[['active', '=', true]], 0, 50, [['name', 'ASC']]],
      context: { active_test: false },
    })

    expect(await model.searchCount([['active', '=', true]])).toBe(2)
    expect(await model.read([10, 20], ['name'])).toEqual([
      { id: 10, name: 'Acme' },
      { id: 20, name: 'Beta' },
    ])
    expect(await model.read([], ['name'])).toEqual([])
    expect(await model.searchRead([['id', '=', 10]], ['name'], { limit: 1 })).toEqual([
      { id: 10, name: 'Acme' },
    ])

    expect(await model.copy([])).toEqual([])
    expect(await model.copy([{ id: 10 }])).toEqual([30])
    expect(calls.at(-1)).toEqual({
      method: 'model.party.party.copy',
      params: [[10], {}],
      context: undefined,
    })
  })
})

describe('Group ownership, context, readonly, and domain contracts', () => {
  it('manages record loading, preloaded rows, ownership, remove/unremove, and paths', async () => {
    const { session } = createSession(() => [])
    const saleModel = new Model('sale.sale', session)
    saleModel.addFields({
      reference: { name: 'reference', type: 'char' },
      lines: { name: 'lines', type: 'one2many' },
    })
    const lineModel = new Model('sale.line', session)
    lineModel.addFields({
      sale: { name: 'sale', type: 'many2one', relation: 'sale.sale' },
      product: { name: 'product', type: 'char' },
    })

    const onModified = vi.fn()
    const rootGroup = new Group(saleModel)
    rootGroup.screens.push({ recordModified: onModified })

    const loaded = rootGroup.load([1, 2], false, -1, {
      1: { id: 1, reference: 'S001', _timestamp: '100', _write: true, _delete: true },
      2: { id: 2, reference: 'S002', _timestamp: '101', _write: false, _delete: false },
    })
    expect(loaded).toHaveLength(2)
    expect(rootGroup.get(1)?.fieldGet('reference')).toBe('S001')
    expect(rootGroup.get(2)?.readonly).toBe(true)
    expect(rootGroup.get(2)?.deletable).toBe(false)

    // Remove & unremove persisted record
    const rec1 = rootGroup.get(1)!
    rootGroup.remove(rec1, true)
    expect(rec1.removed).toBe(true)
    expect(rec1.readonly).toBe(true)
    rootGroup.unremove(rec1)
    expect(rec1.removed).toBe(false)
    expect(rec1.readonly).toBe(false)

    // Negative ID record is immediately removed and destroyed
    const unsaved = rootGroup.newRecord()
    expect(unsaved.id).toBeLessThan(0)
    rootGroup.add(unsaved, 0)
    expect(rootGroup.at(0)).toBe(unsaved)
    rootGroup.remove(unsaved, false)
    expect(unsaved.destroyed).toBe(true)
    expect(rootGroup.includes(unsaved)).toBe(false)

    // Nested parent -> child -> grandchild ownership and path traversal
    const lineGroup = new Group(lineModel)
    lineGroup.setParent(rec1)
    lineGroup.parentName = 'sale'
    lineGroup.childName = 'lines'
    rec1.values.lines = lineGroup
    rec1.loaded.lines = true

    const line = lineGroup.newRecord()
    lineGroup.add(line)
    // Adding to child group sets parent Many2One field on child record
    expect(line.fieldGet('sale')).toBe(1)
    expect(lineGroup.rootGroup).toBe(rootGroup)
    expect(line.rootParent).toBe(rec1)
    expect(line.getPath(rootGroup)).toEqual([['lines', 1], ['', line.id]])
    expect(line.getIndexPath(rootGroup)).toEqual([0, 0])
    expect(await rootGroup.getByPath([['lines', 1], ['', line.id]])).toBe(line)
    expect(onModified).toHaveBeenCalled()
  })

  it('merges session, parent, field PYSON, group, and parentDatetimeField contexts', () => {
    const encoder = new Encoder()
    const { session } = createSession(() => [], { language: 'de', company: 1 })
    const parentModel = new Model('sale.sale', session)
    parentModel.addFields({
      company: { name: 'company', type: 'integer' },
      sale_date: { name: 'sale_date', type: 'char' },
      lines: {
        name: 'lines',
        type: 'one2many',
        context: encoder.encode({ from_parent: new Eval('company') }),
      },
    })
    const childModel = new Model('sale.line', session)
    childModel.addFields({
      description: { name: 'description', type: 'char' },
    })

    const parentGroup = new Group(parentModel, { context: { warehouse: 7 } })
    const [parent] = parentGroup.load([5], false, -1, {
      5: { id: 5, company: 42, sale_date: '2026-12-16' },
    })

    const childGroup = new Group(childModel, { context: { local_flag: true } })
    childGroup.setParent(parent)
    childGroup.parentName = 'sale'
    childGroup.childName = 'lines'
    childGroup.parentDatetimeField = 'sale_date'

    expect(childGroup.context).toEqual({
      language: 'de',
      company: 1,
      warehouse: 7,
      from_parent: 42,
      local_flag: true,
      _datetime: '2026-12-16',
    })
    expect(childGroup.localContext).toEqual({
      warehouse: 7,
      from_parent: 42,
      local_flag: true,
      _datetime: '2026-12-16',
    })
    // _datetime in context forces readonly
    expect(childGroup.readonly).toBe(true)

    // PYSON exprEval & EvalEnvironment with _parent_ reference
    const [child] = childGroup.load([9], false, -1, {
      9: { id: 9, description: 'Widget' },
    })
    const evalEnv = createEvalEnvironment(child)
    expect(evalEnv.id).toBe(9)
    expect(evalEnv.get('description')).toBe('Widget')
    expect(evalEnv.get('missing', 'fallback')).toBe('fallback')
    expect((evalEnv._parent_sale as Record<string, unknown>).company).toBe(42)

    const pysonExpr = encoder.encode({
      model: new Eval('active_model'),
      id: new Eval('active_id'),
      parentCompany: new Eval('_parent_sale.company'),
      lang: new Eval('context.language'),
    })
    expect(child.exprEval(pysonExpr)).toEqual({
      model: 'sale.line',
      id: 9,
      parentCompany: 42,
      lang: 'de',
    })
  })

  it('enforces ModelAccess readonly rules and strips readonly leaves in domain4Inversion', () => {
    const { session } = createSession(() => [])
    const access = new ModelAccess(session)
    access.set('party.party', { read: true, write: false, create: false, delete: false })

    const model = new Model('party.party', session)
    model.addFields({
      name: { name: 'name', type: 'char' },
      code: { name: 'code', type: 'char', readonly: true },
    })

    const group = new Group(model, { modelAccess: access })
    expect(group.readonly).toBe(true)
    group.skipModelAccess = true
    expect(group.readonly).toBe(false)

    group.screens.push({
      attributes: {
        domain: [
          ['name', '=', 'Acme'],
          ['code', '=', 'A01'],
        ],
      },
    })
    expect(group.domain4Inversion()).toEqual([
      [
        ['name', '=', 'Acme'],
        [],
      ],
    ])
  })

  it('executes deleteRecords with timestamps and reloads on_write targets that are not dirty', async () => {
    const { session, calls } = createSession(request => {
      if (request.method === 'model.party.party.on_write_refresh') return [1, 2, 3]
      if (request.method === 'model.party.party.delete') return null
      throw new Error(`Unexpected method: ${request.method}`)
    })

    const model = new Model('party.party', session)
    model.addFields({ name: { name: 'name', type: 'char' } })
    const group = new Group(model)
    group.onWrite = ['on_write_refresh']
    group.load([1, 2, 3], false, -1, {
      1: { id: 1, name: 'One', _timestamp: 'ts-1' },
      2: { id: 2, name: 'Two', _timestamp: 'ts-2' },
      3: { id: 3, name: 'Three', _timestamp: 'ts-3' },
    })

    // Mark record 3 dirty so reload does not discard its edits
    group.get(3)!.fieldSetClient('name', 'Three edited')

    await group.deleteRecords([group.get(1)!])

    expect(group.get(1)!.destroyed).toBe(true)
    expect(group.get(2)!.isLoaded('name')).toBe(false)
    expect(group.get(3)!.fieldGet('name')).toBe('Three edited')
    expect(calls[1]).toEqual({
      method: 'model.party.party.delete',
      params: [[1]],
      context: {
        language: 'en',
        company: 1,
        _timestamp: { 'party.party,1': 'ts-1' },
      },
    })
  })

  it('detects changes on Decimal, DateOnly, DateTime, and Duration values in setClient', () => {
    const { session } = createSession(() => [])
    const model = new Model('sale.sale', session)
    model.addFields({
      amount: { name: 'amount', type: 'numeric' },
      date: { name: 'date', type: 'date' },
      at: { name: 'at', type: 'datetime' },
      span: { name: 'span', type: 'timedelta' },
    })
    const group = new Group(model)
    const [record] = group.load([1], false, -1, {
      1: {
        id: 1,
        amount: new Decimal('10.00'),
        date: new DateOnly({ year: 2026, month: 0, day: 1 }),
        at: DateTime.fromUTC({ year: 2026, month: 0, day: 1, hour: 8 }),
        span: new Duration({ seconds: 60 }),
      },
    })

    // Identical values do not mark dirty
    record.fieldSetClient('amount', new Decimal('10.00'))
    record.fieldSetClient('date', new DateOnly({ year: 2026, month: 0, day: 1 }))
    expect(record.modified).toBe(false)

    // Changed values mark dirty and appear in get()
    record.fieldSetClient('amount', new Decimal('25.50'))
    record.fieldSetClient('date', new DateOnly({ year: 2026, month: 0, day: 2 }))
    record.fieldSetClient('at', DateTime.fromUTC({ year: 2026, month: 0, day: 1, hour: 9 }))
    record.fieldSetClient('span', new Duration({ seconds: 120 }))
    expect(record.modified).toBe(true)
    expect(Object.keys(record.get()).sort()).toEqual(['amount', 'at', 'date', 'span'])
  })

  it('preserves dirty fields when Group.load applies preloaded rows to existing records', () => {
    const { session } = createSession(() => [])
    const model = new Model('party.party', session)
    model.addFields({
      name: { name: 'name', type: 'char' },
      code: { name: 'code', type: 'char' },
    })
    const group = new Group(model)
    const [record] = group.load([1], false, -1, {
      1: { id: 1, name: 'Original', code: 'C1' },
    })
    record.fieldSetClient('name', 'Local Edit')

    group.load([1], false, -1, {
      1: { id: 1, name: 'Server Name', code: 'C2' },
    })

    expect(record.fieldGet('name')).toBe('Local Edit')
    expect(record.fieldGet('code')).toBe('C2')
    expect(record.get()).toEqual({ name: 'Local Edit' })
  })

  it('invalidates domain4Inversion cache when temporal domain values or field readonly change', () => {
    const { session } = createSession(() => [])
    const model = new Model('sale.sale', session)
    model.addFields({
      date: { name: 'date', type: 'date' },
      code: { name: 'code', type: 'char', readonly: false },
    })
    const screen = {
      attributes: {
        domain: [
          ['date', '=', new DateOnly({ year: 2026, month: 0, day: 1 })],
          ['code', '=', 'S1'],
        ] as [string, string, unknown][],
      },
    }
    const group = new Group(model)
    group.screens.push(screen)

    const first = group.domain4Inversion()
    expect(first).toEqual([[
      ['date', '=', new DateOnly({ year: 2026, month: 0, day: 1 })],
      ['code', '=', 'S1'],
    ]])

    // Changing only the DateOnly value must invalidate the cache
    screen.attributes.domain = [
      ['date', '=', new DateOnly({ year: 2026, month: 0, day: 2 })],
      ['code', '=', 'S1'],
    ]
    const second = group.domain4Inversion()
    expect(second).toEqual([[
      ['date', '=', new DateOnly({ year: 2026, month: 0, day: 2 })],
      ['code', '=', 'S1'],
    ]])

    // Marking 'code' readonly via addFields must invalidate the cache
    model.addFields({ code: { name: 'code', type: 'char', readonly: true } })
    const third = group.domain4Inversion()
    expect(third).toEqual([[
      ['date', '=', new DateOnly({ year: 2026, month: 0, day: 2 })],
      [],
    ]])
  })
})

describe('Model.searchGroup', () => {
  it('searches, instantiates and loads records in one call', async () => {
    const { session, calls } = createSession(request => {
      switch (request.method) {
        case 'model.party.party.search': return [10]
        case 'model.party.party.read':
          return [{ id: 10, name: 'Acme', rec_name: 'Acme', _timestamp: 't1' }]
        default: throw new Error(`Unexpected ${request.method}`)
      }
    })
    const model = new Model('party.party', session)
    model.addFields({ name: { name: 'name', type: 'char' } })

    const group = await model.searchGroup([['active', '=', true]])

    expect(group.length).toBe(1)
    expect(group.records[0]!.fieldGet('name')).toBe('Acme')
    expect(calls.map(call => call.method)).toEqual([
      'model.party.party.search', 'model.party.party.read',
    ])
  })
})

describe('Model create/write/delete/default_get dispatch', () => {
  it('sends create, write, delete and default_get RPCs', async () => {
    const { session, calls } = createSession(request => {
      switch (request.method) {
        case 'model.party.party.create': return [31]
        case 'model.party.party.write': return null
        case 'model.party.party.delete': return null
        case 'model.party.party.default_get': return { active: true }
        default: throw new Error(`Unexpected ${request.method}`)
      }
    })
    const model = new Model('party.party', session)

    expect(await model.create([{ name: 'Neu' }])).toEqual([31])
    await model.write([31], { name: 'Umbenannt' })
    await model.delete([31])
    expect(await model.defaultGet(['active'])).toEqual({ active: true })

    expect(calls.map(call => [call.method, call.params])).toEqual([
      ['model.party.party.create', [[{ name: 'Neu' }]]],
      ['model.party.party.write', [[31], { name: 'Umbenannt' }]],
      ['model.party.party.delete', [[31]]],
      ['model.party.party.default_get', [['active']]],
    ])
  })
})
