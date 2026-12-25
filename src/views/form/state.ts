/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js and sao/src/common.js.
import type { DataRecordLike } from '../../data/types'
import { Decoder as PysonDecoder } from '../../domain/pyson'
import type { Domain } from '../../domain'
import type { Locale } from '../../i18n/locale'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import type { ScreenButton } from '../../screens/view'
import { iconUrl } from '../../shell/assets'
import type { IconName } from '../../shell/assets'
import type { FormField, FormNode, FormView, ListFormView, ViewNodeAttributes } from '../schema'
import type { TreeColumnPorts } from '../tree/columns'
import { accesskey, isNodeExcluded, toXmlBool } from './layout'

export type FormDescriptor = FormView | ListFormView

export interface EvaluatedStates {
  readonly invisible?: boolean
  readonly readonly?: boolean
  readonly required?: boolean
  readonly icon?: string
}

export interface LabelState {
  readonly invisible: boolean
  readonly text: string
  readonly readonly: boolean
  readonly editable: boolean
  readonly required: boolean
}

export interface FieldWidgetState {
  readonly invisible: boolean
  readonly readonly: boolean
  readonly required: boolean
  readonly invalid: boolean
  readonly modified: boolean
}

export interface ButtonState {
  readonly invisible: boolean
  readonly disabled: boolean
  readonly icon: string | undefined
}

export interface ImageState {
  readonly invisible: boolean
  readonly src: string | undefined
  readonly backgroundColor: string | undefined
  readonly size: number
  readonly borderClass: string | undefined
}

export interface LinkActionValue {
  readonly name: string
  readonly res_model: string
  readonly pyson_domain: string
  readonly pyson_search_value?: string | null
  readonly domains?: readonly (readonly [string, string, boolean])[]
}

export interface LinkDisplayState {
  readonly invisible: boolean
  readonly label: string
  readonly accesskey: string | undefined
  readonly badges: readonly { readonly label?: string; readonly count: number | string }[]
}

export interface FormActionData {
  readonly model: string
  readonly id: number
  readonly ids: readonly number[]
}

export interface FormActionPorts {
  readonly locale?: Locale
  readonly openRecord?: TreeColumnPorts['openRecord']
  executeButton?(button: ScreenButton): void | Promise<void>
  executeAction?(actionId: number, data: FormActionData, context: RpcObject): void | Promise<void>
  loadAction?(actionId: number, context: RpcObject): Promise<LinkActionValue>
  searchCount?(model: string, domain: Domain, context: RpcObject): Promise<number>
  getButtonClicks?(record: DataRecordLike, name: string): Promise<RpcValue | undefined>
  getIconUrl?(icon: string): string | undefined | Promise<string | undefined>
  gettext?(message: string): string
  warning?(message: string, title: string): void | Promise<void>
  error?(error: unknown): void | Promise<void>
  onScanCode?(code: string, depends: readonly string[]): void | Promise<void>
}

export interface MnemonicBinding {
  readonly labelId: string
  readonly controlId: string
  readonly accesskey: string | undefined
}

export interface FormMnemonics {
  readonly byLabelNode: ReadonlyMap<FormNode, MnemonicBinding>
  readonly byFieldNode: ReadonlyMap<FormField, MnemonicBinding>
}

const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

export function evaluateStates(
  record: DataRecordLike | null,
  states: unknown,
): EvaluatedStates {
  if (!record || !states) return {}
  const evaluated = record.exprEval(states)
  if (!evaluated || typeof evaluated !== 'object') return {}
  return evaluated as EvaluatedStates
}

export function evaluateStateWidgetInvisible(
  attributes: ViewNodeAttributes,
  record: DataRecordLike | null,
): boolean {
  const states = evaluateStates(record, attributes.states)
  if (states.invisible !== undefined) return Boolean(states.invisible)
  return Boolean(toXmlBool(attributes.invisible))
}

export function evaluateLabelState(
  attributes: ViewNodeAttributes,
  record: DataRecordLike | null,
): LabelState {
  const invisible = evaluateStateWidgetInvisible(attributes, record)
  const name = typeof attributes.name === 'string' ? attributes.name : undefined
  const field = name && record && Object.hasOwn(record.model.fields, name)
    ? record.model.fields[name]
    : undefined

  let text = typeof attributes.string === 'string' ? attributes.string : ''
  if (attributes.string !== undefined && !attributes.string) {
    text = field && record ? String(field.getClient(record) ?? '') : ''
  }

  const states = evaluateStates(record, attributes.states)
  const stateReadonly = states.readonly === undefined ? !field : Boolean(states.readonly)
  const readonly = Boolean(field?.description.readonly) || stateReadonly
  const required = Boolean(field?.description.required) || Boolean(states.required)

  return {
    invisible,
    text,
    readonly,
    editable: !readonly,
    required: !readonly && required,
  }
}

export function evaluateFieldWidgetState(
  fieldNode: FormField,
  record: DataRecordLike | null,
  screenReadonly: boolean,
): FieldWidgetState {
  const attrs = fieldNode.attributes
  const xmlReadonly = toXmlBool(attrs.readonly)
  const xmlInvisible = toXmlBool(attrs.invisible)
  const xmlRequired = toXmlBool(attrs.required)

  const field = record && Object.hasOwn(record.model.fields, fieldNode.name)
    ? record.model.fields[fieldNode.name]
    : undefined

  if (!field || !record) {
    return {
      readonly: screenReadonly ? true : (xmlReadonly ?? true),
      invisible: xmlInvisible ?? false,
      required: xmlRequired ?? false,
      invalid: false,
      modified: false,
    }
  }

  const stateAttrs = field.getStateAttrs(record)
  const readonly = Boolean(screenReadonly || stateAttrs.readonly || xmlReadonly)
  const required = stateAttrs.required !== undefined ? Boolean(stateAttrs.required) : Boolean(xmlRequired)
  const invisible = stateAttrs.invisible !== undefined ? Boolean(stateAttrs.invisible) : Boolean(xmlInvisible)
  const invalid = !readonly && Boolean(stateAttrs.invalid)
  const modified = record.id >= 0 && Object.hasOwn(record.modifiedFields, fieldNode.name)

  return {
    invisible,
    readonly,
    required,
    invalid,
    modified,
  }
}

export function evaluateButtonState(
  attributes: ViewNodeAttributes,
  record: DataRecordLike | null,
): ButtonState {
  const states: EvaluatedStates = record
    ? evaluateStates(record, attributes.states)
    : { invisible: true }
  const invisible = Boolean(states.invisible)
  let disabled = Boolean(states.readonly)
  const icon = typeof states.icon === 'string' && states.icon
    ? states.icon
    : typeof attributes.icon === 'string' && attributes.icon
      ? attributes.icon
      : undefined

  if ((attributes.type === undefined || attributes.type === 'class') && record) {
    let parent = record.group.parent
    while (parent) {
      if (parent.modified) {
        disabled = true
        break
      }
      parent = parent.group.parent
    }
  }

  return { invisible, disabled, icon }
}

export function resolveIconUrl(icon: string | undefined): string | undefined {
  if (!icon) return undefined
  return iconUrl(icon as IconName)
}

function safeImageUrl(raw: string, urlSize?: string, size = 48): string | undefined {
  try {
    const base = typeof window !== 'undefined' ? window.location.href : 'http://localhost/'
    const url = new URL(raw, base)
    if (!['http:', 'https:'].includes(url.protocol)) {
      if (url.protocol === 'data:' && raw.startsWith('data:image/')) return raw
      return undefined
    }
    if (urlSize) {
      url.searchParams.set(urlSize, String(size))
    }
    return url.href
  } catch {
    return undefined
  }
}

export function evaluateImageState(
  attributes: ViewNodeAttributes,
  record: DataRecordLike | null,
  customIconUrl?: (icon: string) => string | undefined,
): ImageState {
  const invisible = evaluateStateWidgetInvisible(attributes, record)
  const size = typeof attributes.size === 'number' && Number.isFinite(attributes.size)
    ? attributes.size
    : Number.parseInt(String(attributes.size ?? ''), 10) || 48
  const borderClass = attributes.border === 'rounded'
    ? 'img-rounded'
    : attributes.border === 'circle'
      ? 'img-circle'
      : undefined

  if (!record) {
    return { invisible, src: undefined, backgroundColor: undefined, size, borderClass }
  }

  let rawName: unknown = attributes.name
  if (typeof rawName === 'string' && Object.hasOwn(record.model.fields, rawName)) {
    rawName = record.model.fields[rawName].get(record)
  }
  const value = typeof rawName === 'string' ? rawName : ''

  if (attributes.type === 'url') {
    const urlSize = typeof attributes.url_size === 'string' ? attributes.url_size : undefined
    return {
      invisible,
      src: value ? safeImageUrl(value, urlSize, size) : undefined,
      backgroundColor: undefined,
      size,
      borderClass,
    }
  }

  if (attributes.type === 'color') {
    return {
      invisible,
      src: TRANSPARENT_PIXEL,
      backgroundColor: value || undefined,
      size,
      borderClass,
    }
  }

  const src = value ? (customIconUrl?.(value) ?? resolveIconUrl(value)) : undefined
  return { invisible, src, backgroundColor: undefined, size, borderClass }
}

export function decodeLinkDomains(
  action: LinkActionValue,
  record: DataRecordLike,
): {
  readonly domain: Domain
  readonly tabDomains: readonly (readonly [string, Domain])[]
} {
  const context = record.getContext()
  const decoder = new PysonDecoder({
    active_model: record.model.name,
    active_id: record.id,
    active_ids: [record.id],
    context,
  })
  let domain = (action.pyson_domain ? decoder.decode(action.pyson_domain) : []) as Domain
  if (action.pyson_search_value) {
    domain = [domain, decoder.decode(action.pyson_search_value)] as unknown as Domain
  }
  const tabDomains = (action.domains ?? [])
    .filter(entry => Boolean(entry[2]))
    .map(([name, encoded]) => [name, decoder.decode(encoded) as Domain] as const)
  return { domain, tabDomains }
}

export function formatLinkCount(value: number): number | string {
  return value > 99 ? '99+' : value
}

export function computeFormVisibility(
  view: FormDescriptor,
  record: DataRecordLike | null,
  screenReadonly: boolean,
  linkVisibilityOverrides: ReadonlyMap<FormNode, boolean> = new Map(),
): Map<FormNode, boolean> {
  const visible = new Map<FormNode, boolean>()

  const visit = (node: FormNode): boolean => {
    if (isNodeExcluded(node, screenReadonly)) {
      visible.set(node, false)
      return false
    }
    switch (node.type) {
      case 'newline':
        visible.set(node, false)
        return false
      case 'field': {
        const isVis = !evaluateFieldWidgetState(node, record, screenReadonly).invisible
        visible.set(node, isVis)
        return isVis
      }
      case 'label':
      case 'separator': {
        const isVis = !evaluateLabelState(node.attributes, record).invisible
        visible.set(node, isVis)
        return isVis
      }
      case 'button': {
        const isVis = !evaluateButtonState(node.attributes, record).invisible
        visible.set(node, isVis)
        return isVis
      }
      case 'image': {
        const isVis = !evaluateStateWidgetInvisible(node.attributes, record)
        visible.set(node, isVis)
        return isVis
      }
      case 'link': {
        const baseInvisible = evaluateStateWidgetInvisible(node.attributes, record)
        if (baseInvisible || !record || record.id < 0) {
          visible.set(node, false)
          return false
        }
        const override = linkVisibilityOverrides.get(node)
        const isVis = override === undefined ? true : override
        visible.set(node, isVis)
        return isVis
      }
      case 'group': {
        const childVisible = node.children.map(visit).some(Boolean)
        const ownInvisible = evaluateStateWidgetInvisible(node.attributes, record)
        const isExpandable = node.attributes.expandable !== undefined
        const collapseEmpty = !isExpandable && !node.attributes.string && !childVisible
        const isVis = !ownInvisible && !collapseEmpty
        visible.set(node, isVis)
        return isVis
      }
      case 'notebook': {
        const ownInvisible = evaluateStateWidgetInvisible(node.attributes, record)
        let anyPageVisible = false
        for (const page of node.children) {
          for (const child of page.children) visit(child)
          const pageVis = !evaluateStateWidgetInvisible(page.attributes, record)
          if (pageVis) anyPageVisible = true
        }
        const isVis = !ownInvisible && node.children.length > 0 && anyPageVisible
        visible.set(node, isVis)
        return isVis
      }
      case 'hpaned':
      case 'vpaned': {
        for (const child of node.children) {
          for (const inner of child.children) visit(inner)
        }
        const isVis = !evaluateStateWidgetInvisible(node.attributes, record)
        visible.set(node, isVis)
        return isVis
      }
    }
  }

  for (const child of view.children) visit(child)
  return visible
}

export function collectFormButtons(
  view: FormDescriptor,
  screenReadonly: boolean,
): ScreenButton[] {
  if (screenReadonly) return []
  const buttons: ScreenButton[] = []
  const walk = (nodes: readonly FormNode[]) => {
    for (const node of nodes) {
      if (node.type === 'button') {
        const name = typeof node.attributes.name === 'string' ? node.attributes.name : ''
        if (name) {
          buttons.push({
            name,
            type: typeof node.attributes.type === 'string' ? node.attributes.type : undefined,
            states: node.attributes.states,
            change: node.attributes.change,
            confirm: typeof node.attributes.confirm === 'string' ? node.attributes.confirm : undefined,
          })
        }
      } else if (node.type === 'group') {
        walk(node.children)
      } else if (node.type === 'notebook' || node.type === 'hpaned' || node.type === 'vpaned') {
        for (const child of node.children) walk(child.children)
      }
    }
  }
  walk(view.children)
  return buttons
}

export function collectFormMnemonics(
  view: FormDescriptor,
  idPrefix: string,
): FormMnemonics {
  const pending = new Map<string, FormNode>()
  const byLabelNode = new Map<FormNode, MnemonicBinding>()
  const byFieldNode = new Map<FormField, MnemonicBinding>()
  let seq = 0

  const walk = (nodes: readonly FormNode[]) => {
    for (const node of nodes) {
      if ((node.type === 'label' || node.type === 'separator') && !node.excluded) {
        const name = typeof node.attributes.name === 'string' ? node.attributes.name : undefined
        if (name) pending.set(name, node)
      } else if (node.type === 'field' && !node.excluded) {
        const labelNode = pending.get(node.name)
        if (labelNode) {
          seq += 1
          const text = typeof labelNode.attributes.string === 'string' ? labelNode.attributes.string : ''
          const binding: MnemonicBinding = {
            labelId: `${idPrefix}-label-${seq}`,
            controlId: `${idPrefix}-field-${seq}`,
            accesskey: accesskey(text),
          }
          byLabelNode.set(labelNode, binding)
          byFieldNode.set(node, binding)
          pending.delete(node.name)
        }
      } else if (node.type === 'group' && !node.excluded) {
        walk(node.children)
      } else if (node.type === 'notebook' || node.type === 'hpaned' || node.type === 'vpaned') {
        for (const child of node.children) walk(child.children)
      }
    }
  }
  walk(view.children)

  return { byLabelNode, byFieldNode }
}
