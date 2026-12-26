/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/board.js (Sao.View.BoardXMLViewParser).
import type { ViewId, ViewNodeAttributes, XmlAttributes } from '../schema'
import {
  coerceAttributes, expectLeaf, expectTag, layoutColumns, parseRoot, unexpected, ViewParseError,
  xmlAttributes,
} from '../xml'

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

function nodeAttributes(node: Element): ViewNodeAttributes {
  return coerceAttributes(xmlAttributes(node))
}

function grid<Tag extends string>(node: Element, type: Tag, attributes = nodeAttributes(node)): BoardGrid<Tag> {
  return {
    type,
    attributes,
    columns: layoutColumns(node),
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
  const root = parseRoot(definition.arch, 'board')
  const attributes = xmlAttributes(root)
  return {
    type: 'board',
    id: definition.view_id ?? null,
    attributes,
    columns: layoutColumns(root),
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
