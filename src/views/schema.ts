/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */

export const viewTypes = ['tree', 'form', 'graph', 'calendar', 'list-form'] as const
export type ViewType = typeof viewTypes[number]
export type ViewId = number | null

export type XmlAttributes = Readonly<Partial<Record<string, string>>>

export interface ViewNodeAttributes {
  readonly name?: string
  readonly widget?: string
  readonly [name: string]: unknown
}

interface Node<Tag extends string, Attributes = ViewNodeAttributes> {
  readonly type: Tag
  readonly attributes: Attributes
}

export interface FieldNode extends Node<'field'> {
  readonly name: string
}

export type FormField = FieldNode & { readonly excluded: boolean }
type FormLeaf = Node<'button' | 'link' | 'image' | 'newline'>
type FormCaption = Node<'label' | 'separator'> & { readonly excluded: boolean }

type FormGrid<Tag extends string> = Node<Tag> & FormLayout

export interface FormLayout {
  readonly columns: number
  readonly children: readonly FormNode[]
}

export type FormNode =
  | FormField
  | FormLeaf
  | FormCaption
  | (FormGrid<'group'> & { readonly excluded: boolean })
  | (Node<'notebook'> & { readonly children: readonly FormGrid<'page'>[] })
  | (Node<'hpaned' | 'vpaned'> & { readonly children: readonly FormGrid<'child'>[] })

export type TreeAffix = Node<'prefix' | 'suffix', XmlAttributes> & { readonly name: string }
export interface TreeField extends FieldNode {
  readonly affixes: readonly TreeAffix[]
  readonly sortable: boolean
  readonly optional: boolean
}
export type TreeNode = TreeField | Node<'button'>

export const graphTypes = ['vbar', 'hbar', 'line', 'pie'] as const
export type GraphType = typeof graphTypes[number]
export type GraphField = Node<'field', XmlAttributes> & { readonly name: string }

interface View<Tag extends ViewType, Attributes = XmlAttributes> extends Node<Tag, Attributes> {
  readonly id: ViewId
  readonly onWrite: string | undefined
}

export interface FormView extends View<'form'>, FormLayout {}
// fields_view_get returns a <form> architecture for list-form.
export interface ListFormView extends View<'list-form'>, FormLayout {}

export interface TreeView extends View<'tree'> {
  readonly childrenField: string | null
  readonly children: readonly TreeNode[]
}

export interface GraphView extends View<'graph'> {
  readonly chart: GraphType
  readonly x: GraphField | null
  readonly y: readonly GraphField[]
}

export interface CalendarView extends View<'calendar', ViewNodeAttributes> {
  readonly children: readonly FieldNode[]
}

export type ViewDescriptor = TreeView | FormView | GraphView | CalendarView | ListFormView
export type ViewOf<T extends ViewType> = Extract<ViewDescriptor, { type: T }>
