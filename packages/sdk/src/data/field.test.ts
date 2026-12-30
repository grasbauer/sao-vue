/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { Decimal } from '../core/values/decimal'
import { Duration } from '../core/values/duration'
import { DateOnly, DateTime, Time } from '../core/values/temporal'
import type { Domain } from '../domain'
import { Encoder, Eval } from '../domain/pyson'
import type { RpcObject } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { DataRecord, DateField, DateTimeField, FloatField, Group, Model, TimeField } from './index'
import type { DataSession, FieldDescription } from './index'

function setup(
  descriptions: Record<string, Omit<FieldDescription, 'name'>>,
  context: RpcObject = {},
  call: DataSession['call'] = async () => null,
  locale?: RpcObject,
) {
  const model = new Model('test.fields', { context, call, ...(locale ? { locale } : {}) })
  model.addFields(Object.fromEntries(Object.entries(descriptions)
    .map(([name, description]) => [name, { ...description, name } as FieldDescription])))
  const group = new Group(model)
  return { fields: model.fields, group, record: new DataRecord(model, null, group) }
}

describe('scalar field conversions', () => {
  it('uses the Char default and strips each supported side for server and client values', () => {
    const { record } = setup({
      name: { type: 'char', strip: true },
      leading: { type: 'char', strip: 'leading' },
      trailing: { type: 'char', strip: 'trailing' },
      unstripped: { type: 'custom' },
    })
    expect(record.fieldGet('name')).toBe('')
    expect(record.fieldGet('unstripped')).toBe('')
    record.set({ name: null, leading: ' x ', trailing: ' x ', unstripped: ' x ' })
    expect(record.get()).toEqual({ name: '', leading: 'x ', trailing: ' x', unstripped: ' x ' })
    record.fieldSetClient('name', '  Hello  ')
    expect(record.get().name).toBe('Hello')
    expect(record.modifiedFields.name).toBe(true)
  })

  it('clears stale selection labels and separates empty multiselection values from evaluation', () => {
    const { record } = setup({
      choice: { type: 'selection' },
      choices: { type: 'multiselection' },
    })
    const selected = ['z', 'a']
    record.set({ choice: 'a', 'choice:string': 'A', choices: selected, 'choices:string': 'Z, A' })
    expect(record.fieldGet('choices')).toEqual(['a', 'z'])
    expect(selected).toEqual(['z', 'a'])
    record.fieldSetClient('choice', 'a')
    record.fieldSetClient('choices', selected)
    expect(record.values).not.toHaveProperty('choice:string')
    expect(record.values).not.toHaveProperty('choices:string')
    expect(record.modifiedFields).toEqual({})
    record.fieldSetClient('choices', 'x')
    expect(record.fieldGetClient('choices')).toEqual(['x'])
    record.fieldSetClient('choices', null)
    expect(record.fieldGet('choices')).toBeNull()
    expect(record.getEval().choices).toEqual([])
  })

  it('normalizes Boolean client/default values and keeps false empty for required validation', () => {
    const { fields, record } = setup({ flag: { type: 'boolean', required: true } })
    expect(record.fieldGetClient('flag')).toBe(false)
    expect(fields.flag.checkRequired(record)).toBe(false)
    record.fieldSetClient('flag', 1)
    expect(record.fieldGet('flag')).toBe(true)
    expect(fields.flag.checkRequired(record)).toBe(true)
    record.fieldSetClient('flag', null)
    expect(record.fieldGet('flag')).toBe(false)
  })

  it('preserves local date/time components and registers timestamp as datetime', () => {
    const { fields, record } = setup({
      date: { type: 'date' },
      datetime: { type: 'datetime', format: '"%H:%M"' },
      timestamp: { type: 'timestamp' },
      time: { type: 'time', format: '"%H:%M:%S"' },
    })
    const date = new DateOnly({ year: 2024, month: 1, day: 29 })
    const otherDate = new DateOnly({ year: 2025, month: 0, day: 2 })
    const time = new Time({ hour: 21, minute: 5, second: 9, millisecond: 123 })
    const datetime = DateTime.combine(date, time)
    record.fieldSetClient('date', datetime)
    record.fieldSetClient('time', datetime)
    expect(record.fieldGet('date')).toEqual(date)
    expect((record.fieldGet('time') as Time).toParts()).toEqual(time.toParts())
    expect(datetime.toDate().toString()).toBe('2024-02-29')

    record.fieldSetClient('datetime', time)
    expect(record.fieldGet('datetime')).toBeNull()
    record.fieldSetClient('datetime', date)
    expect((record.fieldGet('datetime') as DateTime).toTime().toString()).toBe('00:00:00')
    record.fieldSetClient('datetime', time)
    expect((record.fieldGet('datetime') as DateTime).valueOf()).toBe(datetime.valueOf())
    record.fieldSetClient('datetime', otherDate)
    expect((record.fieldGet('datetime') as DateTime).toLocalParts())
      .toEqual({ ...otherDate.toParts(), ...time.toParts() })
    record.fieldSetClient('timestamp', date)
    expect(record.fieldGet('timestamp')).toBeInstanceOf(DateTime)
    expect((fields.datetime as DateTimeField).timeFormat(record)).toBe('%H:%M')
    expect((fields.time as TimeField).timeFormat(record)).toBe('%H:%M:%S')
    record.fieldSetClient('datetime', null)
    expect(record.fieldGet('datetime')).toBeNull()
  })

  it('parses and formats durations with the converter from group context', () => {
    const { record } = setup({ duration: { type: 'timedelta', converter: 'worktime' } },
      { worktime: { d: 8 * 3600, h: 3600, m: 60, s: 1 } })
    expect(record.fieldGetClient('duration')).toBe('')
    record.fieldSetClient('duration', '1d 01:30')
    expect((record.fieldGet('duration') as Duration).asSeconds()).toBe(34200)
    expect(record.fieldGetClient('duration')).toBe('1d 01:30')
    record.fieldSetClient('duration', '')
    expect(record.fieldGet('duration')).toBeNull()
  })

  it('distinguishes zero from null and applies digit metadata, factors and locale formatting', () => {
    const encoder = new Encoder()
    const { fields, record } = setup({
      float: { type: 'float', required: true, digits: encoder.encode([null, 3]) },
      integer: { type: 'integer', required: true },
      tiny: { type: 'float' },
      numeric: { type: 'numeric', digits: [null, 4] },
    }, { language: 'de_DE' })
    const float = fields.float as FloatField
    const numeric = fields.numeric as FloatField
    expect(float.getClient(record)).toBe('')
    expect(float.checkRequired(record)).toBe(false)
    float.setClient(record, 0)
    expect(float.checkRequired(record)).toBe(true)
    expect(float.getClient(record)).toBe('0,000')
    float.setClient(record, '123456.6', false, 100)
    expect(float.digits(record, 100)).toEqual([null, 1])
    expect(float.get(record)).toBe(1234.566)
    expect(float.getClient(record)).toBe('1.234,566')
    expect(float.getClient(record, 100, false)).toBe('123456,6')
    record.fieldSetClient('integer', '-27.9')
    expect(record.fieldGet('integer')).toBe(-27)
    record.fieldSetClient('integer', 'invalid')
    expect(record.fieldGet('integer')).toBeNull()
    record.fieldSetClient('tiny', 1e-7)
    expect(record.fieldGet('tiny')).toBe(1e-7)
    numeric.setClient(record, '123456789012345678.905', false, 100)
    expect(numeric.get(record)).toBeInstanceOf(Decimal)
    expect(numeric.getClient(record, 1, false)).toBe('1234567890123456,7891')
    expect(numeric.getClient(record, 100, false)).toBe('123456789012345678,91')
    record.fieldSetClient('numeric', '')
    expect(numeric.get(record)).toBeNull()
  })

  it('fetches and caches relation-provided digits and symbols via the session', async () => {
    const call = vi.fn(async ({ method }: RpcRequest) =>
      method.endsWith('get_digits') ? [12, 4] : ['€', -1])
    const { fields, record } = setup({
      currency: { type: 'many2one', relation: 'currency.currency' },
      amount: { type: 'numeric', digits: '"currency"' },
    }, { company: 1 }, call)
    const amount = fields.amount as FloatField
    record.set({ currency: 42, 'currency.': { rec_name: 'EUR' }, amount: new Decimal('-7.5') })
    expect(amount.digits(record)).toBeUndefined()
    expect(await amount.loadDigits(record)).toEqual([12, 4])
    expect(amount.getClient(record)).toBe('-7.5000')
    expect(await amount.loadDigits(record, 100)).toEqual([14, 2])
    expect(await amount.getSymbol(record, 'currency')).toEqual(['€', -1])
    expect(await amount.getSymbol(record, 'currency')).toEqual(['€', -1])
    expect(call.mock.calls.map(([request]) => request)).toEqual([
      { method: 'model.currency.currency.get_digits', params: [42], context: {} },
      { method: 'model.currency.currency.get_symbol', params: [42, -1], context: { company: 1 } },
    ])
  })
})

describe('scalar field context, state and validation', () => {
  it.each(['many2one', 'one2one'])('uses the %s domain for lookup, not record validation on read', async (type) => {
    const domain: Domain = [['salable', '=', true]]
    const call = vi.fn<DataSession['call']>().mockResolvedValue([{ id: 7, product: 42 }])
    const { fields, group } = setup({ product: { type, domain } }, {}, call)
    const [record] = group.load([7])

    await record.load('product')
    expect(fields.product.getDomain(record)).toEqual(domain)
    expect(record.fieldGet('product')).toBe(42)
    expect(record.modified).toBe(false)
    expect(record.invalidFields()).toEqual({})
    await group.save()
    expect(call.mock.calls.map(([request]) => request.method)).toEqual(['model.test.fields.read'])
  })

  it('merges PYSON field/search context and resolves the date pattern without mutating base context', () => {
    const encoder = new Encoder()
    const { fields, group, record } = setup({
      date: {
        type: 'date',
        context: encoder.encode({ company: new Eval('context.company'), date_format: '%d.%m.%Y' }),
        search_context: { active_test: false },
        search_order: '[["date","DESC"]]',
      },
    }, { language: 'de_DE', company: 3 })
    group.context = { warehouse: 7 }
    const date = fields.date as DateField
    expect(date.getContext(record, undefined, true))
      .toEqual({ warehouse: 7, company: 3, date_format: '%d.%m.%Y' })
    const override = { extra: 'yes' }
    expect(date.getContext(record, override)).toEqual({ extra: 'yes', company: 3, date_format: '%d.%m.%Y' })
    expect(override).toEqual({ extra: 'yes' })
    expect(date.getSearchContext(record)).toEqual({
      language: 'de_DE', company: 3, warehouse: 7, date_format: '%d.%m.%Y', active_test: false,
    })
    expect(date.getSearchOrder(record)).toEqual([['date', 'DESC']])
    expect(date.dateFormat(record)).toBe('DD.MM.YYYY')
    expect(group.context).toEqual({ language: 'de_DE', company: 3, warehouse: 7 })
  })

  it('falls back to the session locale date format without sending it in the RPC context', () => {
    const { fields, record } = setup(
      { date: { type: 'date' } },
      { language: 'de' },
      undefined,
      { date: '%d.%m.%Y' },
    )

    expect((fields.date as DateField).dateFormat(record)).toBe('DD.MM.YYYY')
    expect(record.getContext()).toEqual({ language: 'de' })
  })

  it('evaluates required and editable state per record and honors record/group readonly', () => {
    const encoder = new Encoder()
    const { fields, group, record } = setup({
      active: { type: 'boolean' },
      editable: { type: 'boolean' },
      name: { type: 'char', states: encoder.encode({
        required: new Eval('active', false), editable: new Eval('editable', false), readonly: false,
      }) },
      fixed: { type: 'char', readonly: true, required: true, states: { readonly: false } },
    })
    const { name, fixed } = fields
    record.set({ active: true, editable: true })
    name.setState(record)
    fixed.setState(record)
    expect(name.getStateAttrs(record)).toMatchObject({ required: true, readonly: false })
    expect(fixed.getStateAttrs(record).readonly).toBe(true)
    expect(record.validate(null, true)).toBe(true)
    expect(record.validate()).toBe(false)
    expect(record.invalidFields()).toEqual({ name: 'required' })
    record.fieldSetClient('editable', false)
    name.setState(record)
    expect(record.validate()).toBe(true)
    record.set({ editable: true, _write: false })
    name.setState(record)
    expect(name.getStateAttrs(record).readonly).toBe(true)
    record.set({ _write: true })
    group.parentName = 'name'
    name.setState(record)
    expect(name.getStateAttrs(record).readonly).toBe(true)
    group.parentName = ''
    group.readonly = true
    name.setState(record)
    expect(name.getStateAttrs(record).readonly).toBe(true)
  })

  it('fills a uniquely constrained screen field and marks it domain-readonly only for AND', () => {
    const { fields, group, record } = setup({
      name: { type: 'char' },
      fixed: { type: 'char', readonly: true },
    })
    group.screens.push({ attributes: { domain: [['name', '=', 'Acme']] } })
    expect(fields.name.validate(record)).toBe(true)
    expect(record.fieldGet('name')).toBe('Acme')
    fields.name.setState(record)
    expect(fields.name.getStateAttrs(record)).toMatchObject({ readonly: true, domain_readonly: true })

    group.screens.splice(0, 1, { attributes: {
      domain: ['OR', ['name', '=', 'Branch'], ['fixed', '=', 'HQ']],
    } })
    expect(fields.name.validate(record)).toBe(true)
    expect(fields.name.getStateAttrs(record).domain_readonly).toBe(false)
  })

  it('reports domain failures and does not fill a unique pre-validation/multiselection constraint', () => {
    const domain: Domain = [['amount', '>', 0]]
    const { fields, record } = setup({
      amount: { type: 'float', domain },
      level: { type: 'selection' },
      levels: { type: 'multiselection' },
    })
    record.fieldSetClient('amount', -1)
    expect(record.invalidFields()).toEqual({ amount: domain })
    record.fieldSetClient('amount', 1)
    expect(record.invalidFields()).toEqual({})
    expect(fields.level.validate(record, false, [['level', '=', 1]])).toBe(false)
    expect(record.fieldGet('level')).toBeNull()
    expect(fields.levels.validate(record, false, [['levels', 'in', [1]]])).toBe(false)
    expect(record.fieldGet('levels')).toBeNull()
  })
})
