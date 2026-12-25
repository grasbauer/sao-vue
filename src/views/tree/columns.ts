/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/tree.js (tree columns, affixes and symbols).
import { downloadFile } from '../../core/files'
import { humanize } from '../../core/values/humanize'
import { formatDate, formatDateTime, formatTime } from '../../core/values/temporal-format'
import { DateOnly, DateTime, Time } from '../../core/values/temporal'
import type { DataRecord, Model } from '../../data'
import type { FieldAdapter } from '../../data/types'
import { iconUrl } from '../../shell/assets'
import { viewIdsFor } from '../navigation'
import type { TreeField, ViewNodeAttributes } from '../schema'

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

function attribute(attributes: ViewNodeAttributes, name: string): string | undefined {
  const value = attributes[name]
  return value === null || value === undefined ? undefined : String(value)
}

function integerAttribute(attributes: ViewNodeAttributes, name: string, fallback = 0): number {
  const value = Number(attribute(attributes, name) ?? fallback)
  return Number.isFinite(value) ? value : fallback
}

function localeOf(record: DataRecord): string {
  const language = record.getContext().language
  return typeof language === 'string' && language ? language.replaceAll('_', '-') : 'en'
}

function isLoaded(record: DataRecord, name: string): boolean {
  return record.id < 0 || Object.hasOwn(record.loaded, name)
}

async function loadField(record: DataRecord, name: string): Promise<void> {
  if (!isLoaded(record, name)) await record.load(name)
}

function stateInvisible(field: FieldAdapter | undefined, record: DataRecord): boolean {
  if (!field) return false
  field.setState(record, ['invisible'])
  return Boolean(field.getStateAttrs(record).invisible)
}

export interface AffixState {
  readonly kind: 'text' | 'icon' | 'link'
  readonly text: string
  readonly invisible: boolean
  readonly href?: string
  readonly icon?: string
  readonly color?: string
  readonly border?: string
}

export class TreeAffix {
  readonly protocol: string | null
  readonly icon: string | undefined

  constructor(
    readonly attributes: ViewNodeAttributes,
    protocol?: string | null,
  ) {
    this.protocol = protocol ?? null
    this.icon = attribute(attributes, 'icon')
    if (this.protocol && !this.icon) this.icon = 'tryton-public'
  }

  get name(): string {
    return attribute(this.attributes, 'name') ?? ''
  }

  async render(record: DataRecord): Promise<AffixState> {
    const name = this.name
    const field = record.model.fields[name]
    if (field && !isLoaded(record, name)) await loadField(record, name)
    if (this.icon && Object.hasOwn(record.model.fields, this.icon)) await loadField(record, this.icon)

    const invisible = field ? stateInvisible(field, record) : false
    let value: unknown
    let href: string | undefined
    if (this.protocol && field) {
      value = field.get(record)
      if (value !== null && value !== undefined && value !== '') {
        const target = String(value)
        switch (this.protocol) {
          case 'email': href = `mailto:${target}`; break
          case 'callto': href = `callto:${target}`; break
          case 'sip': href = `sip:${target}`; break
          default: href = target
        }
      }
    }

    if (this.icon) {
      let icon: unknown = this.icon
      const iconType = attribute(this.attributes, 'icon_type')
      if (Object.hasOwn(record.model.fields, this.icon)) {
        icon = record.model.fields[this.icon].getClient(record)
      }
      if (iconType === 'color') {
        return {
          kind: this.protocol ? 'link' : 'icon', text: '', invisible,
          ...(href ? { href } : {}),
          icon: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
          color: text(icon), border: attribute(this.attributes, 'border'),
        }
      }
      let source = text(icon)
      if (iconType === 'url') {
        const size = attribute(this.attributes, 'url_size')
        if (source && size && typeof window !== 'undefined') {
          const url = new URL(source, window.location.href)
          url.searchParams.set(size, '20')
          source = url.href
        }
      } else if (/^tryton-[a-z-]+$/.test(source)) {
        source = iconUrl(source as `tryton-${string}`) ?? ''
      }
      return {
        kind: this.protocol ? 'link' : 'icon', text: '', invisible,
        ...(href ? { href } : {}), icon: source, border: attribute(this.attributes, 'border'),
      }
    }

    const literal = attribute(this.attributes, 'string')
    const valueText = literal ?? (field ? text(field.getClient(record)) : '')
    return {
      kind: this.protocol ? 'link' : 'text', text: valueText, invisible,
      ...(href ? { href } : {}),
    }
  }
}

export class TreeSymbol {
  constructor(
    readonly attributes: ViewNodeAttributes,
    readonly position: number,
  ) {}

  async render(record: DataRecord): Promise<AffixState> {
    const name = attribute(this.attributes, 'name') ?? ''
    const field = record.model.fields[name]
    if (!field) return { kind: 'text', text: '', invisible: true }
    if (!isLoaded(record, name)) await loadField(record, name)
    field.setState(record, ['invisible'])
    if (field.getStateAttrs(record).invisible) return { kind: 'text', text: '', invisible: true }
    const symbol = attribute(this.attributes, 'symbol') ?? ''
    const withSymbol = field as FieldAdapter & {
      getSymbol?: (record: DataRecord, symbol: string) => Promise<readonly [string, number]>
    }
    const [value, position] = withSymbol.getSymbol
      ? await withSymbol.getSymbol(record, symbol)
      : ['', 1] as const
    const visible = Math.round(position) === this.position
    return { kind: 'text', text: visible ? value : '', invisible: !visible }
  }
}

export type TreeCellKind = 'text' | 'boolean' | 'link' | 'image' | 'progress'

export interface TreeCellState {
  readonly kind: TreeCellKind
  readonly text: string
  readonly title: string
  readonly invisible: boolean
  readonly readonly: boolean
  readonly checked?: boolean
  readonly href?: string
  readonly progress?: number
  readonly image?: string | null
}

export interface TreeColumnPorts {
  openRecord?(params: {
    readonly model: string | undefined
    readonly resId: unknown
    readonly name: string | undefined
    readonly context: unknown
    readonly mode?: readonly string[]
    readonly viewIds?: readonly string[]
  }): void
  saveFile?(data: unknown, filename: unknown): void
  invalidateCache?(method: string): void
}

export class TreeColumn {
  readonly type = 'field'
  readonly className: string = 'column-char'
  readonly prefixes: Array<TreeAffix | TreeSymbol> = []
  readonly suffixes: Array<TreeAffix | TreeSymbol> = []
  sortable = false
  optional = false
  visible = true

  constructor(
    readonly model: Model,
    readonly attributes: ViewNodeAttributes,
    readonly ports: TreeColumnPorts = {},
  ) {}

  get field(): FieldAdapter | undefined {
    const name = this.name
    return name ? this.model.fields[name] : undefined
  }

  get name(): string {
    return attribute(this.attributes, 'name') ?? ''
  }

  get label(): string {
    return attribute(this.attributes, 'string') ?? ''
  }

  async load(record: DataRecord): Promise<void> {
    if (this.name) await loadField(record, this.name)
  }

  textualValue(record: DataRecord): string {
    return text(this.field?.getClient(record))
  }

  async render(record: DataRecord): Promise<TreeCellState> {
    await this.load(record)
    const field = this.field
    if (record.exception) {
      return { kind: 'text', text: '#ERROR', title: '#ERROR', invisible: false, readonly: true }
    }
    let invisible = false
    let readonly = true
    if (field) {
      field.setState(record)
      const attrs = field.getStateAttrs(record)
      invisible = Boolean(attrs.invisible)
      readonly = Boolean(attrs.readonly)
    }
    const value = this.textualValue(record)
    return {
      kind: 'text', text: value, title: value, invisible,
      readonly: readonly || Boolean(this.attributes.readonly),
    }
  }
}

export class CharTreeColumn extends TreeColumn {}

export class TextTreeColumn extends TreeColumn {
  override readonly className: string = 'column-text'
}

export class IntegerTreeColumn extends TreeColumn {
  override readonly className: string = 'column-integer'

  override async load(record: DataRecord): Promise<void> {
    await super.load(record)
    const field = this.field as FieldAdapter & {
      loadDigits?(record: DataRecord, factor?: number): Promise<unknown>
    } | undefined
    await field?.loadDigits?.(record, Number(attribute(this.attributes, 'factor') ?? 1))
  }

  override textualValue(record: DataRecord): string {
    const factor = Number(attribute(this.attributes, 'factor') ?? 1)
    const grouping = Boolean(integerAttribute(this.attributes, 'grouping', 1))
    const field = this.field as FieldAdapter & {
      getClient(record: DataRecord, factor?: number, grouping?: boolean): unknown
    } | undefined
    return text(field?.getClient(record, factor, grouping))
  }
}

export class FloatTreeColumn extends IntegerTreeColumn {
  override readonly className: string = 'column-float'
}

export class BooleanTreeColumn extends TreeColumn {
  override readonly className: string = 'column-boolean'

  override async render(record: DataRecord): Promise<TreeCellState> {
    const state = await super.render(record)
    return { ...state, kind: 'boolean', text: '', checked: Boolean(this.field?.get(record)) }
  }
}

export class Many2OneTreeColumn extends TreeColumn {
  override readonly className: string = 'column-many2one'

  override async render(record: DataRecord): Promise<TreeCellState> {
    const state = await super.render(record)
    return { ...state, kind: 'link', href: '#' }
  }

  open(record: DataRecord): void {
    this.ports.openRecord?.({
      model: attribute(this.attributes, 'relation'),
      resId: this.field?.get(record),
      name: attribute(this.attributes, 'string'),
      context: this.field?.getContext(record),
      mode: ['form'],
      viewIds: viewIdsFor('form', this.attributes),
    })
  }
}

export class One2OneTreeColumn extends Many2OneTreeColumn {
  override readonly className: string = 'column-one2one'
}

function selectionMap(field: FieldAdapter | undefined): Map<unknown, string> {
  const selection = field?.description.selection
  const result = new Map<unknown, string>()
  if (Array.isArray(selection)) {
    for (const item of selection) {
      if (Array.isArray(item) && item.length >= 2) result.set(item[0], String(item[1]))
    }
  }
  return result
}

export class SelectionTreeColumn extends TreeColumn {
  override readonly className: string = 'column-selection'

  override textualValue(record: DataRecord): string {
    const related = `${this.name}:string`
    if (Object.hasOwn(record.values, related)) return text(record.values[related])
    const value = this.field?.get(record)
    return selectionMap(this.field).get(value) ?? text(value)
  }
}

export class MultiSelectionTreeColumn extends TreeColumn {
  override readonly className: string = 'column-multiselection'

  override textualValue(record: DataRecord): string {
    const related = `${this.name}:string`
    if (Object.hasOwn(record.values, related)) return text(record.values[related])
    const labels = selectionMap(this.field)
    const values = this.field?.getEval(record)
    return Array.isArray(values) ? values.map(value => labels.get(value) ?? '').join(';') : ''
  }
}

export class ReferenceTreeColumn extends Many2OneTreeColumn {
  override readonly className: string = 'column-reference'

  override textualValue(record: DataRecord): string {
    const value = this.field?.getClient(record)
    if (!Array.isArray(value)) return ''
    const [model, name] = value
    if (!model) return text(name)
    const labels = selectionMap(this.field)
    return `${labels.get(model) ?? model},${text(name)}`
  }

  override open(record: DataRecord): void {
    const value = this.field?.get(record)
    if (typeof value !== 'string' || !value) return
    const [model, rawId] = value.split(',')
    const id = Number.parseInt(rawId, 10)
    this.ports.openRecord?.({
      model,
      resId: Number.isNaN(id) ? rawId : id,
      name: attribute(this.attributes, 'string'),
      context: this.field?.getContext(record),
      mode: ['form'],
      viewIds: viewIdsFor('form', this.attributes),
    })
  }
}

export class DictTreeColumn extends TreeColumn {
  override readonly className: string = 'column-dict'

  override textualValue(record: DataRecord): string {
    const value = this.field?.getClient(record)
    return `(${value && typeof value === 'object' ? Object.keys(value).length : 0})`
  }
}

export class DateTreeColumn extends TreeColumn {
  override readonly className: string = 'column-date'

  override textualValue(record: DataRecord): string {
    const value = this.field?.getClient(record)
    const field = this.field as FieldAdapter & { dateFormat?: (record: DataRecord) => string } | undefined
    if (value instanceof DateTime) {
      return formatDateTime(field?.dateFormat?.(record) ?? '%x', value, localeOf(record))
    }
    if (value instanceof DateOnly) {
      return formatDate(field?.dateFormat?.(record) ?? '%x', value, localeOf(record))
    }
    return text(value)
  }
}

export class TimeTreeColumn extends TreeColumn {
  override readonly className: string = 'column-time'

  override textualValue(record: DataRecord): string {
    const value = this.field?.getClient(record)
    const field = this.field as FieldAdapter & { timeFormat?: (record: DataRecord) => unknown } | undefined
    const format = field?.timeFormat?.(record)
    if (value instanceof DateTime) {
      return formatTime(typeof format === 'string' ? format : '%X', value.toTime(), localeOf(record))
    }
    if (value instanceof Time) {
      return formatTime(typeof format === 'string' ? format : '%X', value, localeOf(record))
    }
    return text(value)
  }
}

export class TimeDeltaTreeColumn extends TreeColumn {
  override readonly className: string = 'column-timedelta'
}

export class One2ManyTreeColumn extends TreeColumn {
  override readonly className: string = 'column-one2many'

  override textualValue(record: DataRecord): string {
    const value = this.field?.getClient(record)
    const length = value && typeof value === 'object' && 'length' in value
      ? Number(value.length) : 0
    return `( ${length} )`
  }
}

export class Many2ManyTreeColumn extends One2ManyTreeColumn {
  override readonly className: string = 'column-many2many'
}

function binaryBlobPart(data: unknown): BlobPart {
  if (
    typeof data === 'string'
    || data instanceof Blob
    || data instanceof ArrayBuffer
    || ArrayBuffer.isView(data)
  ) {
    return data as BlobPart
  }
  return data === null || data === undefined ? '' : String(data)
}

export class BinaryTreeColumn extends TreeColumn {
  override readonly className: string = 'column-binary'

  override textualValue(record: DataRecord): string {
    const field = this.field as FieldAdapter & { getSize?: (record: DataRecord) => number | null } | undefined
    const raw = field?.get(record)
    const size = field?.getSize
      ? field.getSize(record)
      : typeof raw === 'string' || raw instanceof Uint8Array ? raw.length : null
    return size === null || size === undefined ? '' : humanize(size, 'B', localeOf(record))
  }

  async saveAs(record: DataRecord): Promise<void> {
    const filenameName = attribute(this.attributes, 'filename')
    const filename = filenameName ? record.model.fields[filenameName]?.getClient(record) : undefined
    const field = this.field as FieldAdapter & { getData?: (record: DataRecord) => Promise<unknown> } | undefined
    const data = field?.getData ? await field.getData(record) : field?.get(record)
    if (this.ports.saveFile) {
      this.ports.saveFile(data, filename)
    } else {
      downloadFile(binaryBlobPart(data), String(filename ?? ''))
    }
  }
}

export class ImageTreeColumn extends TreeColumn {
  override readonly className: string = 'column-image'

  override async render(record: DataRecord): Promise<TreeCellState> {
    await this.load(record)
    const value = this.field?.getClient(record)
    let image: string | null = null
    if (value && !(typeof value === 'number' && value > 10 * 1024 * 1024)) {
      const field = this.field as FieldAdapter & { getData?: (record: DataRecord) => Promise<unknown> } | undefined
      const data = field?.getData ? await field.getData(record) : value
      if (typeof data === 'string') image = data.startsWith('data:') ? data : `data:image/*;base64,${data}`
      else if (data instanceof Uint8Array) {
        let binary = ''
        for (let offset = 0; offset < data.length; offset += 0x8000) {
          binary += String.fromCharCode(...data.subarray(offset, offset + 0x8000))
        }
        image = `data:image/*;base64,${btoa(binary)}`
      }
    }
    const base = await super.render(record)
    return { ...base, kind: 'image', text: '', image }
  }
}

export class UrlTreeColumn extends TreeColumn {
  override readonly className: string = 'column-url'

  override async render(record: DataRecord): Promise<TreeCellState> {
    const state = await super.render(record)
    const field = this.field
    if (field) {
      field.setState(record)
      const attrs = field.getStateAttrs(record)
      if (attrs.readonly) return { ...state, invisible: true }
    }
    return state
  }
}

export class ProgressTreeColumn extends TreeColumn {
  override readonly className: string = 'column-progressbar'

  override textualValue(record: DataRecord): string {
    const field = this.field as FieldAdapter & {
      getClient(record: DataRecord, factor?: number): unknown
    } | undefined
    const value = field?.getClient(record, 100)
    return value === null || value === undefined || value === '' ? '' : `${text(value)}%`
  }

  override async render(record: DataRecord): Promise<TreeCellState> {
    const state = await super.render(record)
    const progress = Number(this.field?.get(record) ?? 0) * 100
    return { ...state, kind: 'progress', progress }
  }
}

export class ButtonTreeColumn {
  readonly type = 'button'
  readonly className = 'column-button'
  sortable = false
  optional = false
  visible = true

  constructor(readonly attributes: ViewNodeAttributes) {}

  get name(): string {
    return attribute(this.attributes, 'name') ?? ''
  }

  get label(): string {
    return attribute(this.attributes, 'string') ?? ''
  }
}

export type AnyTreeColumn = TreeColumn | ButtonTreeColumn
export type TreeColumnFactory = new (
  model: Model,
  attributes: ViewNodeAttributes,
  ports?: TreeColumnPorts,
) => TreeColumn

export const treeColumnRegistry = {
  binary: BinaryTreeColumn,
  boolean: BooleanTreeColumn,
  callto: UrlTreeColumn,
  char: CharTreeColumn,
  date: DateTreeColumn,
  dict: DictTreeColumn,
  email: UrlTreeColumn,
  float: FloatTreeColumn,
  image: ImageTreeColumn,
  integer: IntegerTreeColumn,
  many2many: Many2ManyTreeColumn,
  many2one: Many2OneTreeColumn,
  numeric: FloatTreeColumn,
  one2many: One2ManyTreeColumn,
  one2one: One2OneTreeColumn,
  progressbar: ProgressTreeColumn,
  reference: ReferenceTreeColumn,
  selection: SelectionTreeColumn,
  multiselection: MultiSelectionTreeColumn,
  sip: UrlTreeColumn,
  text: TextTreeColumn,
  time: TimeTreeColumn,
  timedelta: TimeDeltaTreeColumn,
  url: UrlTreeColumn,
} satisfies Record<string, TreeColumnFactory>

export type TreeColumnWidget = keyof typeof treeColumnRegistry

function implicitAffixes(node: TreeField, column: TreeColumn): void {
  const widget = attribute(node.attributes, 'widget')
  const symbol = attribute(node.attributes, 'symbol')
  if (symbol) column.suffixes.push(new TreeSymbol(node.attributes, 1))
  if (widget && ['url', 'email', 'callto', 'sip'].includes(widget)) {
    column.prefixes.push(new TreeAffix(node.attributes, widget))
  }
  if (attribute(node.attributes, 'icon')) column.prefixes.push(new TreeAffix(node.attributes))
  for (const affix of node.affixes) {
    const target = affix.type === 'prefix' ? column.prefixes : column.suffixes
    target.push(new TreeAffix({ ...affix.attributes, name: affix.name }))
  }
  if (symbol) column.prefixes.push(new TreeSymbol(node.attributes, 0))
}

export function createTreeColumn(
  model: Model,
  node: TreeField,
  ports: TreeColumnPorts = {},
): TreeColumn {
  const widget = attribute(node.attributes, 'widget') ?? 'char'
  const Factory = Object.hasOwn(treeColumnRegistry, widget)
    ? treeColumnRegistry[widget as TreeColumnWidget]
    : CharTreeColumn
  const column = new Factory(model, node.attributes, ports)
  column.sortable = node.sortable
  column.optional = node.optional
  implicitAffixes(node, column)
  return column
}
