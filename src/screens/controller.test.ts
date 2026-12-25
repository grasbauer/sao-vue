// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { Group, Model } from '../data'
import type { Domain } from '../domain'
import type { RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { ScreenController } from './controller'
import type { ScreenOptions } from './controller'
import type { ScreenView, ScreenViewState } from './view'

const tree = {
  type: 'tree', view_id: 17, arch: '<tree editable="1" on_write="changed"><field name="name"/></tree>',
  fields: {
    name: { name: 'name', type: 'char', required: true },
    active: { name: 'active', type: 'boolean' },
  },
} as const
const form = {
  type: 'form', view_id: 29, arch: '<form on_write="changed"><field name="name"/><field name="notes"/></form>',
  fields: {
    name: tree.fields.name,
    notes: { name: 'notes', type: 'char' },
  },
} as const

function setup(options: ScreenOptions = {}, ids: readonly number[] = [1, 2]) {
  const call = vi.fn<(request: RpcRequest) => Promise<RpcValue>>(async request => {
    throw new Error(`Unexpected RPC: ${request.method}`)
  })
  const model = new Model('party.party', { context: { language: 'en' }, call })
  const group = new Group(model, { context: { company: 5 } })
  const screen = new ScreenController(group, {
    viewIds: [17, 29], viewsPreload: { 17: tree, 29: form }, ...options,
  })
  const records = group.load(ids)
  return { call, model, group, screen, records }
}

describe('Screen view lifecycle', () => {
  it('loads ordered view IDs lazily, registers fields and on-write hooks, and cycles cached views', async () => {
    const lifecycle: string[] = []
    const { call, model, screen, group } = setup({
      viewsPreload: { 17: tree },
      viewport: () => [900, 600],
      createView: view => ({
        commit: () => { lifecycle.push(`commit:${view.type}`) },
        display: () => { lifecycle.push(`display:${view.type}`) },
        focus: () => { lifecycle.push(`focus:${view.type}`) },
      }),
    })
    call.mockResolvedValueOnce(form)
    expect(screen.numberOfViews).toBe(2)
    expect(screen.nextViewType).toBe('tree')
    expect(await screen.switchView()).toMatchObject({ id: 17, type: 'tree' })
    expect(screen.canShowInactive).toBe(true)
    expect(screen.nextViewType).toBe('form')
    expect(model.fields.name.description.loading).toBe('eager')
    expect(call).not.toHaveBeenCalled()
    expect(await screen.switchView({ type: 'form', display: false })).toMatchObject({ id: 29 })
    expect(call).toHaveBeenCalledExactlyOnceWith({
      method: 'model.party.party.fields_view_get', params: [29, 'form'],
      context: { language: 'en', company: 5, screen_size: [900, 600], view_tree_width: true },
    })
    expect(screen.searchable).toBe(false)
    expect(screen.canShowInactive).toBe(false)
    expect(model.fields.name.description.loading).toBe('eager')
    expect(model.fields.name.views).toEqual(new Set([17, 29]))
    expect(model.fields.notes.description.loading).toBe('lazy')
    expect(group.onWrite).toEqual(['changed'])
    expect(await screen.switchView()).toMatchObject({ id: 17 })
    expect(lifecycle).toEqual(['display:tree', 'focus:tree', 'commit:tree', 'commit:form', 'display:tree', 'focus:tree'])
  })

  it('retries a failed load without consuming its mode and serializes concurrent switches', async () => {
    const { call, screen } = setup({ mode: ['tree', 'form'], viewsPreload: { 29: form } })
    call.mockRejectedValueOnce(new Error('Load failed')).mockResolvedValueOnce(tree)
    await expect(screen.switchView()).rejects.toThrow('Load failed')
    expect(screen.nextViewType).toBe('tree')
    const first = screen.switchView()
    const second = screen.switchView()
    await expect(first).resolves.toMatchObject({ id: 17 })
    await expect(second).resolves.toMatchObject({ id: 29 })
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('commits edits and keeps an invalid selection and view; valid dirty rows are not silently discarded', async () => {
    const focus = vi.fn()
    let draft: string | undefined
    const { screen, records: [first, second], call } = setup({
      createView: view => view.type === 'tree' ? {
        focus,
        async commit() {
          if (draft !== undefined) {
            await first.fieldSetClient('name', draft)
            draft = undefined
          }
        },
      } : {},
    })
    await screen.switchView()
    await first.set({ name: 'Before' }, false)
    await screen.selectRecord(first)
    draft = ''
    expect(await screen.selectRecord(second)).toBe(false)
    expect(screen.currentRecord).toBe(first)
    expect(screen.modified).toBe(true)
    expect((await screen.switchView({ type: 'form' }))?.type).toBe('tree')
    expect(focus).toHaveBeenLastCalledWith(false, false)
    draft = 'Edited'
    expect(await screen.selectRecord(second)).toBe(true)
    expect(await screen.selectRecord(first)).toBe(true)
    await screen.activateRow()
    expect(screen.currentView?.type).toBe('tree')
    await screen.switchView({ type: 'form' })
    expect(screen.currentView?.type).toBe('form')
    expect(screen.currentRecord).toBe(first)
    expect(first.fieldGet('name')).toBe('Edited')
    expect(call).not.toHaveBeenCalled()
  })

  it('ignores nullish id order directions when creating records', async () => {
    for (const direction of [null, undefined]) {
      const { screen, group } = setup({ order: [['id', 'ASC']] })
      await screen.switchView()
      screen.order = [['id', direction]]
      const created = await screen.newRecord(false, false)
      expect(created).toBeDefined()
      expect(group.indexOf(created!)).toBe(0)
    }
  })

  it('uses the current order before the default order when positioning new records', async () => {
    const { screen, group } = setup({ order: [['id', 'DESC']] })
    await screen.switchView()
    screen.order = [['id', 'ASC']]
    const created = await screen.newRecord(false, false)
    expect(created).toBeDefined()
    expect(group.indexOf(created!)).toBe(group.length - 1)
  })

  it('navigates sibling groups and reports the hierarchical record position', async () => {
    const commit = vi.fn()
    const { screen, model, records: [first, second] } = setup({
      createView: () => ({ commit }),
    })
    await screen.switchView()
    const children = new Group(model)
    children.childName = 'children'
    children.setParent(first)
    const [child1, child2] = children.load([3, 4])
    await screen.selectRecord(child1)
    expect(screen.position).toEqual({ position: [0, 0], size: 2, count: 0, id: 3 })
    expect(screen.hasPrevious).toBe(true)
    await screen.navigate('previous')
    expect(screen.currentRecord).toBe(first)
    await screen.selectRecord(child2)
    await screen.clientAction('next')
    expect(screen.currentRecord).toBe(second)
    expect(screen.currentReference).toBe('party.party,2')
    expect(screen.hasNext).toBe(false)
    await screen.navigate('next')
    expect(screen.currentRecord).toBe(second)
    expect(commit).toHaveBeenCalled()
  })

  it('invalidates clean records and on-write dependencies on reload, preserving the dirty selection', async () => {
    const display = vi.fn()
    const focus = vi.fn()
    const { screen, call, records: [clean, dirty, dependency] } = setup({
      createView: () => ({ display, focus }),
    }, [1, 2, 3])
    await screen.switchView()
    for (const record of [clean, dirty, dependency]) await record.set({ name: 'Before' }, false)
    await screen.selectRecord(dirty)
    await dirty.fieldSetClient('name', 'Draft')
    call.mockResolvedValueOnce([1, 3])
    await screen.reload([1, 2], true)
    expect(call).toHaveBeenCalledExactlyOnceWith({
      method: 'model.party.party.changed', params: [[1, 2]], context: { company: 5 },
    })
    expect(clean.isLoaded('name')).toBe(false)
    expect(dependency.isLoaded('name')).toBe(false)
    expect(dirty.fieldGet('name')).toBe('Draft')
    expect(screen.currentRecord).toBe(dirty)
    expect(display).toHaveBeenCalledTimes(2)
    expect(focus).toHaveBeenLastCalledWith(false, false)
  })

  it('routes root reload through the search lifecycle and resets stale selection', async () => {
    const reset = vi.fn()
    const { screen, call, records: [first] } = setup({
      createView: () => ({ reset }),
      search: { fields: { name: { string: 'Name', type: 'char' } } },
    })
    await screen.switchView()
    await screen.selectRecord(first)
    call.mockResolvedValueOnce([2, 3])
    await screen.clientAction('reload')
    expect(call).toHaveBeenCalledExactlyOnceWith({
      method: 'model.party.party.search', params: [[], 0, 1000, null],
      context: { language: 'en', company: 5 },
    })
    expect(screen.page.ids).toEqual([2, 3])
    expect(screen.records.map(record => record.id)).toEqual([2, 3])
    expect(screen.currentRecord).toBeNull()
    expect(reset).toHaveBeenCalledOnce()
  })

  it('uses the active tree columns for typed search without separately supplied search fields', async () => {
    const definition = {
      ...tree,
      arch: '<tree><field name="name" string="Name"/><field name="status"/></tree>',
      fields: {
        ...tree.fields,
        name: { ...tree.fields.name, string: 'Server label' },
        status: { name: 'status', type: 'selection', string: 'Status', selection: [['ready', 'Ready']] },
      },
    } as const
    const { screen, call } = setup({ viewsPreload: { 17: definition } })
    await screen.switchView()
    expect(screen.parser.fields.active).toBeUndefined()
    call.mockResolvedValueOnce([2])
    await screen.search({ text: 'Name: Müller Status: Ready' })
    expect(call).toHaveBeenCalledExactlyOnceWith({
      method: 'model.party.party.search',
      params: [[['name', 'ilike', '%Müller%'], ['status', '=', 'ready']], 0, 1000, null],
      context: { language: 'en', company: 5 },
    })
  })

  it('fetches and caches the default tree search schema for a calendar without a loaded tree', async () => {
    const calendar = { type: 'calendar', view_id: 21, arch: '<calendar dtstart="start"/>' } as const
    const definition = {
      ...tree,
      arch: '<tree><field name="number"/></tree>',
      fields: { number: { name: 'number', type: 'char', string: 'Number' } },
    } as const
    const { screen, call, model } = setup({
      mode: ['calendar'], viewIds: [21], viewsPreload: { 21: calendar }, viewport: () => [900, 600],
    })
    call.mockResolvedValueOnce(definition).mockResolvedValueOnce([2]).mockResolvedValueOnce([2])
    await screen.switchView()
    expect(screen.numberOfViews).toBe(1)
    expect(model.fields.number).toBeUndefined()
    expect(call).toHaveBeenCalledExactlyOnceWith({
      method: 'model.party.party.fields_view_get', params: [false, 'tree'],
      context: { language: 'en', company: 5, screen_size: [900, 600], view_tree_width: true },
      processException: false,
    })
    await screen.search({ text: 'Number: P001' })
    await screen.clientAction('reload')
    for (const n of [2, 3]) {
      expect(call).toHaveBeenNthCalledWith(n, {
        method: 'model.party.party.search', params: [[['number', 'ilike', '%P001%']], 0, 1000, null],
        context: { language: 'en', company: 5 },
      })
    }
    expect(call).toHaveBeenCalledTimes(3)
  })

  it('resolves and caches dynamic search choices, including selection dependencies', async () => {
    const definition = {
      ...tree,
      arch: '<tree><field name="state"/><field name="category"/></tree>',
      fields: {
        state: { name: 'state', type: 'selection', string: 'State', selection: 'get_states', selection_change_with: ['company'] },
        category: { name: 'category', type: 'selection', string: 'Category', selection: 'get_categories' },
      },
    }
    const { screen, call } = setup({ viewsPreload: { 17: definition, 29: form } })
    call.mockResolvedValueOnce([['draft', 'Draft'], ['confirmed', 'Confirmed']])
      .mockResolvedValueOnce([['b', 'Business']]).mockResolvedValueOnce([2])
    await screen.switchView()
    expect(screen.parser.fields.state.selection).toEqual([['confirmed', 'Confirmed'], ['draft', 'Draft']])
    expect(call).toHaveBeenNthCalledWith(1, { method: 'model.party.party.get_states', params: [{ company: null }], context: {} })
    expect(call).toHaveBeenNthCalledWith(2, { method: 'model.party.party.get_categories', params: [], context: {} })
    await screen.switchView({ type: 'form' })
    await screen.switchView({ type: 'tree' })
    await screen.search({ text: 'State: Confirmed Category: Business' })
    expect(call).toHaveBeenNthCalledWith(3, {
      method: 'model.party.party.search',
      params: [[['state', '=', 'confirmed'], ['category', '=', 'b']], 0, 1000, null],
      context: { language: 'en', company: 5 },
    })
    expect(call).toHaveBeenCalledTimes(3)
  })

  it('searches common audit fields even when the tree does not display them', async () => {
    const { screen, call } = setup()
    await screen.switchView()
    expect(screen.parser.fields).toMatchObject({
      id: { type: 'integer', string: 'ID' },
      create_uid: { type: 'many2one', string: 'Created by' },
      create_date: { type: 'datetime', string: 'Created at', format: '"%H:%M:%S"' },
      write_uid: { type: 'many2one', string: 'Modified by' },
      write_date: { type: 'datetime', string: 'Modified at', format: '"%H:%M:%S"' },
    })
    expect(screen.parser.fields.rec_name).toBeUndefined()
    call.mockResolvedValueOnce([42])
    await screen.search({ text: 'ID: 42' })
    expect(call).toHaveBeenCalledExactlyOnceWith({
      method: 'model.party.party.search', params: [[['id', '=', 42]], 0, 1000, null],
      context: { language: 'en', company: 5 },
    })
  })
})

describe('Screen state and toolbar', () => {
  it('loads tree-state JSON, restores selection before focus, and stores paths with its domain', async () => {
    const restored: ScreenViewState = { expanded: [[2]], selected: [[2, 4]] }
    const domain: Domain = [['active', '=', true]]
    const invalidateCache = vi.fn()
    const saveColumnWidths = vi.fn()
    const order: string[] = []
    const adapter: ScreenView = {
      display: state => { order.push(state ? 'restore' : 'display') },
      focus: () => { order.push('focus') },
      expandedPaths: restored.expanded, selectedPaths: restored.selected, saveColumnWidths,
    }
    const definition = {
      ...tree,
      arch: '<tree tree_state="1"><field name="name"/></tree>',
      field_childs: 'children',
    }
    const { call, screen } = setup({
      viewsPreload: { 17: definition }, domain, state: { invalidateCache }, createView: () => adapter,
    }, [])
    const display = vi.spyOn(adapter, 'display')
    call.mockResolvedValueOnce(['[[2]]', '[[2,4]]']).mockResolvedValueOnce(null)
    await screen.switchView()
    await screen.display()
    expect(display).toHaveBeenCalledWith(restored)
    expect(order).toEqual(['display', 'restore', 'focus', 'display'])
    expect(call).toHaveBeenNthCalledWith(1, {
      method: 'model.ir.ui.view_tree_state.get', params: ['party.party', '[["active","=",true]]', 'children'], context: {},
    })
    await screen.load([2])
    expect(display).toHaveBeenLastCalledWith(restored)
    await screen.saveTreeState()
    expect(call).toHaveBeenNthCalledWith(2, {
      method: 'model.ir.ui.view_tree_state.set',
      params: ['party.party', '[["active","=",true]]', 'children', '[[2]]', '[[2,4]]'], context: {},
    })
    expect(saveColumnWidths).toHaveBeenCalledOnce()
    expect(invalidateCache).toHaveBeenCalledExactlyOnceWith('model.ir.ui.view_tree_state.get')
    screen.clear()
    await screen.load([2])
    expect(display).toHaveBeenLastCalledWith(restored)
    expect(call).toHaveBeenCalledTimes(2)
  })


  it('retargets ids-only sorting searches when a nested screen changes groups', async () => {
    const { call, model, screen } = setup({}, [])
    const parentGroup = new Group(model)
    const [parent] = parentGroup.load([99])
    const firstChildren = new Group(model)
    firstChildren.setParent(parent)
    firstChildren.load([1, 2])
    const secondChildren = new Group(model)
    secondChildren.setParent(parent)
    secondChildren.load([3])

    screen.setGroup(firstChildren)
    call.mockResolvedValueOnce([2, 1])
    await screen.searchFilter('', true)
    screen.setGroup(secondChildren)
    call.mockResolvedValueOnce([3])
    await screen.searchFilter('', true)

    expect(call.mock.calls.map(([request]) => request.params?.[0])).toEqual([
      [['id', 'in', [1, 2]]],
      [['id', 'in', [3]]],
    ])
  })

  it('persists the current form selection locally across a group clear without server writes', async () => {
    const { call, screen, records: [, second] } = setup()
    await screen.switchView({ type: 'form' })
    await screen.selectRecord(second)
    await screen.saveTreeState(false)
    screen.clear()
    await screen.load([1, 2])
    expect(screen.currentRecord?.id).toBe(2)
    expect(screen.currentRecord).not.toBe(second)
    expect(call).not.toHaveBeenCalled()
  })

  it('dispatches tree_open and selected-record server buttons with timestamps, then reloads', async () => {
    const openKeyword = vi.fn()
    const executeAction = vi.fn()
    const confirm = vi.fn(() => true)
    const recordSaved = vi.fn()
    const button = { name: 'process', confirm: 'Continue?' }
    const { call, screen, records } = setup({
      viewsPreload: { 17: { ...tree, arch: '<tree keyword_open="1" on_write="changed"><field name="name"/></tree>' } },
      commands: { openKeyword, executeAction, confirm, recordSaved },
      createView: () => ({
        get selectedRecords() { return records },
        buttons: [button, { name: 'update', type: 'instance' }, { name: 'hidden', states: { invisible: true } }],
      }),
    })
    await screen.switchView()
    await records[0].set({ name: 'First', _timestamp: '11' }, false)
    await records[1].set({ name: 'Second', _timestamp: '12' }, false)
    await screen.selectRecord(records[0])
    await screen.activateRow()
    expect(openKeyword).toHaveBeenCalledExactlyOnceWith('tree_open', {
      model: 'party.party', id: 1, ids: [1],
    }, { company: 5 })
    expect(screen.buttons).toEqual([button])
    call.mockResolvedValueOnce(42).mockResolvedValueOnce([])
    await screen.executeButton(button)
    expect(confirm).toHaveBeenCalledExactlyOnceWith('Continue?')
    expect(call).toHaveBeenNthCalledWith(1, {
      method: 'model.party.party.process', params: [[1, 2]],
      context: { language: 'en', company: 5, _timestamp: { 'party.party,1': '11', 'party.party,2': '12' } },
    })
    expect(call).toHaveBeenNthCalledWith(2, {
      method: 'model.party.party.changed', params: [[1, 2]], context: { company: 5 },
    })
    expect(executeAction).toHaveBeenCalledExactlyOnceWith(42, {
      model: 'party.party', id: 1, ids: [1, 2],
    }, { language: 'en', company: 5 })
    expect(recordSaved).toHaveBeenCalledOnce()
    expect(records[0].isLoaded('name')).toBe(false)
  })
})
