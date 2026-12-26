// @vitest-environment jsdom

/* global HTMLDialogElement, Event */
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { Group, Model } from '../../data'
import type { DataSession, FieldDescription } from '../../data'
import { Encoder, Equal, Eval, Not } from '../../domain/pyson'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import { ScreenController } from '../../screens/controller'
import type { ModelAccessProvider } from '../../services/metadata'
import { parseView } from '../parser'
import type { FormView as FormViewDescriptor } from '../schema'
import { FormViewController } from './controller'
import FormView from './FormView.vue'
import { collectionFormWidgets, scalarFormWidgetRegistry } from './widgets'

const encoder = new Encoder()
const pyson = (expr: unknown) => encoder.encode(expr)

const treeDefinition = {
  type: 'tree',
  view_id: null,
  arch: '<tree><field name="name"/></tree>',
  fields: {
    name: { name: 'name', type: 'char', string: 'Name' },
  },
} as const

const editableTreeDefinition = {
  ...treeDefinition,
  arch: '<tree editable="1"><field name="name"/></tree>',
} as const

const formDefinition = {
  type: 'form',
  view_id: null,
  arch: '<form><field name="name"/></form>',
  fields: {
    name: { name: 'name', type: 'char', string: 'Name' },
  },
} as const

const lineViews = {
  tree: editableTreeDefinition,
  form: formDefinition,
}

const names: Record<number, string> = {
  7: 'Alpha',
  8: 'Beta',
  9: 'Gamma',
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

function lineRpc(overrides: Record<string, RpcValue | Promise<RpcValue> | ((params: readonly RpcValue[]) => RpcValue | Promise<RpcValue>)> = {}) {
  const calls: { method: string; params: readonly RpcValue[]; context?: RpcObject }[] = []
  const handler = (method: string, params: readonly RpcValue[], context?: RpcObject) => {
    calls.push({ method, params, context })
    const override = overrides[method]
    if (override !== undefined) return typeof override === 'function' ? override(params) : override
    if (method === 'model.test.line.read') {
      return (params[0] as number[]).map(id => ({
        id,
        name: names[id] ?? `Line ${id}`,
        rec_name: names[id] ?? `Line ${id}`,
        _write: true,
        _delete: true,
      }))
    }
    if (method === 'model.test.line.search') return [9]
    if (method === 'model.test.line.search_count') return 1
    if (method === 'model.test.line.default_get') return { name: '' }
    if (method === 'model.test.line.autocomplete') return [{ id: 9, name: 'Gamma', defaults: null }]
    if (method.endsWith('.fields_view_get')) throw new Error(`unexpected view fetch ${method}`)
    return []
  }
  return { calls, handler }
}

async function createRecordSetup(
  fields: Record<string, Partial<FieldDescription>>,
  values: Record<string, unknown>,
  options: {
    id?: number
    readonly?: boolean
    modelAccess?: ModelAccessProvider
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
  const group = new Group(model, { modelAccess: options.modelAccess })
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
  const view = parseView({ type: 'form', view_id: 31, arch, fields })
  if (view.type !== 'form') throw new Error('Expected form view')
  return view
}

async function mountCollectionForm(
  arch: string,
  setup: Awaited<ReturnType<typeof createRecordSetup>>,
) {
  const view = parseForm(arch, setup.fields)
  const controller = new FormViewController(view, setup.screen)
  const wrapper = mount(FormView, { attachTo: document.body, props: { view, screen: setup.screen, controller } })
  await controller.display()
  await settle()
  return { view, controller, wrapper }
}

async function settle(times = 6): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await flushPromises()
    await nextTick()
  }
}

function lineField(extra: Partial<FieldDescription> = {}): Partial<FieldDescription> {
  return {
    type: 'one2many',
    string: 'Lines',
    relation: 'test.line',
    relation_field: 'parent',
    views: lineViews,
    ...extra,
  }
}

async function setLines(setup: Awaited<ReturnType<typeof createRecordSetup>>, ids: readonly number[]): Promise<void> {
  await setup.model.fields.lines.set(setup.record, [...ids])
}

async function showAllRows(wrapper: ReturnType<typeof mount>): Promise<void> {
  while (wrapper.find('.form-to-many .more-row button').exists()) {
    await wrapper.get('.form-to-many .more-row button').trigger('click')
    await settle()
  }
}

function collectionPayload(setup: Awaited<ReturnType<typeof createRecordSetup>>, name = 'lines'): unknown {
  return setup.model.fields[name].get(setup.record)
}

function rowTexts(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll('.form-to-many tbody tr')
    .filter(row => !row.classes('more-row'))
    .map(row => row.text())
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true }
  HTMLDialogElement.prototype.close = function close() {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

describe('to-many form widgets', () => {
  test('registers one2many and many2many widgets', () => {
    expect(collectionFormWidgets.one2many).toBeDefined()
    expect(collectionFormWidgets.many2many).toBeDefined()
    expect(scalarFormWidgetRegistry.form?.one2many).toBe(collectionFormWidgets.one2many)
    expect(scalarFormWidgetRegistry.form?.many2many).toBe(collectionFormWidgets.many2many)
  })

  test('renders the nested tree with the collection records and position', async () => {
    const setup = await createRecordSetup(
      { lines: lineField() },
      {},
      { rpc: lineRpc().handler },
    )
    await setLines(setup, [7, 8])
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    await showAllRows(wrapper)

    expect(wrapper.find('.form-one2many').exists()).toBe(true)
    expect(rowTexts(wrapper).some(text => text.includes('Alpha'))).toBe(true)
    expect(rowTexts(wrapper).some(text => text.includes('Beta'))).toBe(true)
    expect(wrapper.find('.form-to-many__badge-wrapper .badge').text()).toBe('1 / 2')
    expect(wrapper.find('.form-to-many__heading').text()).not.toContain('One to many')
    wrapper.unmount()
  })

  test('hides only collection headings that match the notebook tab title', async () => {
    const setup = await createRecordSetup({ lines: lineField() }, {})
    const { wrapper } = await mountCollectionForm(`
      <form>
        <notebook>
          <page string="  lInEs  ">
            <group><field name="lines" add_remove="[]"/></group>
          </page>
          <page string="Other"><field name="lines"/></page>
          <page><field name="lines"/></page>
        </notebook>
      </form>
    `, setup)

    const tabs = wrapper.findAll('[role="tab"]')
    const activePane = () => wrapper.get('.tab-pane.active')
    expect(activePane().find('.form-to-many__heading').exists()).toBe(false)
    expect(activePane().get('.form-to-many').attributes('aria-labelledby')).toBe(tabs[0].attributes('id'))
    expect(activePane().get('[role="combobox"]').attributes('aria-labelledby')).toBe(tabs[0].attributes('id'))
    expect(activePane().find('button[aria-label="Next"]').exists()).toBe(true)

    await tabs[1].trigger('click')
    expect(activePane().get('.form-to-many__heading').text()).toBe('Lines')

    await tabs[2].trigger('click')
    expect(activePane().get('.form-to-many__heading').text()).toBe('Lines')
    wrapper.unmount()
  })

  test('creates inline rows in an editable tree and emits a create payload', async () => {
    const binaryFirstTree = {
      ...editableTreeDefinition,
      arch: '<tree editable="1"><field name="payload" widget="binary"/><field name="name"/></tree>',
      fields: {
        payload: { name: 'payload', type: 'binary', string: 'Payload' },
        name: { name: 'name', type: 'char', string: 'Name' },
      },
    } as const
    const setup = await createRecordSetup(
      { lines: lineField({ views: { tree: binaryFirstTree, form: formDefinition } }) },
      {},
      { rpc: lineRpc().handler },
    )
    await setLines(setup, [7])
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    await showAllRows(wrapper)

    expect(wrapper.findAll('.form-to-many tbody tr').length).toBe(1)
    await wrapper.get('.form-to-many__new').trigger('click')
    await settle()

    expect(wrapper.findAll('.form-to-many tbody tr').length).toBe(2)
    const editor = wrapper.find('.form-to-many tbody tr.editing .widget-editable input[type="file"]')
    expect(editor.exists()).toBe(true)
    expect(document.activeElement).toBe(editor.element)
    const payload = collectionPayload(setup) as [string, unknown[]][]
    expect(payload).toHaveLength(1)
    expect(payload[0][0]).toBe('create')
    expect(payload[0][1]).toHaveLength(1)
    wrapper.unmount()
  })

  test('adds multiple lines without closing the modal', async () => {
    const { calls, handler } = lineRpc()
    const setup = await createRecordSetup(
      { lines: lineField({ views: { tree: treeDefinition, form: formDefinition } }) },
      {},
      { rpc: handler },
    )
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    const tree = wrapper.get('.form-to-many__content .tree-container').element
    await wrapper.get('.form-to-many__new').trigger('click')
    await settle()

    const dialog = wrapper.get<HTMLDialogElement>('dialog.sao-window-form')
    const input = () => dialog.get<HTMLInputElement>('input[type="text"]')
    const action = () => dialog.findAll('.sao-dialog-actions button').find(button => button.text() === 'Add and New')
    for (const name of ['First', 'Second']) {
      expect(dialog.element.open).toBe(true)
      expect(wrapper.get('.form-to-many__content .tree-container').element).toBe(tree)
      expect(input().element.value).toBe('')
      await input().setValue(name)
      await action()!.trigger('click')
      await settle()
      expect(wrapper.get('dialog.sao-window-form').element).toBe(dialog.element)
    }

    expect(dialog.element.open).toBe(true)
    expect(input().element.value).toBe('')
    expect(action()).toBeDefined()
    await dialog.get('.sao-dialog-actions .sao-button--link').trigger('click')
    await settle()
    expect(wrapper.find('dialog.sao-window-form').exists()).toBe(false)
    expect(collectionPayload(setup)).toEqual([['create', [{ name: 'First' }, { name: 'Second' }]]])
    expect(calls.some(({ method }) => method.endsWith('.create'))).toBe(false)
    wrapper.unmount()
  })

  test('adds a second line to the active collection after saving the parent', async () => {
    const { calls, handler } = lineRpc({
      'model.test.doc.create': [1],
      'model.test.doc.read': [{ id: 1, lines: [7] }],
    })
    const setup = await createRecordSetup(
      { lines: lineField({ views: { tree: treeDefinition, form: formDefinition } }) },
      {},
      { id: -1, rpc: handler },
    )
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    const addLine = async (name: string) => {
      await wrapper.get('.form-to-many__new').trigger('click')
      await settle()
      const dialog = wrapper.get('dialog.sao-window-form')
      await dialog.get('input[type="text"]').setValue(name)
      await dialog.get('form').trigger('submit')
      await settle()
      expect(wrapper.find('dialog.sao-window-form').exists()).toBe(false)
    }
    try {
      await addLine('Alpha')
      const field = setup.model.fields.lines
      const original = field.getClient(setup.record) as Group
      await setup.record.save()
      expect(calls.find(call => call.method === 'model.test.doc.create')?.params[0])
        .toEqual([{ lines: [['create', [{ name: 'Alpha' }]]] }])
      expect(original.parent).toBeNull()

      await addLine('Second')
      const active = field.getClient(setup.record) as Group
      const second = active.records.find(line => line.id < 0)
      expect(active).not.toBe(original)
      expect(active.parent).toBe(setup.record)
      expect(second?.group).toBe(active)
      await showAllRows(wrapper)
      expect(rowTexts(wrapper)).toEqual(expect.arrayContaining([expect.stringContaining('Second')]))
      await setup.record.save()
      expect(calls.find(call => call.method === 'model.test.doc.write')?.params)
        .toEqual([[1], { lines: [['create', [{ name: 'Second' }]]] }])
    } finally {
      wrapper.unmount()
    }
  })

  test('keeps the current draft when Add and New fails validation', async () => {
    const form = {
      ...formDefinition,
      fields: { name: { ...formDefinition.fields.name, required: true } },
    }
    const setup = await createRecordSetup(
      { lines: lineField({ views: { tree: treeDefinition, form } }) },
      {},
      { rpc: lineRpc().handler },
    )
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    await wrapper.get('.form-to-many__new').trigger('click')
    await settle()

    const dialog = wrapper.get<HTMLDialogElement>('dialog.sao-window-form')
    const lines = setup.record.values.lines as Group
    const [draft] = lines.records
    const action = dialog.findAll('.sao-dialog-actions button').find(button => button.text() === 'Add and New')!
    await action.trigger('click')
    await settle()

    expect(dialog.element.open).toBe(true)
    expect(dialog.text()).toContain('"Name" is required.')
    expect(wrapper.find('.form-to-many__content .tree-container').exists()).toBe(true)
    expect(lines.records).toHaveLength(1)
    expect(lines.records[0]).toBe(draft)

    await dialog.get('input[type="text"]').setValue('Valid')
    await action.trigger('click')
    await settle()
    expect(dialog.element.open).toBe(true)
    expect(dialog.text()).not.toContain('"Name" is required.')
    expect(lines.records).toHaveLength(2)
    wrapper.unmount()
  })

  test('offers Add and New only while another line fits', async () => {
    const setup = await createRecordSetup(
      { lines: lineField({ size: 3, views: { tree: treeDefinition, form: formDefinition } }) },
      {},
      { rpc: lineRpc().handler },
    )
    await setLines(setup, [7])
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    const newButton = wrapper.get<HTMLButtonElement>('.form-to-many__new')
    await newButton.trigger('click')
    await settle()

    const dialog = wrapper.get<HTMLDialogElement>('dialog.sao-window-form')
    const action = () => dialog.findAll('.sao-dialog-actions button').find(button => button.text() === 'Add and New')
    await dialog.get('input[type="text"]').setValue('Second')
    await action()!.trigger('click')
    await settle()

    expect(dialog.element.open).toBe(true)
    expect(action()).toBeUndefined()
    expect(dialog.get('button[type="submit"]').text()).toBe('Add')
    await dialog.get('input[type="text"]').setValue('Third')
    await dialog.get('form').trigger('submit')
    await settle()
    expect(wrapper.find('dialog.sao-window-form').exists()).toBe(false)
    expect(newButton.element.disabled).toBe(true)
    expect(collectionPayload(setup)).toEqual([['create', [{ name: 'Second' }, { name: 'Third' }]]])
    wrapper.unmount()
  })

  test('adds existing records through the chooser and emits a link payload', async () => {
    const { calls, handler } = lineRpc()
    const setup = await createRecordSetup(
      { lines: lineField({ add_remove: true, domain: [['active', '=', true]] }) },
      {},
      { rpc: handler },
    )
    await setLines(setup, [7])
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)

    await wrapper.get('.form-to-many__add').trigger('click')
    await settle()
    const search = calls.find(call => call.method === 'model.test.line.search')
    expect(search).toBeDefined()
    expect(JSON.stringify(search?.params[0])).toContain('not in')
    expect(JSON.stringify(search?.params[0])).toContain('active')

    await wrapper.get('.sao-window-search tbody tr').trigger('click')
    await wrapper.get('.sao-window-search form').trigger('submit')
    await settle()

    expect((setup.record.values.lines as Group).get(9)).toBeDefined()
    expect(collectionPayload(setup)).toEqual([['add', [9]]])
    wrapper.unmount()
  })

  test('removes a selected record as an unlink payload and restores it', async () => {
    const setup = await createRecordSetup(
      { lines: lineField({ add_remove: true }) },
      {},
      { rpc: lineRpc().handler },
    )
    await setLines(setup, [7, 8])
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    await showAllRows(wrapper)

    const rows = wrapper.findAll('.form-to-many tbody tr')
    await rows[1].trigger('click')
    await settle()
    await wrapper.get('.form-to-many__remove').trigger('click')
    await settle()

    expect(collectionPayload(setup)).toEqual([['remove', [8]]])
    await wrapper.get('.form-to-many__undelete').trigger('click')
    await settle()
    expect(collectionPayload(setup)).toEqual([['add', [8]]])
    wrapper.unmount()
  })

  test('deletes a selected record as a delete payload', async () => {
    const setup = await createRecordSetup(
      { lines: lineField() },
      {},
      { rpc: lineRpc().handler },
    )
    await setLines(setup, [7])
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    await showAllRows(wrapper)

    await wrapper.get('.form-to-many__delete').trigger('click')
    await settle()
    expect(collectionPayload(setup)).toEqual([['delete', [7]]])
    wrapper.unmount()
  })

  test('updates delete availability when lines load after the toolbar renders', async () => {
    const setup = await createRecordSetup({ lines: lineField() }, {})
    const { wrapper, controller } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    const deleteButton = wrapper.get<HTMLButtonElement>('.form-to-many__delete')
    expect(deleteButton.element.disabled).toBe(true)

    await setup.record.set({
      lines: [7, 8],
      'lines.': [
        { id: 7, name: 'Alpha', _delete: false },
        { id: 8, name: 'Beta', _delete: true },
      ],
    }, false)
    await controller.display()
    await settle()
    await showAllRows(wrapper)
    const [protectedLine, allowedLine] = wrapper.findAll('.form-to-many tbody input[type="checkbox"]')
    expect(protectedLine.element).toHaveProperty('checked', true)
    expect(deleteButton.element.disabled).toBe(true)

    await protectedLine.setValue(false)
    await allowedLine.setValue(true)
    await settle()
    expect(deleteButton.element.disabled).toBe(false)
    await deleteButton.trigger('click')
    await settle()
    expect(collectionPayload(setup)).toEqual([['delete', [8]]])

    const undoButton = wrapper.get<HTMLButtonElement>('.form-to-many__undelete')
    expect(undoButton.element.disabled).toBe(false)
    await undoButton.trigger('click')
    await settle()
    expect(collectionPayload(setup)).toEqual([['add', [8]]])
    wrapper.unmount()
  })

  test('product mode creates one row for each selected product combination', async () => {
    const productTree = {
      type: 'tree',
      view_id: null,
      arch: '<tree><field name="name"/></tree>',
      fields: { name: { name: 'name', type: 'char', string: 'Name' } },
    } as const
    const productLineViews = {
      tree: {
        ...editableTreeDefinition,
        arch: '<tree editable="1"><field name="product"/><field name="name"/></tree>',
        fields: {
          name: { name: 'name', type: 'char', string: 'Name' },
          product: { name: 'product', type: 'many2one', string: 'Product', relation: 'product.product' },
        },
      },
      form: {
        ...formDefinition,
        arch: '<form><field name="product"/><field name="name"/></form>',
        fields: {
          name: { name: 'name', type: 'char', string: 'Name' },
          product: { name: 'product', type: 'many2one', string: 'Product', relation: 'product.product' },
        },
      },
    }
    const { handler } = lineRpc({
      'model.test.line.default_get': { name: '', product: null },
      'model.product.product.fields_view_get': productTree,
      'model.product.product.search': [11, 12],
      'model.product.product.search_count': 2,
      'model.product.product.read': params => (params[0] as number[]).map(id => ({
        id,
        name: `Product ${id}`,
        rec_name: `Product ${id}`,
        _write: true,
        _delete: true,
      })),
    })
    const setup = await createRecordSetup(
      { lines: lineField({ product: 'product', views: productLineViews }) },
      {},
      { rpc: handler },
    )
    await setLines(setup, [])
    const { wrapper } = await mountCollectionForm('<form><field name="lines" product="product"/></form>', setup)

    await wrapper.get('.form-to-many__new').trigger('click')
    await settle()
    const rows = wrapper.findAll('.sao-window-search tbody tr')
    expect(rows).toHaveLength(2)
    await rows[0].trigger('click')
    await rows[1].trigger('click', { ctrlKey: true })
    await wrapper.get('.sao-window-search form').trigger('submit')
    await settle()

    const payload = collectionPayload(setup) as [string, Record<string, unknown>[]][]
    expect(payload).toHaveLength(1)
    expect(payload[0][0]).toBe('create')
    expect(payload[0][1].map(values => values.product)).toEqual([11, 12])
    expect((setup.record.values.lines as Group).records).toHaveLength(2)
    wrapper.unmount()
  })

  test('opens the nested form view for the selected record', async () => {
    const { calls, handler } = lineRpc()
    const setup = await createRecordSetup(
      { lines: lineField() },
      {},
      { rpc: handler },
    )
    await setLines(setup, [7])
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    await showAllRows(wrapper)
    const tree = wrapper.get('.form-to-many__content .tree-container').element

    await wrapper.get('.form-to-many__open').trigger('click')
    await settle()
    const dialog = wrapper.find('.sao-window-form')
    expect(dialog.exists()).toBe(true)
    expect(wrapper.get('.form-to-many__content .tree-container').element).toBe(tree)
    const input = dialog.find('input[type="text"]')
    expect((input.element as HTMLInputElement).value).toBe('Alpha')
    expect(dialog.find('.sao-dialog-actions').text()).not.toContain('Add and New')

    await dialog.find('.sao-dialog-actions button[type="button"]').trigger('click')
    await settle()
    expect(wrapper.find('.sao-window-form').exists()).toBe(false)

    await wrapper.get('.form-to-many__open').trigger('click')
    await settle()
    const reopened = wrapper.get('.sao-window-form')
    await reopened.get('input[type="text"]').setValue('Updated')
    await reopened.get('form').trigger('submit')
    await settle()
    expect(wrapper.find('.sao-window-form').exists()).toBe(false)
    expect(wrapper.get('.form-to-many__content .tree-container').element).toBe(tree)
    expect(rowTexts(wrapper)).toEqual(['Updated'])
    expect(collectionPayload(setup)).toEqual([['add', [7]], ['write', [7], { name: 'Updated' }]])
    expect(calls.some(({ method }) => method.endsWith('.write'))).toBe(false)

    const switchButton = wrapper.get('.form-to-many__toolbar button[aria-label="Switch"]')
    await switchButton.trigger('click')
    await settle()
    expect(wrapper.find('.form-to-many__content .tree-container').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('.form-to-many__content input[type="text"]').element.value).toBe('Updated')
    await switchButton.trigger('click')
    await settle()
    expect(rowTexts(wrapper)).toEqual(['Updated'])
    wrapper.unmount()
  })

  test('completion links an existing record without opening the chooser', async () => {
    const { handler } = lineRpc()
    const setup = await createRecordSetup(
      { lines: lineField({ add_remove: true }) },
      {},
      { rpc: handler },
    )
    await setLines(setup, [])
    const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)
    const input = wrapper.get('.form-to-many__entry')

    ;(input.element as HTMLInputElement).value = 'Gam'
    await input.trigger('input')
    await new Promise(resolve => setTimeout(resolve, 320))
    await settle()
    await wrapper.get('.dropdown-completion li.completion a').trigger('click')
    await settle()

    expect((setup.record.values.lines as Group).get(9)).toBeDefined()
    expect(collectionPayload(setup)).toEqual([['add', [9]]])
    wrapper.unmount()
  })

  test('cascades dynamic readonly state into toolbar and nested editable tree', async () => {
    const states = pyson({ readonly: new Equal(new Eval('locked', false), true) })
    const setup = await createRecordSetup(
      {
        locked: { type: 'boolean', string: 'Locked' },
        lines: lineField({ states }),
      },
      { locked: true },
      { rpc: lineRpc().handler },
    )
    await setLines(setup, [7])
    const { wrapper, controller } = await mountCollectionForm(
      '<form><field name="locked"/><field name="lines"/></form>', setup,
    )
    await showAllRows(wrapper)

    expect(wrapper.get('.form-to-many__new').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.form-to-many__delete').attributes('disabled')).toBeDefined()
    expect(wrapper.find('.form-to-many td.editable').exists()).toBe(false)

    await setup.model.fields.locked.setClient(setup.record, false)
    await controller.display()
    await settle()
    expect(wrapper.get('.form-to-many__new').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('.form-to-many__delete').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('.form-to-many td.editable').exists()).toBe(true)

    await wrapper.get('.form-to-many__open').trigger('click')
    await settle()
    const input = wrapper.find('.sao-window-form input[type="text"]')
    expect(input.exists()).toBe(true)
    expect(input.attributes('readonly')).toBeUndefined()
    wrapper.unmount()
  })


  test('makes an open cell editor readonly when the relation locks', async () => {
    const states = pyson({ readonly: new Equal(new Eval('locked', false), true) })
    const setup = await createRecordSetup(
      {
        locked: { type: 'boolean', string: 'Locked' },
        lines: lineField({ states }),
      },
      { locked: false },
      { rpc: lineRpc().handler },
    )
    await setLines(setup, [7])
    const { wrapper, controller } = await mountCollectionForm(
      '<form><field name="locked"/><field name="lines"/></form>', setup,
    )
    await showAllRows(wrapper)

    await wrapper.get('.form-to-many tbody tr td.editable').trigger('click')
    await settle()
    expect(wrapper.find('.widget-editable input').exists()).toBe(true)
    expect(wrapper.get('.widget-editable input').attributes('readonly')).toBeUndefined()

    await setup.model.fields.locked.setClient(setup.record, true)
    await controller.display()
    await settle()
    expect(wrapper.get('.widget-editable input').attributes('readonly')).toBeDefined()

    await setup.model.fields.locked.setClient(setup.record, false)
    await controller.display()
    await settle()
    expect(wrapper.get('.widget-editable input').attributes('readonly')).toBeUndefined()
    wrapper.unmount()
  })

  test('keeps the creation form closed until it is ready when using New from the add chooser', async () => {
    let resolveView!: (value: RpcValue) => void
    const viewPending = new Promise<RpcValue>(resolve => { resolveView = resolve })
    const { handler } = lineRpc({ 'model.test.line.fields_view_get': () => viewPending })
    const setup = await createRecordSetup(
      {
        tags: {
          type: 'many2many',
          string: 'Tags',
          relation: 'test.line',
          views: { tree: treeDefinition },
        },
      },
      {},
      { rpc: handler },
    )
    await setup.model.fields.tags.set(setup.record, [7])
    const view = parseForm('<form><field name="tags"/></form>', setup.fields)
    const controller = new FormViewController(view, setup.screen)
    const wrapper = mount(FormView, {
      props: { view, screen: setup.screen, controller },
      attachTo: document.body,
    })
    await controller.display()
    await settle()

    await wrapper.get('.form-to-many__add').trigger('click')
    await settle()
    const newButton = wrapper.findAll('.sao-window-search button').find(button => button.text() === 'New')
    expect(newButton).toBeDefined()
    await newButton!.trigger('click')
    await settle()

    const dialog = wrapper.find('dialog.sao-window-form')
    expect(dialog.exists()).toBe(true)
    expect((dialog.element as HTMLDialogElement).open).toBe(false)
    resolveView(formDefinition)
    await settle()

    expect(wrapper.find('.sao-window-search').exists()).toBe(false)
    expect((dialog.element as HTMLDialogElement).open).toBe(true)
    const input = wrapper.find('.sao-window-form input[type="text"]')
    expect(input.exists()).toBe(true)
    expect(document.activeElement).toBe(input.element)
    wrapper.unmount()
  })

  test('many2many uses a readonly nested tree and links and unlinks records', async () => {
    const { handler } = lineRpc()
    const setup = await createRecordSetup(
      {
        tags: {
          type: 'many2many',
          string: 'Tags',
          relation: 'test.line',
          views: { tree: treeDefinition, form: formDefinition },
        },
      },
      {},
      { rpc: handler },
    )
    await setup.model.fields.tags.set(setup.record, [7])
    const view = parseForm('<form><field name="tags"/></form>', setup.fields)
    const controller = new FormViewController(view, setup.screen)
    const wrapper = mount(FormView, { props: { view, screen: setup.screen, controller } })
    await controller.display()
    await settle()
    await showAllRows(wrapper)

    expect(wrapper.find('.form-many2many').exists()).toBe(true)
    expect(wrapper.find('.form-to-many td.editable').exists()).toBe(false)
    expect(wrapper.find('.form-to-many__new').exists()).toBe(false)

    await wrapper.get('.form-to-many__add').trigger('click')
    await settle()
    await wrapper.get('.sao-window-search tbody tr').trigger('click')
    await wrapper.get('.sao-window-search form').trigger('submit')
    await settle()
    expect(collectionPayload(setup, 'tags')).toEqual([['add', [9]]])

    const firstRow = () => wrapper.findAll('.form-to-many tbody tr:not(.more-row)')[0]
    await firstRow().trigger('click')
    await settle()
    await firstRow().trigger('click')
    await settle()
    await wrapper.get('.form-to-many__remove').trigger('click')
    await settle()
    expect(collectionPayload(setup, 'tags')).toEqual([['add', [9]], ['remove', [7]]])
    wrapper.unmount()
  })

  test('links and unlinks existing many2many records on a read-only target model', async () => {
    const { handler } = lineRpc()
    const setup = await createRecordSetup(
      {
        locked: { type: 'boolean' },
        tags: {
          type: 'many2many',
          relation: 'test.line',
          states: pyson({ readonly: new Eval('locked', false) }),
          views: { tree: treeDefinition },
        },
      },
      { locked: false },
      {
        rpc: handler,
        modelAccess: new Map([['test.line', { read: true, write: false, create: false, delete: false }]]),
      },
    )
    await setup.model.fields.tags.set(setup.record, [7])
    const { controller, wrapper } = await mountCollectionForm('<form><field name="tags"/></form>', setup)
    await showAllRows(wrapper)
    const entry = wrapper.get('input[name="tags"]')
    const add = wrapper.get('.form-to-many__add')
    const remove = wrapper.get('.form-to-many__remove')

    expect(entry.attributes('disabled')).toBeUndefined()
    expect(add.attributes('disabled')).toBeUndefined()
    const row = wrapper.get('.form-to-many tbody tr:not(.more-row)')
    if (!row.classes('selected')) {
      await row.trigger('click')
      await settle()
    }
    expect(remove.attributes('disabled')).toBeUndefined()
    await remove.trigger('click')
    await settle()
    expect(collectionPayload(setup, 'tags')).toEqual([['remove', [7]]])

    await add.trigger('click')
    await settle()
    const chooser = wrapper.get('.sao-window-search')
    expect(chooser.findAll('button').some(button => button.text() === 'New')).toBe(false)
    await chooser.get('tbody tr').trigger('click')
    await chooser.get('form').trigger('submit')
    await settle()
    expect(collectionPayload(setup, 'tags')).toEqual([['add', [9]], ['remove', [7]]])

    await setup.model.fields.locked.setClient(setup.record, true)
    await controller.display()
    await settle()
    expect(entry.attributes('disabled')).toBeDefined()
    expect(add.attributes('disabled')).toBeDefined()
    expect(remove.attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  test('preserves sequence values when linking read-only many2many records', async () => {
    const { handler } = lineRpc({
      'model.test.line.read': params => (params[0] as number[]).map(id => ({
        id,
        name: names[id],
        rec_name: names[id],
        sequence: id === 7 ? -5 : 3,
        _write: false,
      })),
    })
    const setup = await createRecordSetup(
      {
        tags: {
          type: 'many2many',
          relation: 'test.line',
          views: {
            tree: {
              ...treeDefinition,
              arch: '<tree sequence="sequence"><field name="name"/><field name="sequence"/></tree>',
              fields: { ...treeDefinition.fields, sequence: { name: 'sequence', type: 'integer' } },
            },
          },
        },
      },
      {},
      {
        rpc: handler,
        modelAccess: new Map([['test.line', { read: true, write: false, create: false, delete: false }]]),
      },
    )
    await setup.model.fields.tags.set(setup.record, [7])
    const { wrapper } = await mountCollectionForm('<form><field name="tags"/></form>', setup)
    const tags = setup.model.fields.tags.getClient(setup.record) as Group
    await tags.get(7)!.load('sequence')
    expect(tags.get(7)?.fieldGet('sequence')).toBe(-5)

    await wrapper.get('.form-to-many__add').trigger('click')
    await settle()
    const chooser = wrapper.get('.sao-window-search')
    await chooser.get('tbody tr').trigger('click')
    await chooser.get('form').trigger('submit')
    await settle()

    await tags.get(9)!.load('sequence')
    expect(tags.get(7)?.fieldGet('sequence')).toBe(-5)
    expect(tags.get(9)?.fieldGet('sequence')).toBe(3)
    expect(collectionPayload(setup, 'tags')).toEqual([['add', [9]]])
    wrapper.unmount()
  })

  test('uses the relation search order for the detached many2many chooser', async () => {
    const { calls, handler } = lineRpc({ 'model.test.line.search': [] })
    const setup = await createRecordSetup(
      {
        tags: {
          type: 'many2many',
          relation: 'test.line',
          order: [['relation.sequence', 'ASC']],
          search_order: [['name', 'DESC']],
          views: { tree: treeDefinition },
        },
      },
      {},
      { rpc: handler },
    )
    const { wrapper } = await mountCollectionForm('<form><field name="tags"/></form>', setup)

    await wrapper.get('.form-to-many__add').trigger('click')
    await settle()
    expect(calls.find(call => call.method === 'model.test.line.search')?.params[3]).toEqual([['name', 'DESC']])
    expect(wrapper.get('.sao-window-search tbody').text()).toBe('No records found')
    expect(collectionPayload(setup, 'tags')).toEqual([])
    wrapper.unmount()
  })

  test('settles parent on_change_with so many2one search icon and live completion work in line modal', async () => {
    vi.useFakeTimers()
    try {
      const lineFormWithProduct = {
        type: 'form',
        view_id: null,
        arch: '<form cursor="product"><field name="sale"/><field name="product"/><field name="description"/></form>',
        fields: {
          sale: { name: 'sale', type: 'many2one', relation: 'test.doc', string: 'Sale' },
          sale_state: {
            name: 'sale_state',
            type: 'selection',
            string: 'Sale State',
            selection: [['draft', 'Draft'], ['confirmed', 'Confirmed']],
            on_change_with: ['_parent_sale.state', 'sale', 'id'],
          },
          product: {
            name: 'product',
            type: 'many2one',
            relation: 'test.product',
            string: 'Product',
            on_change: ['product'],
            states: pyson({
              readonly: new Not(new Equal(new Eval('sale_state', ''), 'draft')),
            }),
          },
          description: { name: 'description', type: 'char', string: 'Description' },
        },
      } as const

      const calls: { method: string; params: readonly RpcValue[] }[] = []
      const setup = await createRecordSetup(
        {
          state: { type: 'selection', selection: [['draft', 'Draft'], ['confirmed', 'Confirmed']] },
          lines: lineField({
            relation_field: 'sale',
            views: { tree: treeDefinition, form: lineFormWithProduct },
          }),
        },
        { state: 'draft' },
        {
          rpc: async (method, params): Promise<RpcValue> => {
            calls.push({ method, params })
            if (method === 'model.test.line.default_get') return {}
            if (method === 'model.test.doc.read') return [{ id: 1, rec_name: '(126)' }]
            if (method === 'model.test.line.on_change_with_sale_state') {
              const args = params[0] as RpcObject
              return { sale_state: args['_parent_sale.state'] ?? null }
            }
            if (method === 'model.test.product.autocomplete') {
              return [{ id: 5, name: 'Paper A4', defaults: null }]
            }
            if (method === 'model.test.line.on_change_product') {
              return { description: 'Paper A4' }
            }
            return []
          },
        },
      )
      const { wrapper } = await mountCollectionForm('<form><field name="lines"/></form>', setup)

      await wrapper.get('.form-to-many__new').trigger('click')
      await settle()

      const dialog = wrapper.get('dialog.sao-window-form')
      const productHost = dialog.get('[data-field-name="product"]')
      expect(productHost.classes()).not.toContain('readonly')

      const input = productHost.get('input[name="product"]')
      expect((input.element as HTMLInputElement).readOnly).toBe(false)
      expect(productHost.find('.icon-secondary button[aria-label="Search a record"]').exists()).toBe(true)

      ;(input.element as HTMLInputElement).value = 'Paper'
      await input.trigger('input')
      vi.advanceTimersByTime(300)
      await flushPromises()
      await nextTick()

      const autocomplete = calls.find(call => call.method === 'model.test.product.autocomplete')
      expect(autocomplete?.params[0]).toBe('Paper')
      const entry = productHost.find('.dropdown-completion li.completion a')
      expect(entry.exists()).toBe(true)
      expect(entry.text()).toBe('Paper A4')

      await entry.trigger('click')
      await settle()

      const description = dialog.get('input[name="description"]').element as HTMLInputElement
      expect(description.value).toBe('Paper A4')

      const addAndNew = dialog.findAll('button').find(button => button.text() === 'Add and New')
      expect(addAndNew).toBeDefined()
      await addAndNew!.trigger('click')
      await settle()

      const secondProductHost = dialog.get('[data-field-name="product"]')
      expect(secondProductHost.classes()).not.toContain('readonly')
      const secondInput = secondProductHost.get('input[name="product"]')
      expect((secondInput.element as HTMLInputElement).readOnly).toBe(false)
      expect(secondProductHost.find('.icon-secondary button[aria-label="Search a record"]').exists()).toBe(true)

      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
