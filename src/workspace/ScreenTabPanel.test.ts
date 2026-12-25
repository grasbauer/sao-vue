// @vitest-environment jsdom
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { Group, Model } from '../data'
import { ScreenController } from '../screens/controller'
import { TreeViewController } from '../views/tree/controller'
import ScreenTabPanel from './ScreenTabPanel.vue'
import { FormWorkspaceTab } from './tabs'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
})

it('uses inline List editing for new records', async () => {
  const model = new Model('fixture.tree.editable', { context: {}, call: vi.fn() })
  const group = new Group(model)
  const screen = new ScreenController(group, {
    mode: ['tree'],
    viewsPreload: { tree: { type: 'tree', view_id: 1, arch: '<tree editable="1"><field name="name"/></tree>',
      fields: { name: { name: 'name', type: 'char', string: 'Name' } } } },
    createView: (view, screen) => view.type === 'tree' ? new TreeViewController(view, screen) : {},
  })
  await screen.switchView()
  const [existing] = group.load([1], false, -1, { 1: { id: 1, name: 'Existing record' } })
  const tab = new FormWorkspaceTab(screen, { model: model.name })
  const wrapper = mount(ScreenTabPanel, { props: { tab }, global: { stubs: { SearchPanel: true } } })
  const draft = await screen.newRecord(false)
  await flushPromises()
  expect(wrapper.get<HTMLInputElement>('td.edited input').element.value).toBe('')
  expect(screen.currentRecord).toBe(draft)
  await screen.cancelCurrent()
  await flushPromises()

  const nextDraft = (await screen.newRecord(false))!
  const save = vi.spyOn(nextDraft, 'save').mockResolvedValue()
  await flushPromises()
  await wrapper.get('td.edited input').trigger('keydown', { key: 'ArrowDown' })
  await flushPromises()
  expect(save).toHaveBeenCalledOnce()
  expect((screen.currentViewController as TreeViewController).editedRow?.record).toBe(existing)
  expect(wrapper.get<HTMLInputElement>('td.edited input').element.value).toBe('Existing record')
  await wrapper.get('td.edited input').trigger('keydown', { key: 'Escape' })
  await flushPromises()
})
