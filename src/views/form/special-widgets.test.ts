// @vitest-environment jsdom

import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, test } from 'vitest'
import { Group, Model } from '../../data'
import type { DataSession, FieldDescription } from '../../data'
import { Decoder, Encoder, Eval, parsePysonSource, stringify } from '../../domain/pyson'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import { ScreenController } from '../../screens/controller'
import { parseView } from '../parser'
import { resolveWidget } from '../registry'
import type { FormView as FormViewDescriptor } from '../schema'
import { FormViewController } from './controller'
import FormView from './FormView.vue'
import { scalarFormWidgetRegistry, scalarFormWidgets } from './widgets'

type RpcHandler = (request: { method: string; params: readonly RpcValue[]; context: RpcObject }) => RpcValue | Promise<RpcValue>

function createSession(handler: RpcHandler = () => [], context: Record<string, unknown> = { language: 'en' }): DataSession {
  return {
    context: context as DataSession['context'],
    async call(request) {
      return handler({
        method: request.method,
        params: request.params ?? [],
        context: request.context ?? {},
      })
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
    rpc?: RpcHandler
  } = {},
) {
  const session = createSession(options.rpc, options.context)
  const model = new Model('test.doc', session)
  const fullFields: Record<string, FieldDescription> = {}
  for (const [name, desc] of Object.entries(fields)) {
    fullFields[name] = { name, type: 'char', string: name, ...desc }
  }
  model.addFields(fullFields)
  const group = new Group(model)
  const record = group.newRecord(false, options.id ?? 1)
  group.add(record)
  delete record.modifiedFields.id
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
  const view = parseView({ type: 'form', view_id: 19, arch, fields })
  if (view.type !== 'form') throw new Error('Expected form view')
  return view
}

async function mountForm(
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

const schemas: RpcObject[] = [
  {
    name: 'title', type: 'char', string: 'Title', sequence: 1,
    domain: '[["active","=",true]]',
  },
  { name: 'active', type: 'boolean', string: 'Active', sequence: 2 },
  {
    name: 'state', type: 'selection', string: 'State', sequence: 3,
    selection: [['draft', 'Draft'], ['done', 'Done']],
  },
  {
    name: 'tags', type: 'multiselection', string: 'Tags', sequence: 4,
    selection: [['a', 'A'], ['b', 'B'], ['c', 'C']],
  },
]

function dictRpc(method: string): RpcValue {
  if (method === 'model.test.property.search_get_keys') return schemas as RpcValue
  if (method === 'model.test.property.get_keys') return [schemas[2]] as RpcValue
  if (method === 'model.test.property.autocomplete') return [{ id: 9, name: 'state' }]
  return []
}

describe('translation, dict, PYSON, and progress form widgets', () => {
  test('registers the new upstream form widget keys', () => {
    expect(scalarFormWidgets.dict).toBeDefined()
    expect(scalarFormWidgets.pyson).toBeDefined()
    expect(scalarFormWidgets.progressbar).toBeDefined()
    expect(resolveWidget(scalarFormWidgetRegistry, 'form', 'dict')).toBe(scalarFormWidgets.dict)
    expect(resolveWidget(scalarFormWidgetRegistry, 'form', 'pyson')).toBe(scalarFormWidgets.pyson)
    expect(resolveWidget(scalarFormWidgetRegistry, 'form', 'progressbar')).toBe(scalarFormWidgets.progressbar)
  })

  test('translated edit loads language values and writes only enabled translations', async () => {
    const calls: { method: string; params: readonly RpcValue[]; context: RpcObject }[] = []
    const setup = await createRecordSetup(
      { name: { type: 'char', string: 'Name', translate: true } },
      { name: 'Name' },
      {
        rpc(request) {
          calls.push(request)
          if (request.method === 'model.ir.lang.search') return [1, 2]
          if (request.method === 'model.ir.lang.read') {
            return [
              { id: 1, code: 'fr', name: 'French' },
              { id: 2, code: 'de', name: 'German' },
            ]
          }
          if (request.method === 'model.test.doc.read') {
            const language = String(request.context.language ?? 'en')
            if (language === 'fr') return [{ id: 1, name: request.context.fuzzy_translation ? 'Nom flou' : 'Nom' }]
            if (language === 'de') return [{ id: 1, name: 'Name DE' }]
            return [{ id: 1, name: 'Name' }]
          }
          return null
        },
      },
    )
    const { wrapper } = await mountForm('<form col="2"><field name="name"/></form>', setup)

    await wrapper.get('.form-translate__button').trigger('click')
    await flushPromises()
    await nextTick()

    const translated = wrapper.get('input[data-lang-id="1"]')
    expect((translated.element as HTMLInputElement).value).toBe('Nom flou')
    expect((translated.element as HTMLInputElement).readOnly).toBe(true)
    expect(wrapper.find('.label-warning').exists()).toBe(true)

    const editButtons = wrapper.findAll('.form-translate-dialog__row button')
    await editButtons[0].trigger('click')
    ;(translated.element as HTMLInputElement).value = 'Nom corrigé'
    await translated.trigger('input')
    await wrapper.get('.form-translate-dialog form').trigger('submit')
    await flushPromises()

    const writes = calls.filter(call => call.method === 'model.test.doc.write')
    expect(writes).toHaveLength(1)
    expect(writes[0].params).toEqual([[1], { name: 'Nom corrigé' }])
    expect(writes[0].context).toEqual({ language: 'fr', fuzzy_translation: false })

    wrapper.unmount()
  })

  test('translate dialog aborts when the record is modified while translations load', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const setup = await createRecordSetup(
      { name: { type: 'char', string: 'Name', translate: true } },
      { name: 'Name' },
      {
        async rpc(request) {
          if (request.method === 'model.ir.lang.search') return [1]
          if (request.method === 'model.ir.lang.read') return [{ id: 1, code: 'fr', name: 'French' }]
          if (request.method === 'model.test.doc.read') {
            await gate
            return [{ id: 1, name: 'Nom' }]
          }
          return null
        },
      },
    )
    const { wrapper } = await mountForm('<form col="2"><field name="name"/></form>', setup)

    await wrapper.get('.form-translate__button').trigger('click')
    await nextTick()
    setup.record.modifiedFields.name = true
    release()
    await flushPromises()
    await nextTick()

    expect(wrapper.find('.form-translate-dialog').exists()).toBe(false)
    expect(wrapper.get('.form-translate__error').text()).toContain('save the record')

    wrapper.unmount()
  })

  test('dict rows are schema-driven, validate key domains, edit, remove, and add keys', async () => {
    const setup = await createRecordSetup(
      { properties: { type: 'dict', string: 'Properties', schema_model: 'test.property' } },
      { properties: { title: 'Hello', active: true, tags: ['a', 'b'] } },
      { rpc: ({ method }) => dictRpc(method) },
    )
    const { controller, wrapper } = await mountForm('<form col="2"><field name="properties"/></form>', setup)
    await flushPromises()
    await nextTick()

    expect(wrapper.findAll('.dict-row').length).toBeGreaterThanOrEqual(3)
    const title = wrapper.get('input[name="title"]')
    const active = wrapper.get('input[name="active"][type="checkbox"]')
    expect((title.element as HTMLInputElement).value).toBe('Hello')
    expect((active.element as HTMLInputElement).checked).toBe(true)
    expect(wrapper.get('[data-key="title"]').classes()).not.toContain('has-error')
    const tags = wrapper.get('select[name="tags"]')
    const selectedTags = Array.from((tags.element as HTMLSelectElement).selectedOptions, option => option.value)
    expect(selectedTags).toEqual(['"a"', '"b"'])

    ;(title.element as HTMLInputElement).value = 'Changed'
    await title.trigger('input')
    expect(controller.modified).toBe(true)
    await title.trigger('change')
    await flushPromises()
    expect((setup.record.values.properties as Record<string, unknown>).title).toBe('Changed')

    await active.setValue(false)
    await flushPromises()
    await nextTick()
    expect((setup.record.values.properties as Record<string, unknown>).active).toBe(false)
    expect(wrapper.get('[data-key="title"]').classes()).toContain('has-error')

    const search = wrapper.get('.dict-search-row input[type="text"]')
    ;(search.element as HTMLInputElement).value = 'state'
    await search.trigger('input')
    await flushPromises()
    await search.trigger('change')
    await flushPromises()
    await nextTick()
    expect((setup.record.values.properties as Record<string, unknown>).state).toBeNull()
    expect(wrapper.find('select[name="state"]').exists()).toBe(true)

    const rows = wrapper.findAll('.dict-row')
    const stateRow = rows.find(row => row.find('select[name="state"]').exists())
    expect(stateRow).toBeDefined()
    await stateRow!.get('.dict-remove').trigger('click')
    await flushPromises()
    expect((setup.record.values.properties as Record<string, unknown>)).not.toHaveProperty('state')

    wrapper.unmount()
  })

  test('PYSON editor displays, encodes, preserves equivalent input, and validates syntax', async () => {
    const encoder = new Encoder()
    const stored = encoder.encode(new Eval('active'))
    const setup = await createRecordSetup(
      { rule: { type: 'char', string: 'Rule' } },
      { rule: stored },
    )
    const { controller, wrapper } = await mountForm(
      '<form col="2"><field name="rule" widget="pyson"/></form>',
      setup,
    )

    const input = wrapper.get('input[name="rule"]')
    const icon = wrapper.get('.pyson-validation-icon')
    expect((input.element as HTMLInputElement).value).toBe('Eval("active")')
    expect(icon.attributes('data-valid')).toBe('true')

    ;(input.element as HTMLInputElement).value = 'Equal( Eval(\'state\'), "done")'
    await input.trigger('input')
    await nextTick()
    expect(icon.attributes('data-valid')).toBe('true')
    await input.trigger('change')
    await flushPromises()

    const written = setup.record.values.rule
    expect(typeof written).toBe('string')
    expect(stringify(new Decoder({}, true).decode(String(written)))).toBe('Equal(Eval("state"), "done")')

    ;(input.element as HTMLInputElement).value = 'Equal('
    await input.trigger('input')
    await nextTick()
    expect(wrapper.get('.pyson-validation-icon').attributes('data-valid')).toBe('false')
    expect(input.attributes('aria-invalid')).toBe('true')

    ;(input.element as HTMLInputElement).value = 'Equal(Eval(\'state\'), "done")'
    await input.trigger('input')
    await controller.commit()
    expect(setup.record.values.rule).toBe(written)

    wrapper.unmount()
  })

  test('PYSON source parser handles containers, constructors, chaining, and rejects eval-only syntax', () => {
    const parsed = parsePysonSource('{active: Eval(\'active\'), states: [\'draft\', "done"], limit: 10,}') as Record<string, unknown>
    expect(parsed.active).toBeInstanceOf(Eval)
    expect(parsed.states).toEqual(['draft', 'done'])
    expect(parsed.limit).toBe(10)

    const chained = parsePysonSource('Eval(\'foo\', {}).get(\'bar\', {}).includes(\'x\')')
    expect(stringify(chained)).toBe('Eval("foo", {}).get("bar", {}).includes("x")')
    expect(() => parsePysonSource('(() => alert(1))()')).toThrow()
    expect(() => parsePysonSource('process')).toThrow()
  })

  test('progressbar renders scaled value, percent text, and ARIA state', async () => {
    const setup = await createRecordSetup(
      { completion: { type: 'float', string: 'Completion', digits: [16, 0] } },
      { completion: 0.42 },
    )
    const { wrapper } = await mountForm(
      '<form col="2"><field name="completion" widget="progressbar"/></form>',
      setup,
    )

    const progress = wrapper.get('[role="progressbar"]')
    expect(progress.attributes('aria-valuenow')).toBe('42')
    expect(progress.attributes('aria-valuemin')).toBe('0')
    expect(progress.attributes('aria-valuemax')).toBe('100')
    expect(progress.text()).toBe('42%')
    expect((progress.element as HTMLElement).style.width).toBe('42%')

    wrapper.unmount()
  })
})
