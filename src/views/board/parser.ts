/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/board.js (Sao.View.BoardXMLViewParser).
import { ViewParseError } from '../parser'
import type { ViewId, ViewNodeAttributes, XmlAttributes } from '../schema'

export interface BoardViewDefinition {
  readonly arch: string
  readonly view_id?: ViewId
}

export interface BoardActionNode {
  readonly type: 'action'
  readonly name: string
  readonly attributes: ViewNodeAttributes
}

interface BoardLeafNode {
  readonly type: 'field' | 'label' | 'separator' | 'button' | 'image' | 'link' | 'newline'
  readonly attributes: ViewNodeAttributes
}

export interface BoardGrid<Tag extends string> {
  readonly type: Tag
  readonly attributes: ViewNodeAttributes
  readonly columns: number
  readonly children: readonly BoardNode[]
}

export type BoardNode =
  | BoardActionNode
  | BoardLeafNode
  | BoardGrid<'group'>
  | {
      readonly type: 'notebook'
      readonly attributes: ViewNodeAttributes
      readonly children: readonly BoardGrid<'page'>[]
    }
  | {
      readonly type: 'hpaned' | 'vpaned'
      readonly attributes: ViewNodeAttributes
      readonly children: readonly BoardGrid<'child'>[]
    }

export type BoardAnyNode = BoardNode | BoardGrid<'page'> | BoardGrid<'child'>

export interface BoardView {
  readonly type: 'board'
  readonly id: ViewId
  readonly attributes: XmlAttributes
  readonly columns: number
  readonly children: readonly BoardNode[]
}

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

function nodeAttributes(node: Element): ViewNodeAttributes {
  const raw = xmlAttributes(node)
  const attributes: { [key: string]: unknown } = { ...raw }
  for (const key of ['readonly', 'homogeneous']) {
    if (raw[key]) attributes[key] = Number(raw[key]) === 1
  }
  for (const key of numericAttributes) {
    if (raw[key]) attributes[key] = Number(raw[key])
  }
  return attributes
}

function grid<Tag extends string>(node: Element, type: Tag, attributes = nodeAttributes(node)): BoardGrid<Tag> {
  return {
    type,
    attributes,
    columns: Number(node.getAttribute('col') || 4),
    children: Array.from(node.children, child => parseNode(child)),
  }
}

function parseAction(node: Element): BoardActionNode {
  expectLeaf(node)
  const attributes = nodeAttributes(node)
  const name = attributes.name
  if (typeof name !== 'string' || !name) throw new ViewParseError('<action> requires a name')
  return {
    type: 'action',
    name,
    attributes: {
      yexpand: attributes.yexpand === undefined ? true : attributes.yexpand,
      yfill: attributes.yfill === undefined ? true : attributes.yfill,
      ...attributes,
      name,
    },
  }
}

function parseNode(node: Element): BoardNode {
  if (node.namespaceURI) unexpected(node)
  const type = node.tagName
  const attributes = nodeAttributes(node)
  switch (type) {
    case 'action':
      return parseAction(node)
    case 'field':
    case 'label':
    case 'separator':
    case 'button':
    case 'image':
    case 'link':
    case 'newline':
      expectLeaf(node)
      return { type, attributes }
    case 'group':
      return grid(node, type, { xalign: 0.5, yalign: 0.5, ...attributes })
    case 'notebook': {
      const children = Array.from(node.children, child => {
        expectTag(child, 'page')
        return grid(child, 'page')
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
          return grid(child, 'child')
        }),
      }
    default:
      return unexpected(node)
  }
}

export function parseBoard(definition: BoardViewDefinition): BoardView {
  const document = new DOMParser().parseFromString(definition.arch, 'application/xml')
  if (document.getElementsByTagNameNS(
    'http://www.mozilla.org/newlayout/xml/parsererror.xml', 'parsererror',
  ).length) {
    throw new ViewParseError('Invalid view XML')
  }
  const root = document.documentElement
  if (root.tagName !== 'board' || root.namespaceURI) {
    throw new ViewParseError(`Expected <board> for board, got <${root.tagName}>`)
  }
  const attributes = xmlAttributes(root)
  return {
    type: 'board',
    id: definition.view_id ?? null,
    attributes,
    columns: Number(root.getAttribute('col') || 4),
    children: Array.from(root.children, child => parseNode(child)),
  }
}

export function boardActionNodes(view: BoardView): readonly BoardActionNode[] {
  const actions: BoardActionNode[] = []
  const walk = (nodes: readonly BoardAnyNode[]): void => {
    for (const node of nodes) {
      if (node.type === 'action') actions.push(node)
      else if ('children' in node) walk(node.children)
    }
  }
  walk(view.children)
  return actions
}
