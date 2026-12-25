/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view.js, sao/src/screen.js and sao/src/view/.
import type { FieldDescription } from '../data/types'
import { graphTypes, viewTypes } from './schema'
import type {
  CalendarView, FieldNode, FormLayout, FormNode, GraphField, GraphView, TreeNode, TreeView,
  ViewDescriptor, ViewId, ViewNodeAttributes, ViewType, XmlAttributes,
} from './schema'

type FieldMetadata = Readonly<Partial<FieldDescription>>
type Fields = Readonly<Record<string, FieldMetadata>>

export interface ViewDefinition {
  readonly arch: string
  readonly type: ViewType
  readonly view_id: ViewId
  readonly field_childs?: string | null
  readonly fields?: Fields
}

export interface ViewParseOptions {
  readonly excludeField?: string
  readonly gettext?: (text: string) => string
}

export class ViewParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ViewParseError'
  }
}

const fieldDefaults = [
  'relation', 'domain', 'selection', 'string', 'states', 'relation_field', 'views',
  'invisible', 'add_remove', 'sort', 'context', 'size', 'filename', 'autocomplete',
  'translate', 'create', 'delete', 'selection_change_with', 'schema_model', 'required',
  'help_selection', 'help_field', 'order', 'symbol', 'monetary',
] as const

const numericAttributes = [
  'yexpand', 'yfill', 'xexpand', 'xfill', 'colspan', 'position', 'height', 'width',
  'xalign', 'yalign',
] as const

function xmlAttributes(node: Element): XmlAttributes {
  return Object.fromEntries(Array.from(node.attributes, ({ name, value }) => [name, value]))
}

function unexpected(node: Element): never {
  throw new ViewParseError(
    `Unexpected <${node.tagName}> inside <${node.parentElement?.tagName}>`,
  )
}

function expectTag(node: Element, tag: string): void {
  if (node.tagName !== tag || node.namespaceURI) unexpected(node)
}

function expectLeaf(node: Element): void {
  if (node.firstElementChild) unexpected(node.firstElementChild)
}

function fieldName(node: Element): string {
  const name = node.getAttribute('name')
  if (!name) throw new ViewParseError('<field> requires a name')
  return name
}

export function parseView(definition: ViewDefinition, options: ViewParseOptions = {}): ViewDescriptor {
  return new XMLViewParser(definition.fields, options).parse(definition)
}

class XMLViewParser {
  constructor(
    private readonly fields: Fields = {},
    private readonly options: ViewParseOptions,
  ) {}

  parse(definition: ViewDefinition): ViewDescriptor {
    const { arch, type, view_id: id, field_childs: childrenField = null } = definition
    if (!viewTypes.includes(type)) throw new ViewParseError(`Unsupported view type: ${type}`)

    const document = new DOMParser().parseFromString(arch, 'application/xml')
    if (document.getElementsByTagNameNS(
      'http://www.mozilla.org/newlayout/xml/parsererror.xml', 'parsererror',
    ).length) {
      throw new ViewParseError('Invalid view XML')
    }
    const root = document.documentElement
    const expected = type === 'list-form' ? 'form' : type
    if (root.tagName !== expected || root.namespaceURI) {
      throw new ViewParseError(`Expected <${expected}> for ${type}, got <${root.tagName}>`)
    }

    const attributes = xmlAttributes(root)
    const shared = { id, attributes, onWrite: attributes.on_write || undefined }
    switch (type) {
      case 'form':
      case 'list-form':
        return { ...shared, type, ...this.formLayout(root) }
      case 'tree':
        return { ...shared, type, ...this.tree(root, attributes, childrenField) }
      case 'graph':
        return { ...shared, type, ...this.graph(root, attributes) }
      case 'calendar':
        return { ...shared, type, ...this.calendar(root) }
    }
  }

  private field(name: string | undefined): FieldMetadata | undefined {
    return name && Object.hasOwn(this.fields, name) ? this.fields[name] : undefined
  }

  private nodeAttributes(node: Element): ViewNodeAttributes {
    const raw = xmlAttributes(node)
    const attributes: { name?: string; widget?: string; [key: string]: unknown } = { ...raw }
    for (const key of ['readonly', 'homogeneous']) {
      if (raw[key]) attributes[key] = Number(raw[key]) === 1
    }
    for (const key of numericAttributes) {
      if (raw[key]) attributes[key] = Number(raw[key])
    }
    const field = this.field(raw.name)
    if (field && Object.keys(field).length) {
      if (!raw.widget) attributes.widget = field.type
      if (node.tagName === 'label' && raw.string === undefined) {
        attributes.string = String(field.string) + (this.options.gettext?.(':') ?? ':')
      }
      if (node.tagName === 'field' && !raw.help) attributes.help = field.help
      for (const key of fieldDefaults) {
        if (Object.hasOwn(field, key) && !Object.hasOwn(attributes, key)) {
          attributes[key] = field[key]
        }
      }
    }
    return attributes
  }

  private formLayout(node: Element): FormLayout {
    return {
      columns: Number(node.getAttribute('col') || 4),
      children: Array.from(node.children, child => this.formNode(child)),
    }
  }

  private isExcluded(name: string | undefined): boolean {
    return Boolean(name && name === this.options.excludeField)
  }

  private formNode(node: Element): FormNode {
    if (node.namespaceURI) unexpected(node)
    const attributes = this.nodeAttributes(node)
    const excluded = this.isExcluded(attributes.name)
    const type = node.tagName
    switch (type) {
      case 'field': {
        expectLeaf(node)
        const name = fieldName(node)
        if (excluded) return { type, name, excluded, attributes }
        const xalign = attributes.xexpand ? 0 : 0.5
        const yalign = attributes.yexpand === undefined ? {} : { yalign: attributes.yexpand ? 0 : 0.5 }
        return { type, name, excluded, attributes: { xalign, ...yalign, ...attributes } }
      }
      case 'label':
        expectLeaf(node)
        return {
          type, excluded,
          attributes: excluded ? attributes : { xexpand: 0, yalign: 0.5, ...attributes },
        }
      case 'separator':
        expectLeaf(node)
        return { type, attributes, excluded }
      case 'group':
        return {
          type, excluded,
          attributes: { xalign: 0.5, yalign: 0.5, ...attributes },
          ...(excluded ? { columns: Number(node.getAttribute('col') || 4), children: [] } : this.formLayout(node)),
        }
      case 'notebook': {
        const children = Array.from(node.children).flatMap(child => {
          expectTag(child, 'page')
          const attributes = this.nodeAttributes(child)
          return this.isExcluded(attributes.name)
            ? []
            : [{ type: 'page' as const, attributes, ...this.formLayout(child) }]
        })
        return {
          type, children,
          attributes: { yexpand: true, yfill: true, colspan: 4, ...attributes },
        }
      }
      case 'hpaned':
      case 'vpaned':
        return {
          type, attributes,
          children: Array.from(node.children, child => {
            expectTag(child, 'child')
            return { type: 'child', attributes: this.nodeAttributes(child), ...this.formLayout(child) }
          }),
        }
      case 'button':
      case 'image':
      case 'link':
      case 'newline':
        expectLeaf(node)
        return { type, attributes }
      default:
        return unexpected(node)
    }
  }

  private tree(
    root: Element, attributes: XmlAttributes, childrenField: string | null,
  ): Pick<TreeView, 'children' | 'childrenField'> {
    const sortable = !attributes.sequence && !childrenField
    return { childrenField, children: Array.from(root.children, node => this.treeNode(node, sortable)) }
  }

  private treeNode(node: Element, sortable: boolean): TreeNode {
    const attributes = this.nodeAttributes(node)
    if (node.tagName === 'button' && !node.namespaceURI) {
      expectLeaf(node)
      return { type: 'button', attributes }
    }
    expectTag(node, 'field')
    const name = fieldName(node)
    return {
      type: 'field', name, attributes,
      sortable: sortable && this.field(name)?.sortable !== false,
      optional: attributes.optional !== undefined && !this.isExcluded(name),
      affixes: Array.from(node.children, affix => {
        const type = affix.tagName
        if ((type !== 'prefix' && type !== 'suffix') || affix.namespaceURI) unexpected(affix)
        expectLeaf(affix)
        const attributes = xmlAttributes(affix)
        return { type, name: attributes.name || name, attributes }
      }),
    }
  }

  private graph(root: Element, attributes: XmlAttributes): Pick<GraphView, 'chart' | 'x' | 'y'> {
    const chart = graphTypes.find(chart => chart === (attributes.type || 'vbar'))
    if (!chart) throw new ViewParseError(`Unsupported graph type: ${attributes.type}`)
    let x: GraphField | null = null
    const y: GraphField[] = []
    for (const axis of root.children) {
      if ((axis.tagName !== 'x' && axis.tagName !== 'y') || axis.namespaceURI) unexpected(axis)
      for (const node of axis.children) {
        expectTag(node, 'field')
        expectLeaf(node)
        const name = fieldName(node)
        const attributes = xmlAttributes(node)
        const label = this.field(name)?.string
        const field: GraphField = {
          type: 'field', name,
          attributes: !attributes.string && name !== '#' && typeof label === 'string'
            ? { ...attributes, string: label }
            : attributes,
        }
        if (axis.tagName === 'x') x = field
        else y.push(field)
      }
    }
    return { chart, x, y }
  }

  private calendar(root: Element): Pick<CalendarView, 'attributes' | 'children'> {
    return {
      attributes: this.nodeAttributes(root),
      children: Array.from(root.children, (node): FieldNode => {
        expectTag(node, 'field')
        expectLeaf(node)
        return { type: 'field', name: fieldName(node), attributes: this.nodeAttributes(node) }
      }),
    }
  }
}
