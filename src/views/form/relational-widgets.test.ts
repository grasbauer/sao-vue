// @vitest-environment jsdom

/* global HTMLDialogElement, Event */
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Group, Model } from '../../data'
import type { DataSession, FieldDescription } from '../../data'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import { ScreenController } from '../../screens/controller'
import type { ModelAccessProvider } from '../../services/metadata'
import { parseView } from '../parser'
import type { FormView as FormViewDescriptor } from '../schema'
import { FormViewController } from './controller'
import FormView from './FormView.vue'
import { relationalFormWidgets, scalarFormWidgetRegistry } from './widgets'

const treeDefinition = {
  type: 'tree',
  view_id: null,
  arch: '<tree><field name="name"/></tree>',
  fields: {
    name: { name: 'name', type: 'char', string: 'Name' },
  },
} as const

const formDefinition = {
  type: 'form',
  view_id: null,
  arch: '<form><field name="name"/></form>',
  fields: {
    name: { name: 'name', type: 'char', string: 'Name', required: true },
  },
} as const

const relationViews = {
  tree: treeDefinition,
  form: formDefinition,
}

function createSession(
  handler: (method: string, params: readonly RpcValue[], context?: RpcObject) => RpcValue | Promise<RpcValue> = () => [],
): DataSession {
  return {
    context: { language: 'en' },
    async call(request) {
      return handler(request.method, request.params ?? [], request.context)
    },
  }
}

async function createRecordSetup(
  fields: Record<string, Partial<FieldDescription>>,
  values: Record<string, unknown>,
  options: {
    id?: number
    readonly?: boolean
    access?: ModelAccessProvider
    rpc?: (method: string, params: readonly RpcValue[], context?: RpcObject) => RpcValue | Promise<RpcValue>
  } = {},
) {
  const session = createSession(options.rpc)
  const model = new Model('test.doc', session)
  const fullFields: Record<string, FieldDescription> = {}
  for (const [name, desc] of Object.entries(fields)) {
    fullFields[name] = { name, type: 'char', string: name, ...desc }
  }
  model.addFields(fullFields)
  const group = new Group(model, { modelAccess: options.access })
  const record = group.newRecord(false, options.id ?? 1)
  group.add(record)
  for (const [key, value] of Object.entries(values)) {
    record.values[key] = value
    record.loaded[key] = true
  }
  for (const name of Object.keys(fullFields)) record.loaded[name] = true
  const screen = new ScreenController(group, {
    mode: ['form'],
    readonly: options.readonly,
  })
  await screen.selectRecord(record)
  return { session, model, group, record, screen, fields: fullFields }
}

function parseForm(arch: string, fields?: Record<string, FieldDescription>): FormViewDescriptor {
  const view = parseView({ type: 'form', view_id: 21, arch, fields })
  if (view.type !== 'form') throw new Error('Expected form view')
  return view
}

async function mountRelationalForm(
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

function partyField(extra: Partial<FieldDescription> = {}): Partial<FieldDescription> {
  return {
    type: 'many2one',
    string: 'Party',
    relation: 'test.party',
    views: relationViews,
    ...extra,
  }
}

function relationRpc(overrides: Record<string, RpcValue | Promise<RpcValue> | ((params: readonly RpcValue[]) => RpcValue | Promise<RpcValue>)> = {}) {
  const calls: { method: string; params: readonly RpcValue[]; context?: RpcObject }[] = []
  const handler = (method: string, params: readonly RpcValue[], context?: RpcObject) => {
    calls.push({ method, params, context })
    const override = overrides[method]
    if (override !== undefined) return typeof override === 'function' ? override(params) : override
    if (method === 'model.test.party.autocomplete') {
      return [
        { id: 7, name: 'Alpha', defaults: null },
        { id: null, name: 'Al', defaults: { name: 'Al' } },
      ]
    }
    if (method === 'model.test.party.search') return [7]
    if (method === 'model.test.party.search_count') return 1
    if (method === 'model.test.party.read') {
      return (params[0] as number[]).map(id => ({ id, name: 'Alpha', rec_name: 'Alpha' }))
    }
    if (method === 'model.test.party.default_get') return { name: context?.default_rec_name ?? '' }
    if (method === 'model.test.party.create') return [9]
    if (method === 'model.test.party.write') return null
    if (method.endsWith('.fields_view_get')) throw new Error(`unexpected view fetch ${method}`)
    return []
  }
  return { calls, handler }
}

async function settle(times = 4): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await flushPromises()
    await nextTick()
  }
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true }
  HTMLDialogElement.prototype.close = function close() {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  vi.useRealTimers()
})

describe('relational form widgets', () => {
  test('registers many2one, one2one and reference widgets', () => {
    expect(relationalFormWidgets.many2one).toBeDefined()
    expect(relationalFormWidgets.one2one).toBeDefined()
    expect(relationalFormWidgets.reference).toBeDefined()
    expect(scalarFormWidgetRegistry.form?.many2one).toBe(relationalFormWidgets.many2one)
  })

  test('displays a many2one record name and clears it with the secondary action', async () => {
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: 7, 'party.': { rec_name: 'Alpha' } },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)

    const input = wrapper.get('input[name="party"]')
    expect((input.element as HTMLInputElement).value).toBe('Alpha')
    expect(wrapper.get('.form-relational__button-primary').attributes('aria-label')).toBe('Open the record')
    expect(wrapper.get('.form-relational__button-secondary').attributes('aria-label')).toBe('Clear the field')

    await wrapper.get('.form-relational__button-secondary').trigger('click')
    await flushPromises()
    expect(setup.record.values.party).toBeNull()
    expect((input.element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('.form-relational__button-secondary').attributes('aria-label')).toBe('Search a record')

    wrapper.unmount()
  })

  test('completion searches with domain, context and order and selects a match', async () => {
    vi.useFakeTimers()
    const { calls, handler } = relationRpc()
    const setup = await createRecordSetup(
      {
        party: partyField({
          domain: [['active', '=', true]],
          search_context: { company: 4 },
          search_order: [['name', 'ASC']],
        }),
      },
      { party: null, 'party.': { rec_name: '' } },
      { rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')

    ;(input.element as HTMLInputElement).value = 'Al'
    await input.trigger('input')
    vi.advanceTimersByTime(300)
    await flushPromises()
    await nextTick()

    const autocomplete = calls.find(call => call.method === 'model.test.party.autocomplete')
    expect(autocomplete).toBeDefined()
    expect(autocomplete?.params[0]).toBe('Al')
    expect(autocomplete?.params[1]).toEqual([['active', '=', true]])
    expect(autocomplete?.params[3]).toEqual([['name', 'ASC']])
    expect(autocomplete?.context).toMatchObject({ company: 4 })

    const entries = wrapper.findAll('.dropdown-completion li.completion a')
    expect(entries.map(entry => entry.text())).toEqual(['Alpha', 'Create "Al"...'])
    await entries[0].trigger('click')
    await flushPromises()

    expect(setup.record.values.party).toBe(7)
    expect((setup.record.values['party.'] as RpcObject).rec_name).toBe('Alpha')
    expect((input.element as HTMLInputElement).value).toBe('Alpha')
    expect(wrapper.find('.dropdown-completion').exists()).toBe(false)

    wrapper.unmount()
  })

  test('lookup opens the search dialog with the typed filter and applies the chosen record', async () => {
    const { calls, handler } = relationRpc()
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: null, 'party.': { rec_name: '' } },
      { rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')
    ;(input.element as HTMLInputElement).value = 'Alp'
    await input.trigger('input')

    await wrapper.get('.form-relational__button-secondary').trigger('click')
    await settle()

    const dialog = wrapper.find('.sao-window-search')
    expect(dialog.exists()).toBe(true)
    const searchCall = calls.find(call => call.method === 'model.test.party.search')
    expect(String(searchCall?.params[0])).toContain('rec_name')
    const row = wrapper.find('.sao-window-search tbody tr')
    expect(row.text()).toContain('Alpha')
    await row.trigger('click')
    await wrapper.find('.sao-window-search form').trigger('submit')
    await settle()

    expect(setup.record.values.party).toBe(7)
    expect((setup.record.values['party.'] as RpcObject).rec_name).toBe('Alpha')

    wrapper.unmount()
  })

  test('dialog selection displays the canonical client name after the field change', async () => {
    const { handler } = relationRpc()
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: null, 'party.': { rec_name: '' } },
      { rpc: handler },
    )
    const party = setup.model.fields.party
    const originalSetClient = party.setClient.bind(party)
    party.setClient = async (record, value, forceChange = false) => {
      await originalSetClient(record, value, forceChange)
      ;(record.values['party.'] as { rec_name: unknown }).rec_name = 'Canonical Alpha'
    }
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')
    ;(input.element as HTMLInputElement).value = 'Alp'
    await input.trigger('input')

    await wrapper.get('.form-relational__button-secondary').trigger('click')
    await settle()
    await wrapper.find('.sao-window-search tbody tr').trigger('click')
    await wrapper.find('.sao-window-search form').trigger('submit')
    await settle()

    expect(setup.record.values.party).toBe(7)
    expect((input.element as HTMLInputElement).value).toBe('Canonical Alpha')

    wrapper.unmount()
  })

  test('F3 creates a record through the form dialog and fills the field', async () => {
    const { calls, handler } = relationRpc()
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: null, 'party.': { rec_name: '' } },
      { rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')
    ;(input.element as HTMLInputElement).value = 'New Party'
    await input.trigger('input')
    await input.trigger('keydown', { key: 'F3' })
    await settle(8)

    expect(wrapper.find('.sao-window-form').exists()).toBe(true)
    const name = wrapper.find('.sao-window-form input[name="name"]')
    expect((name.element as HTMLInputElement).value).toBe('New Party')
    await wrapper.find('.sao-window-form form').trigger('submit')
    await settle(8)

    expect(calls.some(call => call.method === 'model.test.party.create')).toBe(true)
    expect(setup.record.values.party).toBe(9)
    expect((setup.record.values['party.'] as RpcObject).rec_name).toBe('Alpha')

    wrapper.unmount()
  })


  test('a failed create default lookup unblocks later lookup', async () => {
    const { handler } = relationRpc({
      'model.test.party.default_get': () => { throw new Error('default_get failed') },
    })
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: null, 'party.': { rec_name: '' } },
      { rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')
    ;(input.element as HTMLInputElement).value = 'Broken'
    await input.trigger('input')
    await input.trigger('keydown', { key: 'F3' })
    await settle(8)

    expect(wrapper.find('.sao-window-form').exists()).toBe(false)

    await wrapper.get('.form-relational__button-secondary').trigger('click')
    await settle()
    expect(wrapper.find('.sao-window-search').exists()).toBe(true)

    wrapper.unmount()
  })


  test('save is ignored while create defaults are still loading', async () => {
    let releaseDefaults: (value: RpcObject) => void = () => undefined
    const defaultsPending = new Promise<RpcObject>(resolve => {
      releaseDefaults = resolve
    })
    const { calls, handler } = relationRpc({
      'model.test.party.default_get': () => defaultsPending,
    })
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: null, 'party.': { rec_name: '' } },
      { rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')
    ;(input.element as HTMLInputElement).value = 'Slow create'
    await input.trigger('input')
    await input.trigger('keydown', { key: 'F3' })
    await settle(3)

    expect(wrapper.find('.sao-window-form').exists()).toBe(true)
    await wrapper.find('.sao-window-form form').trigger('submit')
    await settle(3)
    releaseDefaults({ name: 'Slow create' })
    await settle(8)

    expect(wrapper.find('.sao-window-form').exists()).toBe(true)
    expect((wrapper.find('.sao-window-form input[name="name"]').element as HTMLInputElement).value).toBe('Slow create')
    await wrapper.find('.sao-window-form form').trigger('submit')
    await settle(8)
    expect(calls.some(call => call.method === 'model.test.party.create')).toBe(true)
    expect(setup.record.values.party).toBe(9)

    wrapper.unmount()
  })

  test('primary action opens the target record and saves edits back to the field', async () => {
    const { calls, handler } = relationRpc()
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: 7, 'party.': { rec_name: 'Alpha' } },
      { rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)

    await wrapper.get('.form-relational__button-primary').trigger('click')
    await settle(8)

    const dialog = wrapper.find('.sao-window-form')
    expect(dialog.exists()).toBe(true)
    const name = wrapper.find('.sao-window-form input[name="name"]')
    expect((name.element as HTMLInputElement).value).toBe('Alpha')
    await name.setValue('Alpha Changed')
    await wrapper.find('.sao-window-form form').trigger('submit')
    await settle(8)

    expect(calls.some(call => call.method === 'model.test.party.write')).toBe(true)
    expect(setup.record.values.party).toBe(7)
    expect((setup.record.values['party.'] as RpcObject).rec_name).toBe('Alpha')

    wrapper.unmount()
  })

  test('read and create access disable lookup and creation affordances', async () => {
    const access: ModelAccessProvider = {
      get: model => model === 'test.party'
        ? { read: false, write: false, create: false, delete: false }
        : undefined,
    }
    const { calls, handler } = relationRpc()
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: null, 'party.': { rec_name: '' } },
      { access, rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')
    ;(input.element as HTMLInputElement).value = 'Alp'
    await input.trigger('input')
    await input.trigger('keydown', { key: 'F2' })
    await input.trigger('keydown', { key: 'F3' })
    await settle()

    expect(wrapper.find('.sao-window-search').exists()).toBe(false)
    expect(wrapper.find('.sao-window-form').exists()).toBe(false)
    expect(calls.some(call => call.method === 'model.test.party.search')).toBe(false)
    expect(wrapper.find('.dropdown-completion .action-create').exists()).toBe(false)

    wrapper.unmount()
  })

  test('Tab activates lookup with completion and Enter activates it when completion is disabled', async () => {
    const { handler } = relationRpc()
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: null, 'party.': { rec_name: '' } },
      { rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')
    ;(input.element as HTMLInputElement).value = 'Alp'
    await input.trigger('input')
    await input.trigger('keydown', { key: 'Tab' })
    await settle()
    expect(wrapper.find('.sao-window-search').exists()).toBe(true)
    await wrapper.find('.sao-window-search').trigger('cancel')
    wrapper.unmount()

    const disabledSetup = await createRecordSetup(
      { party: partyField({ completion: '0' }) },
      { party: null, 'party.': { rec_name: '' } },
      { rpc: handler },
    )
    const disabled = await mountRelationalForm('<form><field name="party" completion="0"/></form>', disabledSetup)
    const disabledInput = disabled.wrapper.get('input[name="party"]')
    ;(disabledInput.element as HTMLInputElement).value = 'Alp'
    await disabledInput.trigger('input')
    await disabledInput.trigger('keydown', { key: 'Enter' })
    await settle()
    expect(disabled.wrapper.find('.sao-window-search').exists()).toBe(true)
    disabled.wrapper.unmount()
  })

  test('completion dropdown applies read and create access to its actions', async () => {
    vi.useFakeTimers()
    const access: ModelAccessProvider = {
      get: model => model === 'test.party'
        ? { read: false, write: false, create: false, delete: false }
        : undefined,
    }
    const { handler } = relationRpc()
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: null, 'party.': { rec_name: '' } },
      { access, rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')
    ;(input.element as HTMLInputElement).value = 'Al'
    await input.trigger('input')
    vi.advanceTimersByTime(300)
    await flushPromises()
    await nextTick()

    expect(wrapper.find('.dropdown-completion').exists()).toBe(true)
    expect(wrapper.find('.dropdown-completion .action-search').exists()).toBe(false)
    expect(wrapper.find('.dropdown-completion .action-create').exists()).toBe(false)
    expect(wrapper.findAll('.dropdown-completion li.completion')).toHaveLength(1)

    wrapper.unmount()
  })

  test('backspace and delete clear a targeted editable record', async () => {
    const setup = await createRecordSetup(
      { party: partyField() },
      { party: 7, 'party.': { rec_name: 'Alpha' } },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')

    await input.trigger('keydown', { key: 'Backspace' })
    await flushPromises()
    expect(setup.record.values.party).toBeNull()

    setup.record.values.party = 7
    ;(setup.record.values['party.'] as { rec_name: unknown }).rec_name = 'Alpha'
    setup.record.modifiedFields.party = false
    await input.trigger('keydown', { key: 'Delete' })
    await flushPromises()
    expect(setup.record.values.party).toBeNull()

    wrapper.unmount()
  })

  test('reference widget selects models, clears on model change and resolves the selected model', async () => {
    const setup = await createRecordSetup(
      {
        reference: {
          type: 'reference',
          string: 'Origin',
          selection: [['test.party', 'Party'], ['test.other', 'Other']],
          views: relationViews,
        },
      },
      { reference: ['test.party', 7], 'reference.': { rec_name: 'Alpha' } },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="reference"/></form>', setup)

    const select = wrapper.get('select.form-reference__model')
    expect((select.element as HTMLSelectElement).value).toBe('test.party')
    expect((wrapper.get('input[name="reference"]').element as HTMLInputElement).value).toBe('Alpha')

    await select.setValue('test.other')
    await flushPromises()
    expect(setup.record.values.reference).toEqual(['test.other', -1])
    expect((wrapper.get('input[name="reference"]').element as HTMLInputElement).value).toBe('')

    wrapper.unmount()
  })

  test('completion selection keeps the chosen record when focusout fires during async on_change', async () => {
    vi.useFakeTimers()
    let resolveOnChange!: (value: RpcObject) => void
    const onChangeCalls: RpcValue[] = []
    const { handler } = relationRpc({
      'model.test.doc.on_change_party': params => {
        onChangeCalls.push(params[0])
        return new Promise(resolve => {
          resolveOnChange = resolve
        })
      },
    })
    const setup = await createRecordSetup(
      { party: partyField({ on_change: ['party'] }) },
      { party: null, 'party.': { rec_name: '' } },
      { rpc: handler },
    )
    const { wrapper } = await mountRelationalForm('<form><field name="party"/></form>', setup)
    const input = wrapper.get('input[name="party"]')
    ;(input.element as HTMLInputElement).value = 'Al'
    await input.trigger('input')
    vi.advanceTimersByTime(300)
    await flushPromises()
    await nextTick()

    const option = wrapper.get('.dropdown-completion li.completion a')
    await option.trigger('click')
    await wrapper.get('.form-relational').trigger('focusout', { relatedTarget: null })
    resolveOnChange({})
    await flushPromises()
    await nextTick()

    expect(setup.record.values.party).toBe(7)
    expect((input.element as HTMLInputElement).value).toBe('Alpha')
    expect(onChangeCalls).toHaveLength(1)
    expect((onChangeCalls[0] as RpcObject).party).toBe(7)
    wrapper.unmount()
  })
})
