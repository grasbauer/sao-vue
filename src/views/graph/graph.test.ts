// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { Decimal } from '../../core/values/decimal'
import { Duration } from '../../core/values/duration'
import { DateOnly, DateTime } from '../../core/values/temporal'
import { Group, Model } from '../../data'
import type { FieldDescription } from '../../data/types'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import type { GraphType } from '../schema'
import { parseView } from '../parser'
import type { GraphField, GraphView } from '../schema'
import { GraphController } from './controller'
import type { GraphData } from './controller'
import { generateColorscheme, hex2rgb, rgb2hex } from './colors'

const activeDomain = '{"__class__":"Eval","v":"active","d":false}'

function date(day: number): DateOnly {
  return new DateOnly({ year: 2024, month: 0, day })
}

function graphArch(type: GraphType, pie = false): string {
  const typeAttribute = type === 'vbar' ? '' : ` type="${type}"`
  const series = pie
    ? '<field name="amount" key="total"/>'
    : `<field name="amount" key="total"/><field name="#" string="Count"/><field name="amount" key="active_total" string="Active" domain='${activeDomain}'/>`
  return `<graph${typeAttribute} color="blue"><x><field name="date"/></x><y>${series}</y></graph>`
}

function setup(type: GraphType = 'vbar', options: { pie?: boolean; xType?: 'date' | 'datetime' | 'char' | 'boolean' } = {}) {
  const fields: Record<string, FieldDescription> = {
    date: { name: 'date', type: options.xType ?? 'date', string: 'Date' },
    amount: { name: 'amount', type: 'numeric', string: 'Amount' },
    active: { name: 'active', type: 'boolean', string: 'Active' },
  }
  const calls: RpcValue[] = []
  const session = {
    context: { language: 'en', date_format: '%d/%m/%Y', company: 1 } as RpcObject,
    userId: 7,
    async call(): Promise<RpcValue> {
      calls.push(null)
      return []
    },
  }
  const model = new Model('test.graph', session)
  model.addFields(fields)
  const group = new Group(model, { context: { active_id: 99, active_ids: [99], company: 3 } })
  const records = group.load([1, 2, 3])
  const rows = [
    { date: date(1), amount: 10, active: true },
    { date: date(1), amount: 5, active: false },
    { date: date(2), amount: -3, active: true },
  ]
  for (const [index, record] of records.entries()) {
    Object.assign(record.values, rows[index])
    for (const name of Object.keys(fields)) record.loaded[name] = true
  }
  const view = parseView({
    type: 'graph', view_id: 21, fields, arch: graphArch(type, options.pie ?? false),
  }) as GraphView
  const openKeyword = vi.fn()
  const screen = { model, group, context: session.context }
  const controller = new GraphController(view, screen, { openKeyword, userId: 7 })
  return { calls, controller, fields, group, model, openKeyword, records, screen, view }
}

describe('graph data pipeline', () => {
  it('loads x/y fields and aggregates the pinned dataset with count and PYSON-domain series', async () => {
    const { controller, records } = setup()
    const loadSpies = records.map(record => vi.spyOn(record, 'load'))

    const data = await controller.updateData()

    expect(data).toEqual({
      columns: [
        ['labels', '2024-01-01', '2024-01-02'],
        ['total', 15, -3],
        ['#', 2, 1],
        ['active_total', 10, -3],
      ],
      names: { total: 'Amount', '#': 'Count', active_total: 'Active' },
    })
    expect(controller.ids).toEqual({
      '2024-01-01': [1, 2],
      '2024-01-02': [3],
    })
    for (const spy of loadSpies) {
      expect(spy).toHaveBeenCalledWith('date')
      expect(spy).toHaveBeenCalledWith('amount')
    }
  })


  it('groups categories named like inherited object properties', async () => {
    const { controller, records } = setup('vbar', { xType: 'char' })
    records[0].values.date = 'constructor'
    records[1].values.date = 'constructor'
    records[2].values.date = 'prototype'

    const data = await controller.updateData()

    expect(data.columns[0]).toEqual(['labels', 'constructor', 'prototype'])
    expect(controller.ids.constructor).toEqual([1, 2])
    expect(controller.ids.prototype).toEqual([3])
  })


  it('keeps falsy category labels as distinct indexed positions', async () => {
    const { controller, records } = setup('vbar', { xType: 'char' })
    const values = [null, false, '']
    for (const [index, record] of records.entries()) {
      vi.spyOn(record, 'fieldGetClient').mockReturnValue(values[index])
    }

    const data = await controller.updateData()
    const config = controller.bbConfig(data)

    expect(data.columns[0]).toEqual(['labels', null, false, ''])
    expect(config.data?.x).toBeUndefined()
    expect(config.axis).toMatchObject({
      x: { type: 'category', categories: ['', 'false', ''] },
    })
  })


  it('keeps records without a date in pie aggregates', async () => {
    const { controller, records } = setup('pie', { pie: true })
    records[0].values.date = null

    const data = await controller.updateData()
    const config = controller.bbConfig(data)

    expect(data.columns[0]).toEqual(['labels', null, '2024-01-01', '2024-01-02'])
    expect(config.data?.columns).toEqual([[0, 10], [1, 5], [2, -3]])
    expect(controller.ids['0']).toEqual([1])
  })

  it('omits invalid temporal x values without dropping later valid rows', async () => {
    const { controller, records } = setup()
    records[0].values.date = null

    const data = await controller.updateData()

    expect(data.columns[0]).toEqual(['labels', '2024-01-01', '2024-01-02'])
    expect(data.columns[1]).toEqual(['total', 5, -3])
    expect(controller.ids['2024-01-01']).toEqual([2])
  })

  it('converts durations and decimals to numeric chart values', async () => {
    const { controller, records, view } = setup()
    records[0].values.amount = new Duration({ hours: 1 })
    records[1].values.amount = new Decimal('2.5')
    records[2].values.amount = null
    const series = view.y as GraphField[]
    series.splice(1)

    const data = await controller.updateData()
    expect(data.columns[1]).toEqual(['total', 3602.5, 0])
  })

  it('evaluates series domains with session user and record field values', () => {
    const { controller, records } = setup()
    expect(controller.evaluateDomain(records[0], activeDomain)).toBe(true)
    expect(controller.evaluateDomain(records[1], activeDomain)).toBe(false)
    expect(controller.evaluateDomain(records[0], '[{"__class__":"Equal","s1":{"__class__":"Eval","v":"_user"},"s2":7}]')).toBe(true)
  })
})

describe('graph billboard configuration', () => {
  async function configured(type: GraphType): Promise<{ config: ReturnType<GraphController['bbConfig']>; data: GraphData }> {
    const { controller } = setup(type, { pie: type === 'pie' })
    const data = await controller.updateData()
    return { config: controller.bbConfig(data), data }
  }

  it('configures vertical bars on a formatted timeseries axis', async () => {
    const { config } = await configured('vbar')
    expect(config.data).toMatchObject({
      type: 'bar', x: 'labels', xFormat: '%Y-%m-%d',
    })
    expect(config.axis).toMatchObject({ x: { type: 'timeseries' } })
    const axis = config.axis as { x: { tick: { format: (value: unknown) => string } } }
    expect(axis.x.tick.format(new Date(2024, 0, 1))).toBe('01/01/2024')
    expect(config.axis?.rotated).toBeUndefined()
  })

  it('configures horizontal bars by rotating the axis', async () => {
    const { config } = await configured('hbar')
    expect(config.data?.type).toBe('bar')
    expect(config.axis?.rotated).toBe(true)
  })

  it('configures lines with nulls connected', async () => {
    const { config } = await configured('line')
    expect(config.data?.type).toBe('line')
    expect(config.line?.connectNull).toBe(true)
  })

  it('configures pie slices from indexed labels without an axis', async () => {
    const { config } = await configured('pie')
    expect(config.data).toMatchObject({
      type: 'pie',
      columns: [[0, 15], [1, -3]],
      names: { 0: '01/01/2024', 1: '02/01/2024' },
      order: null,
    })
    expect(config.data?.x).toBeUndefined()
    expect(config.axis).toBeUndefined()
  })

  it('generates the upstream color scheme and honors series color overrides', async () => {
    const { controller, view } = setup()
    Object.assign(view.y[0].attributes, { color: '#123456' })
    const data = await controller.updateData()
    const config = controller.bbConfig(data)
    const color = config.data?.color
    expect(typeof color).toBe('function')
    if (typeof color !== 'function') throw new Error('Expected a color function')
    const colorFn = color as unknown as (defaultColor: string, column: unknown) => string
    expect(colorFn('#000000', { id: 'total' })).toBe('#123456')
    expect(colorFn('#000000', { id: '#' })).not.toBe('#000000')
  })
})

describe('graph data table', () => {
  it('lists the aggregated values chronologically and drills down from a row', async () => {
    const { controller, openKeyword, records } = setup()
    records[0].values.date = new DateOnly({ year: 2024, month: 1, day: 1 })
    const table = controller.table(await controller.updateData())

    expect(table.xLabel).toBe('Date')
    expect(table.rows.map(row => [row.label, row.values[0]])).toEqual([
      ['01/01/2024', '5'], ['02/01/2024', '-3'], ['01/02/2024', '10'],
    ])
    await controller.open(table.rows[0].key)
    expect(openKeyword).toHaveBeenCalledOnce()
  })

  it('keys pie rows by slice so that a row opens the slice records', async () => {
    const { controller, openKeyword } = setup('pie', { pie: true })
    const table = controller.table(await controller.updateData())

    await controller.open(table.rows[0].key)

    expect(openKeyword).toHaveBeenCalledExactlyOnceWith('graph_open', {
      model: 'test.graph', id: 1, ids: [1, 2],
    }, { company: 3 }, false)
  })
})

describe('graph click actions', () => {
  it('opens graph_open for all records aggregated under a cartesian x value', async () => {
    const { controller, openKeyword } = setup()
    await controller.updateData()

    await controller.action({ x: '2024-01-01' })

    expect(openKeyword).toHaveBeenCalledExactlyOnceWith('graph_open', {
      model: 'test.graph', id: 1, ids: [1, 2],
    }, { company: 3 }, false)
  })

  it('opens pie slices through their formatted display label', async () => {
    const { controller, openKeyword } = setup('pie', { pie: true })
    await controller.updateData()

    await controller.action({ name: '01/01/2024' })

    expect(openKeyword).toHaveBeenCalledExactlyOnceWith('graph_open', {
      model: 'test.graph', id: 1, ids: [1, 2],
    }, { company: 3 }, false)
  })

  it('keeps pie slices distinct when their formatted labels match', async () => {
    const { controller, openKeyword, records } = setup('pie', { pie: true, xType: 'datetime' })
    records[0].values.date = DateTime.fromUTC({ year: 2024, month: 0, day: 1, hour: 12 })
    records[1].values.date = DateTime.fromUTC({ year: 2024, month: 0, day: 1, hour: 12, millisecond: 1 })
    records[2].values.date = DateTime.fromUTC({ year: 2024, month: 0, day: 2, hour: 12 })
    await controller.updateData()

    await controller.action({ id: '0', index: 0, name: '01/01/2024 12:00:00' })
    expect(openKeyword).toHaveBeenCalledExactlyOnceWith('graph_open', {
      model: 'test.graph', id: 1, ids: [1],
    }, { company: 3 }, false)

    openKeyword.mockClear()
    await controller.action({ id: '1', index: 0, name: '01/01/2024 12:00:00' })
    expect(openKeyword).toHaveBeenCalledExactlyOnceWith('graph_open', {
      model: 'test.graph', id: 2, ids: [2],
    }, { company: 3 }, false)
  })

  it('canonicalizes datetime click keys before looking up record ids', async () => {
    const { controller, openKeyword, records } = setup('vbar', { xType: 'datetime' })
    for (const record of records) {
      record.values.date = DateTime.fromUTC({ year: 2024, month: 0, day: 1, hour: 12 })
    }
    await controller.updateData()

    await controller.action({ x: new Date(2024, 0, 1, 12) })

    expect(openKeyword).toHaveBeenCalledExactlyOnceWith('graph_open', {
      model: 'test.graph', id: 1, ids: [1, 2, 3],
    }, { company: 3 }, false)
  })


  it('maps billboard category indexes back to their original x values', async () => {
    const { controller, openKeyword, records } = setup('vbar', { xType: 'char' })
    records[0].values.date = 'constructor'
    records[1].values.date = 'constructor'
    records[2].values.date = 'prototype'
    await controller.updateData()

    await controller.action({ x: 1 })

    expect(openKeyword).toHaveBeenCalledExactlyOnceWith('graph_open', {
      model: 'test.graph', id: 3, ids: [3],
    }, { company: 3 }, false)
  })

  it('does nothing for a click outside aggregated data', async () => {
    const { controller, openKeyword } = setup()
    await controller.updateData()
    await controller.action({ x: '2024-01-03' })
    expect(openKeyword).not.toHaveBeenCalled()
  })
})

describe('ported color helpers', () => {
  it('round-trips rgb values and generates deterministic scheme keys', () => {
    expect(hex2rgb('#267f82')).toEqual([38 / 255, 127 / 255, 130 / 255])
    expect(rgb2hex(hex2rgb('#267f82'))).toBe('#267f82')
    expect(generateColorscheme('blue', ['a', 'b'], 0.2)).toEqual(generateColorscheme('blue', ['a', 'b'], 0.2))
    expect(Object.keys(generateColorscheme('blue', ['a', 'b'], 0.2))).toEqual(['a', 'b'])
    expect(generateColorscheme('#635bff', ['a', 'b'], 0.2).a).toBe('#635bff')
    expect(generateColorscheme('#ff0000', ['a'], 0.2).a).toBe('#ff0000')
  })
})
