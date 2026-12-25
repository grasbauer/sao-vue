// @vitest-environment jsdom

import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, test } from 'vitest'
import { Decimal } from '../../core/values/decimal'
import { Duration } from '../../core/values/duration'
import { DateOnly, DateTime, Time } from '../../core/values/temporal'
import { Group, Model } from '../../data'
import type { DataSession, FieldDescription } from '../../data'
import type { RpcValue } from '../../protocol/codec'
import { ScreenController } from '../../screens/controller'
import { parseView } from '../parser'
import { resolveWidget } from '../registry'
import type { FormView as FormViewDescriptor } from '../schema'
import { FormViewController } from './controller'
import FormView from './FormView.vue'
import { scalarFormWidgetRegistry, scalarFormWidgets } from './widgets'

function createSession(
  context: Record<string, unknown> = { language: 'en' },
  handler: (method: string, params: readonly RpcValue[]) => RpcValue | Promise<RpcValue> = () => [],
  locale?: Record<string, unknown>,
): DataSession {
  return {
    context: context as DataSession['context'],
    ...(locale ? { locale: locale as DataSession['locale'] } : {}),
    async call(request) {
      return handler(request.method, request.params ?? [])
    },
  }
}

async function createRecordSetup(
  fields: Record<string, Partial<FieldDescription>>,
  values: Record<string, unknown>,
  options: {
    id?: number
    readonly?: boolean
    context?: Record<string, unknown>
    rpc?: (method: string, params: readonly RpcValue[]) => RpcValue | Promise<RpcValue>
    locale?: Record<string, unknown>
  } = {},
) {
  const session = createSession(options.context, options.rpc, options.locale)
  const model = new Model('test.doc', session)
  const fullFields: Record<string, FieldDescription> = {}
  for (const [name, desc] of Object.entries(fields)) {
    fullFields[name] = { name, type: 'char', string: name, ...desc }
  }
  model.addFields(fullFields)
  const group = new Group(model)
  const record = group.newRecord(false, options.id ?? 1)
  group.add(record)
  for (const [key, value] of Object.entries(values)) {
    record.values[key] = value
    record.loaded[key] = true
  }
  for (const name of Object.keys(fullFields)) {
    record.loaded[name] = true
  }
  const screen = new ScreenController(group, {
    mode: ['form'],
    readonly: options.readonly,
  })
  await screen.selectRecord(record)
  return { session, model, group, record, screen, fields: fullFields }
}

function parseForm(arch: string, fields?: Record<string, FieldDescription>): FormViewDescriptor {
  const view = parseView({ type: 'form', view_id: 18, arch, fields })
  if (view.type !== 'form') throw new Error('Expected form view')
  return view
}

async function mountScalarForm(
  arch: string,
  setup: Awaited<ReturnType<typeof createRecordSetup>>,
) {
  const view = parseForm(arch, setup.fields)
  const controller = new FormViewController(view, setup.screen)
  const wrapper = mount(FormView, { props: { view, screen: setup.screen, controller } })
  await controller.display()
  await nextTick()
  await flushPromises()
  return { view, controller, wrapper }
}

describe('scalar form widget registry', () => {
  test('registers scalar widgets and resolves upstream aliases', () => {
    expect(scalarFormWidgets.char).toBeDefined()
    expect(scalarFormWidgets.text).toBeDefined()
    expect(scalarFormWidgets.boolean).toBeDefined()
    expect(scalarFormWidgets.selection).toBeDefined()
    expect(scalarFormWidgets.multiselection).toBeDefined()
    expect(scalarFormWidgets.password).toBeDefined()
    expect(scalarFormWidgets.color).toBeDefined()
    expect(scalarFormWidgets.timedelta).toBeDefined()
    expect(scalarFormWidgets.integer).toBeDefined()
    expect(scalarFormWidgets.float).toBeDefined()
    expect(scalarFormWidgets.date).toBeDefined()
    expect(scalarFormWidgets.datetime).toBeDefined()
    expect(scalarFormWidgets.time).toBeDefined()

    expect(resolveWidget(scalarFormWidgetRegistry, 'form', 'numeric')).toBe(scalarFormWidgets.float)
    expect(resolveWidget(scalarFormWidgetRegistry, 'form', 'timestamp')).toBe(scalarFormWidgets.datetime)
  })

  test('char and text widgets format, normalize newlines, and commit through the form controller', async () => {
    const setup = await createRecordSetup(
      {
        name: { type: 'char', string: 'Name', size: 12 },
        body: { type: 'text', string: 'Body' },
      },
      { name: 'Alpha', body: 'first\r\nsecond' },
    )
    const { controller, wrapper } = await mountScalarForm(
      '<form col="2"><field name="name"/><field name="body"/></form>',
      setup,
    )

    const name = wrapper.get('input[name="name"]')
    const body = wrapper.get('textarea[name="body"]')
    expect((name.element as HTMLInputElement).value).toBe('Alpha')
    expect(name.attributes('maxlength')).toBe('12')
    expect((body.element as HTMLTextAreaElement).value).toBe('first\nsecond')

    ;(name.element as HTMLInputElement).value = 'Beta'
    await name.trigger('input')
    ;(body.element as HTMLTextAreaElement).value = 'changed\r\nnewline'
    await body.trigger('input')
    expect(controller.modified).toBe(true)
    await controller.commit()

    expect(setup.record.values.name).toBe('Beta')
    expect(setup.record.values.body).toBe('changed\nnewline')
    expect(setup.record.modifiedFields.name).toBe(true)
    expect(setup.record.modifiedFields.body).toBe(true)

    wrapper.unmount()
  })

  test('boolean widget displays and commits checkbox state', async () => {
    const setup = await createRecordSetup(
      { active: { type: 'boolean', string: 'Active' } },
      { active: true },
    )
    const { wrapper } = await mountScalarForm(
      '<form col="2"><field name="active"/></form>',
      setup,
    )

    const input = wrapper.get('input[name="active"]')
    expect((input.element as HTMLInputElement).checked).toBe(true)
    await input.setValue(false)
    await flushPromises()

    expect(setup.record.values.active).toBe(false)
    expect(setup.record.modifiedFields.active).toBe(true)

    wrapper.unmount()
  })

  test('selection widget sorts options, serializes values, and commits the selected key', async () => {
    const setup = await createRecordSetup(
      {
        state: {
          type: 'selection',
          string: 'State',
          selection: [['done', 'Done'], ['draft', 'Draft'], [null, '']],
        },
      },
      { state: 'draft' },
    )
    const { controller, wrapper } = await mountScalarForm(
      '<form col="2"><field name="state"/></form>',
      setup,
    )

    const select = wrapper.get('select[name="state"]')
    const options = select.findAll('option')
    expect(options.map(option => option.text())).toEqual(['', 'Done', 'Draft'])
    expect(options.map(option => option.attributes('value'))).toEqual(['null', '"done"', '"draft"'])
    expect((select.element as HTMLSelectElement).value).toBe('"draft"')

    await select.setValue('"done"')
    await flushPromises()
    expect(setup.record.values.state).toBe('done')
    expect(setup.record.modifiedFields.state).toBe(true)

    await select.setValue('null')
    await flushPromises()
    expect(setup.record.values.state).toBeNull()
    expect(controller.modified).toBe(false)

    wrapper.unmount()
  })

  test('dynamic selection reloads when a temporal selection_change_with value changes', async () => {
    const calls: RpcValue[] = []
    const setup = await createRecordSetup(
      {
        day: { type: 'date', string: 'Day' },
        state: {
          type: 'selection',
          string: 'State',
          selection: 'select_state',
          selection_change_with: ['day'],
        },
      },
      { day: new DateOnly({ year: 2024, month: 0, day: 2 }), state: null },
      {
        rpc(method, params) {
          if (method === 'model.test.doc.select_state') {
            calls.push(params[0] ?? null)
            return [['x', 'X']]
          }
          return []
        },
      },
    )
    const { controller, wrapper } = await mountScalarForm(
      '<form col="2"><field name="day"/><field name="state"/></form>',
      setup,
    )

    expect(calls).toHaveLength(1)
    setup.record.values.day = new DateOnly({ year: 2024, month: 0, day: 3 })
    setup.record.modifiedFields.day = true
    await controller.display()
    await nextTick()
    await flushPromises()

    expect(calls).toHaveLength(2)
    expect((calls[0] as { day: DateOnly }).day.toParts()).not.toEqual((calls[1] as { day: DateOnly }).day.toParts())

    wrapper.unmount()
  })

  test('password, color, multiselection, and timedelta widgets display and commit scalar values', async () => {
    const setup = await createRecordSetup(
      {
        secret: { type: 'char', string: 'Secret' },
        color: { type: 'char', string: 'Color' },
        choices: {
          type: 'multiselection',
          string: 'Choices',
          selection: [['b', 'Beta'], ['a', 'Alpha']],
        },
        duration: { type: 'timedelta', string: 'Duration' },
      },
      {
        secret: 'abc',
        color: '#ff0000',
        choices: ['b'],
        duration: new Duration({ hours: 1 }),
      },
    )
    const { controller, wrapper } = await mountScalarForm(
      '<form col="2"><field name="secret" widget="password"/><field name="color" widget="color"/>'
      + '<field name="choices"/><field name="duration"/></form>',
      setup,
    )

    const secret = wrapper.get('input[name="secret"]')
    expect(secret.attributes('type')).toBe('password')
    await wrapper.get('.form-password button').trigger('click')
    expect(secret.attributes('type')).toBe('text')

    const color = wrapper.get('input[name="color"]')
    const picker = wrapper.get('.form-color__picker')
    expect((color.element as HTMLInputElement).value).toBe('#ff0000')
    expect((picker.element as HTMLInputElement).value).toBe('#ff0000')

    const choices = wrapper.get('select[name="choices"]')
    const options = choices.findAll('option')
    expect(options.map(option => option.text())).toEqual(['Alpha', 'Beta'])
    expect(options.map(option => (option.element as HTMLOptionElement).selected)).toEqual([false, true])

    const duration = wrapper.get('input[name="duration"]')
    expect((duration.element as HTMLInputElement).value).toBe('01:00')

    ;(secret.element as HTMLInputElement).value = 'changed'
    await secret.trigger('input')
    ;(color.element as HTMLInputElement).value = '#00ff00'
    await color.trigger('input')
    ;(duration.element as HTMLInputElement).value = '02:00'
    await duration.trigger('input')
    ;(choices.element as HTMLSelectElement).options[0].selected = true
    await choices.trigger('change')
    await controller.commit()

    expect(setup.record.values.secret).toBe('changed')
    expect(setup.record.values.color).toBe('#00ff00')
    expect(setup.record.values.choices).toEqual(['a', 'b'])
    expect((setup.record.values.duration as Duration).asSeconds()).toBe(7200)

    wrapper.unmount()
  })

  test('number widget applies factor, locale formatting, numeric alias, and divides on commit', async () => {
    const setup = await createRecordSetup(
      {
        amount: { type: 'float', string: 'Amount', digits: [16, 2] },
        cost_price: { type: 'numeric', string: 'Cost Price', digits: [null, 4] },
      },
      { amount: 1234.5, cost_price: new Decimal('10') },
    )
    const { controller, wrapper } = await mountScalarForm(
      '<form col="2"><field name="amount" widget="numeric" factor="2"/><field name="cost_price"/></form>',
      setup,
    )

    await controller.commit()
    expect(setup.record.modifiedFields.cost_price).toBeUndefined()

    const formatted = wrapper.get('input[name="amount"].form-number__text')
    const raw = wrapper.get('input[name="amount"].form-number__input')
    expect((formatted.element as HTMLInputElement).value).toBe('2,469.00')
    expect((raw.element as HTMLInputElement).value).toBe('2469.00')
    expect(raw.attributes('type')).toBe('number')
    expect(raw.attributes('tabindex')).toBeUndefined()
    expect(raw.attributes('step')).toBe('0.01')
    expect((raw.element as HTMLElement).style.display).toBe('none')

    await formatted.trigger('focusin')
    await nextTick()
    expect((raw.element as HTMLElement).style.display).not.toBe('none')
    expect((formatted.element as HTMLElement).style.display).toBe('none')
    ;(raw.element as HTMLInputElement).value = '2000'
    await raw.trigger('input')
    expect(controller.modified).toBe(true)
    await controller.commit()

    expect(setup.record.values.amount).toBe(1000)
    expect(setup.record.modifiedFields.amount).toBe(true)

    wrapper.unmount()
  })

  test('date, timestamp alias datetime, and time widgets format and commit temporal values', async () => {
    const setup = await createRecordSetup(
      {
        start: { type: 'date', string: 'Start' },
        at: { type: 'datetime', string: 'At', format: JSON.stringify('%H:%M:%S') },
        clock: { type: 'time', string: 'Clock', format: JSON.stringify('%H:%M:%S') },
      },
      {
        start: new DateOnly({ year: 2024, month: 1, day: 3 }),
        at: DateTime.fromLocal({ year: 2024, month: 1, day: 3, hour: 4, minute: 5, second: 6 }),
        clock: new Time({ hour: 4, minute: 5, second: 6 }),
      },
      { context: { language: 'en', date_format: '%Y-%m-%d' } },
    )
    const { controller, wrapper } = await mountScalarForm(
      '<form col="2"><field name="start"/><field name="at" widget="timestamp"/><field name="clock"/></form>',
      setup,
    )

    const start = wrapper.get('input[name="start"][type="text"]')
    const at = wrapper.get('input[name="at"][type="text"]')
    const clock = wrapper.get('input[name="clock"][type="text"]')
    expect((start.element as HTMLInputElement).value).toBe('2024-02-03')
    expect((at.element as HTMLInputElement).value).toBe('2024-02-03 04:05:06')
    expect((clock.element as HTMLInputElement).value).toBe('04:05:06')
    expect(wrapper.find('.form-date input[type="date"]').exists()).toBe(true)
    expect(wrapper.find('.form-datetime input[type="datetime-local"]').exists()).toBe(true)
    expect(wrapper.find('.form-time input[type="time"]').exists()).toBe(true)

    ;(start.element as HTMLInputElement).value = '2024-12-31'
    await start.trigger('input')
    ;(at.element as HTMLInputElement).value = '2024-12-31 23:59:58'
    await at.trigger('input')
    ;(clock.element as HTMLInputElement).value = '23:59:58'
    await clock.trigger('input')
    await controller.commit()

    const committedStart = setup.record.values.start
    const committedAt = setup.record.values.at
    const committedClock = setup.record.values.clock
    expect(committedStart).toBeInstanceOf(DateOnly)
    expect((committedStart as DateOnly).toParts()).toEqual({ year: 2024, month: 11, day: 31 })
    expect(committedAt).toBeInstanceOf(DateTime)
    expect((committedAt as DateTime).toLocalParts()).toMatchObject({
      year: 2024, month: 11, day: 31, hour: 23, minute: 59, second: 58,
    })
    expect(committedClock).toBeInstanceOf(Time)
    expect((committedClock as Time).toParts()).toMatchObject({ hour: 23, minute: 59, second: 58 })

    wrapper.unmount()
  })

  test('date widget displays and commits the session locale date format', async () => {
    const setup = await createRecordSetup(
      { sale_date: { type: 'date', string: 'Sale Date' } },
      { sale_date: new DateOnly({ year: 2026, month: 9, day: 16 }) },
      { context: { language: 'de' }, locale: { date: '%d.%m.%Y' } },
    )
    const { controller, wrapper } = await mountScalarForm(
      '<form><field name="sale_date"/></form>',
      setup,
    )

    const input = wrapper.get('input[name="sale_date"][type="text"]')
    expect((input.element as HTMLInputElement).value).toBe('16.10.2026')

    ;(input.element as HTMLInputElement).value = '17.10.2026'
    await input.trigger('input')
    await controller.commit()

    const committed = setup.record.values.sale_date
    expect(committed).toBeInstanceOf(DateOnly)
    expect((committed as DateOnly).toParts()).toEqual({ year: 2026, month: 9, day: 17 })

    wrapper.unmount()
  })
})
