/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Editable tree widget registry ported from Sao.View.EditableTree.WIDGETS.
import { defineComponent, h } from 'vue'
import type { Component } from 'vue'
import {
  BinaryWidget,
  BooleanWidget,
  CharWidget,
  LinkWidget,
  Many2OneWidget,
  NumberWidget,
  ReferenceWidget,
  SelectionWidget,
  TemporalWidget,
  TimeDeltaWidget,
} from '../form/widgets'
import type { ScalarWidgetProps } from '../form/widgets/common'

const CollectionEditor = defineComponent({
  name: 'TreeCollectionEditor',
  props: {
    field: { type: Object, required: true },
    record: { type: Object, required: true },
    state: { type: Object, required: true },
  },
  setup(props) {
    const typed = props as unknown as ScalarWidgetProps
    return () => {
      const field = typed.record.model.fields[typed.field.name]
      const value = field?.getClient(typed.record)
      const length = value && typeof value === 'object' && 'length' in value
        ? Number(value.length) : 0
      return h('input', {
        class: 'form-control input-sm tree-collection-editor',
        readonly: true,
        value: `( ${length} )`,
      })
    }
  },
})

export const treeEditorRegistry = {
  binary: BinaryWidget,
  boolean: BooleanWidget,
  callto: LinkWidget,
  char: CharWidget,
  date: TemporalWidget,
  email: LinkWidget,
  float: NumberWidget,
  integer: NumberWidget,
  many2many: CollectionEditor,
  many2one: Many2OneWidget,
  numeric: NumberWidget,
  one2many: CollectionEditor,
  one2one: Many2OneWidget,
  reference: ReferenceWidget,
  selection: SelectionWidget,
  sip: LinkWidget,
  text: CharWidget,
  time: TemporalWidget,
  timedelta: TimeDeltaWidget,
  url: LinkWidget,
} satisfies Record<string, Component>

export type TreeEditorWidget = keyof typeof treeEditorRegistry

export function treeEditorFor(widget: unknown): Component | undefined {
  return typeof widget === 'string' && Object.hasOwn(treeEditorRegistry, widget)
    ? treeEditorRegistry[widget as TreeEditorWidget]
    : undefined
}
