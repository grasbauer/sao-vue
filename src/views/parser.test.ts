// @vitest-environment jsdom

import { expect, test } from 'vitest'
import calendarXml from './fixtures/calendar.xml?raw'
import formXml from './fixtures/form.xml?raw'
import graphXml from './fixtures/graph.xml?raw'
import listFormXml from './fixtures/list-form.xml?raw'
import treeXml from './fixtures/tree.xml?raw'
import { parseView, ViewParseError } from './parser'
import type { ViewDefinition } from './parser'

const fields = {
  name: { type: 'char', string: 'Name', help: 'Server help', sortable: false },
  amount: { type: 'numeric', string: 'Total', symbol: 'currency' },
  date: { type: 'date', string: 'Date' },
  parent: { type: 'many2one', invisible: true, relation: 'test.parent' },
}

test('form keeps layout order, XML precedence, and excluded field positions', () => {
  const view = parseView({ type: 'form', view_id: 11, fields, arch: formXml }, {
    excludeField: 'parent',
    gettext: text => ` ${text}`,
  })
  expect(view).toMatchObject({
    type: 'form', id: 11, columns: 6, onWrite: 'refresh_lines',
    attributes: { future_root: 'kept' },
    children: [
      { type: 'label', attributes: { string: 'Name :', yalign: 0.5 } },
      { type: 'field', name: 'name', attributes: {
        widget: 'char', readonly: false, colspan: 2, xexpand: 1, xalign: 0,
        help: 'Server help', custom_option: 'safe text',
      } },
      { type: 'newline' },
      { type: 'group', columns: 2, attributes: { homogeneous: true }, children: [
        { type: 'separator', attributes: { string: 'Section' } },
        { type: 'field', name: 'name', attributes: {
          widget: 'password', string: 'Override', help: 'XML help',
        } },
        { type: 'field', name: 'parent', excluded: true, attributes: {
          invisible: '0', relation: 'test.parent',
        } },
      ] },
      { type: 'notebook', attributes: { yexpand: true, yfill: true, colspan: 4 }, children: [
        { type: 'page', columns: 4, attributes: { string: 'General' }, children: [
          { type: 'hpaned', attributes: { position: 35 }, children: [
            { type: 'child', children: [{ type: 'button' }] },
            { type: 'child', children: [{ type: 'link' }, { type: 'image' }] },
          ] },
        ] },
      ] },
    ],
  })
  if (view.type !== 'form') throw new Error('Expected a form')
  expect(view.children[1].attributes).not.toHaveProperty('sortable')
})

test('tree keeps the hierarchy field and ordered columns and affixes', () => {
  expect(parseView({
    type: 'tree', view_id: 12, field_childs: 'lines', fields, arch: treeXml,
  }, { excludeField: 'amount' })).toMatchObject({
    type: 'tree', childrenField: 'lines', onWrite: 'refresh_lines',
    attributes: { editable: '1', sequence: 'position' },
    children: [
      { type: 'field', name: 'name', sortable: false, attributes: { widget: 'char', icon: 'icon' }, affixes: [
        { type: 'prefix', name: 'name', attributes: { string: 'Item: ' } },
        { type: 'suffix', name: 'unit', attributes: { icon: 'tryton-tag' } },
      ] },
      { type: 'button', attributes: { name: 'confirm', multiple: '1' } },
      { type: 'field', name: 'amount', optional: false, sortable: false, attributes: {
        widget: 'numeric', symbol: 'currency', width: 125, sum: '1', optional: '1',
      } },
    ],
  })
  expect(parseView({
    type: 'tree', view_id: 12, fields,
    arch: '<tree><field name="name"/><field name="amount" optional="1"/></tree>',
  })).toMatchObject({
    children: [{ sortable: false, optional: false }, { sortable: true, optional: true }],
  })
})

test('graph defaults to vbar and inherits labels without applying widget defaults', () => {
  const view = parseView({ type: 'graph', view_id: 13, fields, arch: graphXml })
  expect(view).toMatchObject({
    chart: 'vbar',
    x: { name: 'date', attributes: { string: 'Date' } },
    y: [
      { name: 'amount', attributes: { key: 'total', string: 'Total', fill: '0' } },
      { name: '#', attributes: { string: 'Count' } },
      { name: 'amount', attributes: { key: 'override', string: 'Override', domain: '[]' } },
    ],
  })
  if (view.type !== 'graph') throw new Error('Expected a graph')
  expect(view.y[0].attributes).not.toHaveProperty('widget')
})

test('calendar preserves event fields and normalizes dimensions', () => {
  expect(parseView({ type: 'calendar', view_id: 14, fields, arch: calendarXml })).toMatchObject({
    type: 'calendar',
    attributes: { dtstart: 'date', dtend: 'end', mode: 'week', height: 320, width: 500 },
    children: [{ name: 'name' }, { name: 'amount' }],
  })
})

test('list-form dispatch uses the declared type with a form XML root', () => {
  expect(parseView({ type: 'list-form', view_id: null, fields, arch: listFormXml })).toMatchObject({
    type: 'list-form', id: null, columns: 4,
    attributes: { creatable: '0' },
    children: [{ type: 'group', columns: 2, children: [
      { type: 'label', attributes: { string: '' } },
      { type: 'field', attributes: { widget: 'char' } },
    ] }],
  })
})

test('unknown attributes remain inert data, including own names that collide with prototypes', () => {
  const view = parseView({
    type: 'form', view_id: null,
    arch: '<form><field name="constructor" __proto__="inert" extension="0"/></form>',
  })
  if (view.type !== 'form') throw new Error('Expected a form')
  const { attributes } = view.children[0]
  expect(Object.hasOwn(attributes, '__proto__')).toBe(true)
  expect(attributes.__proto__).toBe('inert')
  expect(Object.getPrototypeOf(attributes)).toBe(Object.prototype)
  expect(attributes).toMatchObject({ name: 'constructor', extension: '0' })
  expect(attributes).not.toHaveProperty('widget')
})

test.each([
  ['form', '<form><group><future/></group></form>', 'Unexpected <future> inside <group>'],
  ['tree', '<tree><field name="name"><future/></field></tree>', 'Unexpected <future> inside <field>'],
  ['graph', '<graph><x><future/></x></graph>', 'Unexpected <future> inside <x>'],
  ['calendar', '<calendar><future/></calendar>', 'Unexpected <future> inside <calendar>'],
  ['list-form', '<form><future/></form>', 'Unexpected <future> inside <form>'],
  ['form', '<form xmlns="urn:extension"/>', 'Expected <form> for form'],
  ['form', '<form><field/></form>', '<field> requires a name'],
  ['form', '<form><field name="name"></form>', 'Invalid view XML'],
  ['tree', '<form/>', 'Expected <tree> for tree'],
  ['graph', '<graph type="future"/>', 'Unsupported graph type: future'],
] satisfies [ViewDefinition['type'], string, string][])(
  'rejects invalid %s architecture %s with a parse error',
  (type, arch, message) => {
    expect(() => parseView({ type, view_id: null, arch })).toThrow(ViewParseError)
    expect(() => parseView({ type, view_id: null, arch })).toThrow(message)
  },
)
