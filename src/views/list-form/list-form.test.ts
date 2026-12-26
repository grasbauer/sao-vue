// @vitest-environment jsdom
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { Group, Model } from '../../data'
import type { DataRecord, DataSession, FieldDescription } from '../../data'
import type { RpcRequest } from '../../protocol/transport'
import { ScreenController } from '../../screens/controller'
import { createScreenView } from '../../screens/view-factory'
import { parseView } from '../parser'
import type { ViewScreen } from '../registry'
import type { ListFormView } from '../schema'
import ListFormViewRenderer from './ListFormView.vue'
import { ListFormViewController } from './controller'

type TestScreen = ViewScreen & {
  readonly group: Group
  currentRecord: DataRecord | null
  executeButton: ReturnType<typeof vi.fn>
  selectRecord(record: DataRecord | null): Promise<boolean>
}

const fieldDescriptions: Record<string, FieldDescription> = {
  name: { name: 'name', type: 'char', string: 'Name' },
}

function session(rows: Record<number, Record<string, unknown>>): { session: DataSession; calls: RpcRequest[] } {
  const calls: RpcRequest[] = []
  return {
    calls,
    session: {
      context: { language: 'en' },
      async call(request: RpcRequest) {
        calls.push(request)
        if (request.method.endsWith('.read')) {
          const ids = request.params?.[0] as readonly number[]
          return ids.map(id => rows[id]).filter(Boolean) as never
        }
        if (request.method.endsWith('.write')) {
          const [ids, values] = request.params as [readonly number[], Record<string, unknown>]
          for (const id of ids) Object.assign(rows[id], values)
        }
        return null
      },
    },
  }
}

function setup(rows: Record<number, Record<string, unknown>>) {
  const transport = session(rows)
  const model = new Model('test.list_form', transport.session)
  model.addFields(fieldDescriptions)
  const group = new Group(model)
  const records = group.load(Object.keys(rows).map(Number), false, -1, rows as never)
  return { ...transport, model, group, records }
}

function makeScreen(group: Group): TestScreen {
  const screen = {
    group,
    records: group.records,
    currentRecord: null,
    readonly: false,
    executeButton: vi.fn(),
    async selectRecord(record: DataRecord | null) {
      screen.currentRecord = record
      return true
    },
  } as unknown as TestScreen
  return screen
}

function listFormView(arch = '<form><field name="name"/></form>'): ListFormView {
  const view = parseView({ type: 'list-form', view_id: 31, fields: fieldDescriptions, arch })
  if (view.type !== 'list-form') throw new Error('Expected a list-form view')
  return view
}

const rows = {
  1: { id: 1, name: 'Alpha' },
  2: { id: 2, name: 'Beta' },
  3: { id: 3, name: 'Gamma' },
}

describe('list-form view', () => {
  it('renders one form per record and ports row multi-selection', async () => {
    const { group, records: [first, second, third] } = setup(rows)
    const screen = makeScreen(group)
    const view = listFormView()
    const controller = new ListFormViewController(view, screen)
    const wrapper = mount(ListFormViewRenderer, {
      props: { view, screen, controller },
    })
    await flushPromises()

    const items = wrapper.findAll('.list-form-item')
    expect(items).toHaveLength(3)
    const inputs = wrapper.findAll<HTMLInputElement>('input[name="name"]')
    expect(inputs.map(input => input.element.value)).toEqual(['Alpha', 'Beta', 'Gamma'])

    await items[0].trigger('click')
    await flushPromises()
    expect(screen.currentRecord).toBe(first)
    expect(controller.selectedRecords).toEqual([first])
    expect(wrapper.findAll('.list-form-item')[0].classes()).toContain('list-group-item-selected')

    await wrapper.findAll('.list-form-item')[1].trigger('click', { ctrlKey: true })
    await flushPromises()
    expect(screen.currentRecord).toBe(second)
    expect(controller.selectedRecords).toEqual([first, second])

    await wrapper.findAll('.list-form-item')[2].trigger('click', { shiftKey: true })
    await flushPromises()
    expect(screen.currentRecord).toBe(second)
    expect(controller.selectedRecords).toEqual([second, third])
    expect(controller.selectedPaths).toEqual([[2], [3]])

    await wrapper.findAll('.list-form-item')[2].trigger('click')
    await flushPromises()
    expect(screen.currentRecord).toBeNull()
    expect(controller.selectedRecords).toEqual([])
  })

  it('validates and saves the current edit before changing rows', async () => {
    const { calls, group, records: [first, second] } = setup(rows)
    const screen = makeScreen(group)
    const view = listFormView()
    const controller = new ListFormViewController(view, screen)
    const wrapper = mount(ListFormViewRenderer, {
      props: { view, screen, controller },
    })
    await flushPromises()

    await wrapper.findAll('.list-form-item')[0].trigger('click')
    const input = wrapper.findAll<HTMLInputElement>('input[name="name"]')[0]
    await input.setValue('Alpha edited')
    await input.trigger('change')
    expect(first.fieldGet('name')).toBe('Alpha edited')

    await wrapper.findAll('.list-form-item')[1].trigger('click')
    await flushPromises()
    expect(screen.currentRecord).toBe(second)
    const write = calls.find(call => call.method.endsWith('.write'))
    expect(write?.params).toEqual([[1], { name: 'Alpha edited' }])
    expect(first.fieldGet('name')).toBe('Alpha edited')
    expect(wrapper.findAll<HTMLInputElement>('input[name="name"]')[0].element.value).toBe('Alpha edited')
  })

  it('runs row buttons only once their record is the single selection', async () => {
    const { group, records: [first] } = setup(rows)
    const screen = makeScreen(group)
    const view = listFormView('<form><field name="name"/><button name="confirm" string="Confirm"/></form>')
    const controller = new ListFormViewController(view, screen)
    const wrapper = mount(ListFormViewRenderer, {
      props: { view, screen, controller },
    })
    await flushPromises()

    const button = wrapper.get('button.form-button')
    await button.trigger('click')
    await flushPromises()
    expect(screen.executeButton).not.toHaveBeenCalled()
    expect(screen.currentRecord).toBe(first)

    await button.trigger('click')
    await flushPromises()
    expect(screen.executeButton).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'confirm' }))
    expect(screen.currentRecord).toBe(first)
    expect(controller.selectedRecords).toEqual([first])
  })

  it('keeps selection and edits when switching away from and back to list-form', async () => {
    const { group, records: [, second] } = setup(rows)
    const listForm = {
      type: 'list-form', view_id: 31, arch: '<form><field name="name"/></form>',
      fields: fieldDescriptions,
    } as const
    const form = {
      type: 'form', view_id: 29, arch: '<form><field name="name"/></form>',
      fields: fieldDescriptions,
    } as const
    const screen = new ScreenController(group, {
      mode: ['list-form', 'form'],
      viewIds: [31, 29],
      viewsPreload: { 31: listForm, 29: form },
      createView: createScreenView,
    })

    await screen.switchView()
    expect(screen.currentView?.type).toBe('list-form')
    const listController = screen.currentViewController as ListFormViewController
    expect(listController).toBeInstanceOf(ListFormViewController)
    await listController.selectRow(1)
    expect(screen.currentRecord).toBe(second)
    await second.fieldSetClient('name', 'Beta edited')

    await screen.switchView({ type: 'form' })
    expect(screen.currentView?.type).toBe('form')
    expect(screen.currentRecord).toBe(second)

    await screen.switchView({ type: 'list-form' })
    expect(screen.currentView?.type).toBe('list-form')
    expect(screen.currentViewController).toBe(listController)
    expect(screen.currentRecord).toBe(second)
    expect(screen.selectedRecords).toEqual([second])
    expect(listController.selectedPaths).toEqual([[2]])
    expect(second.fieldGet('name')).toBe('Beta edited')
  })

  it('does not keep the previous row selected after record navigation', async () => {
    const { group, records: [first, second] } = setup(rows)
    const listForm = {
      type: 'list-form', view_id: 31, arch: '<form><field name="name"/></form>',
      fields: fieldDescriptions,
    } as const
    const screen = new ScreenController(group, {
      mode: ['list-form'],
      viewIds: [31],
      viewsPreload: { 31: listForm },
      createView: createScreenView,
    })

    await screen.switchView()
    const listController = screen.currentViewController as ListFormViewController
    await listController.selectRow(0)
    expect(screen.currentRecord).toBe(first)
    expect(screen.selectedRecords).toEqual([first])

    await screen.navigate('next')
    expect(screen.currentRecord).toBe(second)
    expect(screen.selectedRecords).toEqual([second])
    expect(listController.selectedPaths).toEqual([[2]])
  })

  it('replaces multi-selection after record navigation', async () => {
    const { group, records: [first, second, third] } = setup(rows)
    const listForm = {
      type: 'list-form', view_id: 31, arch: '<form><field name="name"/></form>',
      fields: fieldDescriptions,
    } as const
    const screen = new ScreenController(group, {
      mode: ['list-form'],
      viewIds: [31],
      viewsPreload: { 31: listForm },
      createView: createScreenView,
    })

    await screen.switchView()
    const listController = screen.currentViewController as ListFormViewController
    await listController.selectRow(0)
    await listController.selectRow(1, { ctrl: true })
    expect(screen.selectedRecords).toEqual([first, second])

    await screen.navigate('next')
    expect(screen.currentRecord).toBe(third)
    expect(screen.selectedRecords).toEqual([third])
    expect(listController.selectedPaths).toEqual([[3]])
  })

  it('keeps multi-selection when switching away from and back to list-form', async () => {
    const { group, records: [first, second] } = setup(rows)
    const listForm = {
      type: 'list-form', view_id: 31, arch: '<form><field name="name"/></form>',
      fields: fieldDescriptions,
    } as const
    const form = {
      type: 'form', view_id: 29, arch: '<form><field name="name"/></form>',
      fields: fieldDescriptions,
    } as const
    const screen = new ScreenController(group, {
      mode: ['list-form', 'form'],
      viewIds: [31, 29],
      viewsPreload: { 31: listForm, 29: form },
      createView: createScreenView,
    })

    await screen.switchView()
    const listController = screen.currentViewController as ListFormViewController
    await listController.selectRow(0)
    await listController.selectRow(1, { ctrl: true })
    expect(screen.currentRecord).toBe(second)
    expect(screen.selectedRecords).toEqual([first, second])

    await screen.switchView({ type: 'form' })
    await screen.switchView({ type: 'list-form' })
    expect(screen.currentRecord).toBe(second)
    expect(screen.selectedRecords).toEqual([first, second])
    expect(listController.selectedPaths).toEqual([[1], [2]])
  })

  it('keeps ctrl multi-selection when row selection notifies the screen', async () => {
    const { group, records: [first, second] } = setup(rows)
    const listForm = {
      type: 'list-form', view_id: 31, arch: '<form><field name="name"/></form>',
      fields: fieldDescriptions,
    } as const
    const screen = new ScreenController(group, {
      mode: ['list-form'],
      viewIds: [31],
      viewsPreload: { 31: listForm },
      createView: createScreenView,
    })

    await screen.switchView()
    const listController = screen.currentViewController as ListFormViewController
    const descriptor = screen.currentView
    if (descriptor?.type !== 'list-form') throw new Error('Expected a list-form view')
    const wrapper = mount(ListFormViewRenderer, {
      props: { view: descriptor, screen, controller: listController },
    })
    await flushPromises()

    const items = wrapper.findAll('.list-form-item')
    await items[0].trigger('click')
    await flushPromises()
    await wrapper.findAll('.list-form-item')[1].trigger('click', { ctrlKey: true })
    await flushPromises()

    expect(screen.currentRecord).toBe(second)
    expect(screen.selectedRecords).toEqual([first, second])
    expect(listController.selectedPaths).toEqual([[1], [2]])
    wrapper.unmount()
  })

  it('keeps remaining multi-selection when ctrl-deselecting an edited current row', async () => {
    const { group, records: [first, second] } = setup(rows)
    const listForm = {
      type: 'list-form', view_id: 31, arch: '<form><field name="name"/></form>',
      fields: fieldDescriptions,
    } as const
    const screen = new ScreenController(group, {
      mode: ['list-form'],
      viewIds: [31],
      viewsPreload: { 31: listForm },
      createView: createScreenView,
    })

    await screen.switchView()
    const listController = screen.currentViewController as ListFormViewController
    const descriptor = screen.currentView
    if (descriptor?.type !== 'list-form') throw new Error('Expected a list-form view')
    const wrapper = mount(ListFormViewRenderer, {
      props: { view: descriptor, screen, controller: listController },
    })
    await flushPromises()

    await wrapper.findAll('.list-form-item')[0].trigger('click')
    await flushPromises()
    await wrapper.findAll('.list-form-item')[1].trigger('click', { ctrlKey: true })
    await flushPromises()
    const input = wrapper.findAll<HTMLInputElement>('input[name="name"]')[1]
    input.element.value = 'Beta edited'
    await input.trigger('input')
    await flushPromises()
    expect(listController.modified).toBe(true)

    await input.trigger('click', { ctrlKey: true })
    await flushPromises()

    expect(screen.currentRecord).toBeNull()
    expect(screen.selectedRecords).toEqual([first])
    expect(second.fieldGet('name')).toBe('Beta edited')
    expect(listController.selectedPaths).toEqual([[1]])
    wrapper.unmount()
  })

  it('keeps restored multi-selection when the current record is restored afterwards', async () => {
    const { group, records: [first, second] } = setup(rows)
    const listForm = {
      type: 'list-form', view_id: 31, arch: '<form><field name="name"/></form>',
      fields: fieldDescriptions,
    } as const
    const screen = new ScreenController(group, {
      mode: ['list-form'],
      viewIds: [31],
      viewsPreload: { 31: listForm },
      createView: createScreenView,
    })

    await screen.switchView()
    const listController = screen.currentViewController as ListFormViewController
    const descriptor = screen.currentView
    if (descriptor?.type !== 'list-form') throw new Error('Expected a list-form view')
    const wrapper = mount(ListFormViewRenderer, {
      props: { view: descriptor, screen, controller: listController },
    })
    await flushPromises()

    await listController.display({ selected: [[1], [2]], expanded: [] })
    await screen.selectRecord(second)
    await flushPromises()

    expect(screen.currentRecord).toBe(second)
    expect(screen.selectedRecords).toEqual([first, second])
    expect(listController.selectedPaths).toEqual([[1], [2]])
    wrapper.unmount()
  })
})
