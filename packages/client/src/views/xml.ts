/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import type { XmlAttributes } from './schema'

export class ViewParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ViewParseError'
  }
}

const numericAttributes = [
  'yexpand', 'yfill', 'xexpand', 'xfill', 'colspan', 'position', 'height', 'width',
  'xalign', 'yalign',
] as const

export function xmlAttributes(node: Element): XmlAttributes {
  return Object.fromEntries(Array.from(node.attributes, ({ name, value }) => [name, value]))
}

export function coerceAttributes(raw: XmlAttributes) {
  const attributes: { name?: string; widget?: string; [key: string]: unknown } = { ...raw }
  for (const key of ['readonly', 'homogeneous']) {
    if (raw[key]) attributes[key] = Number(raw[key]) === 1
  }
  for (const key of numericAttributes) {
    if (raw[key]) attributes[key] = Number(raw[key])
  }
  return attributes
}

function isTag(node: Element, tag: string): boolean {
  return node.tagName === tag && !node.namespaceURI
}

export function parseRoot(arch: string, type: string, expected = type): Element {
  const document = new DOMParser().parseFromString(arch, 'application/xml')
  if (document.getElementsByTagNameNS(
    'http://www.mozilla.org/newlayout/xml/parsererror.xml', 'parsererror',
  ).length) {
    throw new ViewParseError('Invalid view XML')
  }
  const root = document.documentElement
  if (!isTag(root, expected)) {
    throw new ViewParseError(`Expected <${expected}> for ${type}, got <${root.tagName}>`)
  }
  return root
}

export function unexpected(node: Element): never {
  throw new ViewParseError(
    `Unexpected <${node.tagName}> inside <${node.parentElement?.tagName}>`,
  )
}

export function expectTag(node: Element, tag: string): void {
  if (!isTag(node, tag)) unexpected(node)
}

export function expectLeaf(node: Element): void {
  if (node.firstElementChild) unexpected(node.firstElementChild)
}

export function layoutColumns(node: Element): number {
  return Number(node.getAttribute('col') || 4)
}
