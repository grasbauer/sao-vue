// @vitest-environment jsdom

import { mount } from '@vue/test-utils'
import { h } from 'vue'
import { expect, test } from 'vitest'
import {
  ViewHost, idPathToPath, parseView, resolveWidget, viewIdsFor,
} from './index'
import type { ViewRendererProps, ViewRendererRegistry, WidgetRendererRegistry } from './index'

test('the host dispatches to the registered renderer, forwarding the active view and screen', async () => {
  const tree = ({ view, screen }: ViewRendererProps<'tree'>) =>
    h('div', `Tree ${view.id}: ${screen.records.length}`)
  const form = ({ view, screen }: ViewRendererProps<'form'>) =>
    h('div', `Form ${view.id}: ${screen.readonly}`)
  const renderers = { tree, form } satisfies ViewRendererRegistry
  const screen = { readonly: true, records: [], currentRecord: null }
  const wrapper = mount(ViewHost, {
    props: { view: null, renderers, screen },
    slots: { unregistered: ({ view }) => `No renderer for ${view.type}` },
  })
  expect(wrapper.text()).toBe('')

  await wrapper.setProps({ view: parseView({ type: 'tree', view_id: 3, arch: '<tree/>' }) })
  expect(wrapper.text()).toBe('Tree 3: 0')
  const firstTree = wrapper.get('div').element

  await wrapper.setProps({ view: parseView({ type: 'tree', view_id: 4, arch: '<tree/>' }) })
  expect(wrapper.text()).toBe('Tree 4: 0')
  expect(wrapper.get('div').element).not.toBe(firstTree)

  await wrapper.setProps({ view: parseView({ type: 'form', view_id: 4, arch: '<form/>' }) })
  expect(wrapper.text()).toBe('Form 4: true')

  await wrapper.setProps({ view: parseView({ type: 'list-form', view_id: 4, arch: '<form/>' }) })
  expect(wrapper.text()).toBe('No renderer for list-form')
  wrapper.unmount()
})

test('widget lookup preserves scoped Tryton aliases and supports explicit overrides', () => {
  const base = () => h('div')
  const override = () => h('div')
  const registry = {
    form: { float: base, datetime: base, numeric: override },
    tree: { float: base, url: override },
  } satisfies WidgetRendererRegistry
  expect(resolveWidget(registry, 'form', 'numeric')).toBe(override)
  expect(resolveWidget(registry, 'form', 'timestamp')).toBe(base)
  expect(resolveWidget(registry, 'tree', 'numeric')).toBe(base)
  expect(resolveWidget(registry, 'tree', 'email')).toBe(override)
  expect(resolveWidget(registry, 'form', 'email')).toBeUndefined()
  expect(resolveWidget(registry, 'form', 'constructor')).toBeUndefined()
})

test('view IDs are rotated to the requested mode without dropping the other IDs', () => {
  const view = parseView({
    type: 'form', view_id: null,
    arch: '<form><field name="lines" mode="tree,form,graph" view_ids="20,11,13"/></form>',
  })
  if (view.type !== 'form') throw new Error('Expected a form')
  const { attributes } = view.children[0]
  expect(viewIdsFor('form', attributes)).toEqual(['11', '13', '20'])
  expect(viewIdsFor('calendar', attributes)).toEqual([])
  expect(viewIdsFor('form', { view_ids: '20' })).toEqual([])
  expect(viewIdsFor('form', { view_ids: '20,11' })).toEqual(['11', '20'])
})

test('hierarchical ID paths give row indexes up to the first unmatched record', () => {
  const tree = { rows: [
    { record: { id: 2 } },
    { record: { id: 4 }, rows: [{ record: { id: 6 } }, { record: { id: 8 } }] },
  ] }
  expect(idPathToPath(tree, ['4', 8])).toEqual([1, 1])
  expect(idPathToPath(tree, [4, 5])).toEqual([1])
  expect(idPathToPath(tree, [5, 8])).toEqual([])
  expect(idPathToPath(tree, undefined)).toEqual([])
})
