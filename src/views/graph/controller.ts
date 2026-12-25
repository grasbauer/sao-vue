/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/graph.js.
import { bar, line, pie } from 'billboard.js'
import type { ChartOptions, Data as BillboardData, DataItem, PrimitiveArray } from 'billboard.js'
import { Decimal } from '../../core/values/decimal'
import { Duration, formatDuration } from '../../core/values/duration'
import { DateOnly, DateTime } from '../../core/values/temporal'
import { dateFormat, formatDate, formatDateTime, localeDateFormat } from '../../core/values/temporal-format'
import type { DataRecord, Group, Model } from '../../data'
import { Decoder } from '../../domain/pyson'
import type { RpcObject } from '../../protocol/codec'
import type { ScreenView } from '../../screens/view'
import type { GraphField, GraphView } from '../schema'
import { COLOR_SCHEMES, generateColorscheme, hex2rgb } from './colors'

export type GraphCell = string | number | boolean | null

export interface GraphData {
  readonly columns: GraphCell[][]
  readonly names: Record<string, string>
}

export interface GraphTableRow {
  readonly key: GraphCell
  readonly label: string
  readonly values: readonly string[]
}

export interface GraphTable {
  readonly xLabel: string
  readonly series: readonly string[]
  readonly rows: readonly GraphTableRow[]
}

export interface GraphClickData {
  readonly x?: unknown
  readonly name?: string
  readonly index?: number
  readonly id?: string | number
}

export interface GraphActionData {
  readonly model: string
  readonly id: number
  readonly ids: readonly number[]
}

export type GraphOpenKeyword = (
  keyword: 'graph_open',
  data: GraphActionData,
  context: RpcObject,
  warning?: boolean,
) => void | Promise<void>

export interface GraphScreen {
  readonly model: Model
  readonly group: Group
  readonly context: RpcObject
  openGraphKeyword?(
    keyword: 'graph_open',
    data: GraphActionData,
    context: RpcObject,
    warning?: boolean,
  ): void | Promise<void>
}

export interface GraphAdapter {
  render(config: ChartOptions): void
}

export interface GraphControllerOptions {
  readonly openKeyword?: GraphOpenKeyword
  readonly userId?: number | null
}

function graphCell(value: unknown): GraphCell {
  if (value instanceof DateOnly || value instanceof DateTime) return value.toString()
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return value == null ? null : String(value)
}

function numericValue(value: unknown): number {
  if (value instanceof Duration) return value.asSeconds()
  if (value instanceof Decimal) return Number(value.toString())
  if (typeof value === 'number') return value
  if (typeof value === 'boolean') return Number(value)
  if (typeof value === 'string' && value) return Number(value) || 0
  return 0
}

function dateFromUnknown(value: unknown): DateOnly | null {
  if (value instanceof DateOnly) return value
  if (value instanceof DateTime) return value.toDate()
  if (value instanceof Date) {
    return new DateOnly({
      year: value.getFullYear(),
      month: value.getMonth(),
      day: value.getDate(),
    })
  }
  if (typeof value === 'string' || typeof value === 'number') {
    if (typeof value === 'string') {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
      if (match) {
        return new DateOnly({ year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) })
      }
    }
    const timestamp = new Date(value).getTime()
    if (Number.isNaN(timestamp)) return null
    return dateFromUnknown(new Date(timestamp))
  }
  return null
}

function datetimeFromUnknown(value: unknown): DateTime | null {
  if (value instanceof DateTime) return value
  if (value instanceof DateOnly) return DateTime.fromEpochMilliseconds(value.valueOf())
  if (value instanceof Date) return DateTime.fromEpochMilliseconds(value.getTime())
  if (typeof value === 'string' || typeof value === 'number') {
    const timestamp = new Date(value).getTime()
    return Number.isNaN(timestamp) ? null : DateTime.fromEpochMilliseconds(timestamp)
  }
  return null
}

function fieldKey(field: GraphField): string {
  return String(field.attributes.key || field.name)
}

export class GraphController implements ScreenView {
  readonly ids: Record<string, number[]> = Object.create(null) as Record<string, number[]>
  data: GraphData | null = null
  #adapter: GraphAdapter | undefined

  constructor(
    readonly view: GraphView,
    readonly screen: GraphScreen,
    readonly options: GraphControllerOptions = {},
  ) {
    if (!view.x) throw new TypeError('Graph views require an x field')
  }

  get xfield(): GraphField {
    const field = this.view.x
    if (!field) throw new TypeError('Graph views require an x field')
    return field
  }

  get fields(): readonly string[] {
    return [this.xfield.name, ...this.view.y.map(field => field.name)]
  }

  get #xType(): string {
    return String(this.screen.model.fields[this.xfield.name]?.description.type ?? '')
  }

  get #language(): string {
    const language = this.screen.context.language
    return typeof language === 'string' && language ? language : 'en'
  }

  get #dateFormat(): string {
    const pattern = this.screen.context.date_format
    return dateFormat(
      typeof pattern === 'string' ? pattern : undefined,
      localeDateFormat(this.screen.model.session.locale),
    )
  }

  attachAdapter(adapter: GraphAdapter): () => void {
    this.#adapter = adapter
    if (this.data) adapter.render(this.bbConfig(this.data))
    return () => {
      if (this.#adapter === adapter) this.#adapter = undefined
    }
  }

  async updateData(group: Group = this.screen.group): Promise<GraphData> {
    this.idsClear()
    const columns: GraphCell[][] = [['labels']]
    const names: Record<string, string> = {}
    const key2columns: Record<string, number> = {}
    const fields2load = [...new Set([this.xfield.name, ...this.view.y.map(field => field.name)])]

    for (const [index, yfield] of this.view.y.entries()) {
      const key = fieldKey(yfield)
      columns.push([key])
      names[key] = String(yfield.attributes.string ?? '')
      key2columns[key] = index + 1
    }

    const records = [...group]
    await Promise.all(records.map(record =>
      Promise.all(fields2load.map(field => record.load(field))),
    ))

    for (const record of records) {
      const x = graphCell(record.fieldGetClient(this.xfield.name))
      if (this.view.chart !== 'pie') {
        if (this.#xType === 'date' && !dateFromUnknown(x)) continue
        if (this.#xType === 'datetime' && !datetimeFromUnknown(x)) continue
      }
      const labels = columns[0]
      let position = labels.indexOf(x)
      if (position < 0) position = labels.push(x) - 1
      this.addId(x, record.id, position)

      for (const yfield of this.view.y) {
        const key = fieldKey(yfield)
        const column = columns[key2columns[key]]
        if (column[position] === undefined) column[position] = null
        const domain = yfield.attributes.domain
        if (typeof domain === 'string' && domain && !this.evaluateDomain(record, domain)) continue
        if (!column[position]) column[position] = 0
        if (yfield.name === '#') {
          column[position] = numericValue(column[position]) + 1
        } else {
          column[position] = numericValue(column[position]) + numericValue(record.fieldGet(yfield.name))
        }
      }
    }
    const data = { columns, names }
    this.data = data
    return data
  }

  evaluateDomain(record: DataRecord, domain: string): boolean {
    const context: Record<string, unknown> = { ...this.screen.model.session.context }
    context.context = context
    const session = this.screen.model.session as { userId?: number | null; user_id?: number | null }
    context._user = this.options.userId ?? session.userId ?? session.user_id ?? null
    for (const field of Object.keys(this.screen.model.fields)) {
      context[field] = record.fieldGet(field)
    }
    return Boolean(new Decoder(context).decode(domain))
  }

  protected addId(key: GraphCell, id: number, position: number): void {
    const idKey = this.view.chart === 'pie' ? position - 1 : key
    const keyString = String(idKey)
    this.ids[keyString] ??= []
    this.ids[keyString].push(id)
  }

  async display(): Promise<void> {
    // Billboard data is replaced as a whole, as upstream regenerates the chart on display.
    const data = await this.updateData()
    this.data = data
    this.#adapter?.render(this.bbConfig(data))
  }

  protected idsClear(): void {
    for (const key of Object.keys(this.ids)) delete this.ids[key]
  }

  bbConfig(data: GraphData): ChartOptions {
    let columns = data.columns
    let names: Record<string, string | number> = data.names
    const dataConfig: BillboardData = {
      columns: columns as PrimitiveArray[],
      names: names as Record<string, string>,
      type: this.view.chart === 'line' ? line() : this.view.chart === 'pie' ? pie() : bar(),
      onclick: (click: DataItem) => {
        void this.action(click)
      },
    }
    const config: ChartOptions = { data: dataConfig }

    if ((this.#xType === 'date' || this.#xType === 'datetime') && this.view.chart !== 'pie') {
      const datetime = this.#xType === 'datetime'
      const pattern = datetime ? `${this.#dateFormat} %X` : this.#dateFormat
      dataConfig.x = 'labels'
      dataConfig.xFormat = datetime ? '%Y-%m-%d %H:%M:%S' : '%Y-%m-%d'
      config.axis = {
        x: {
          type: 'timeseries',
          tick: {
            format: (value: unknown) => {
              if (datetime) {
                const parsed = datetimeFromUnknown(value)
                return parsed ? formatDateTime(pattern, parsed, this.#language) : ''
              }
              const parsed = dateFromUnknown(value)
              return parsed ? formatDate(pattern, parsed, this.#language) : ''
            },
          },
        },
      }
    } else if (this.view.chart !== 'pie') {
      config.axis = {
        x: {
          type: 'category',
          categories: data.columns[0].slice(1).map(label => String(label ?? '')),
        },
      }
    }

    if (this.view.chart === 'hbar' && config.axis) config.axis.rotated = true
    if (this.view.chart === 'line') config.line = { connectNull: true }
    if (this.view.chart === 'pie') {
      const labels = data.columns[0].slice(1)
      const series = data.columns.at(-1)?.slice(1) ?? []
      columns = labels.map((_label, index) => [index, series[index] ?? null])
      names = Object.fromEntries(labels.map((label, index) => [index, this.pieLabel(label)]))
      dataConfig.columns = columns as PrimitiveArray[]
      dataConfig.names = names as Record<string, string>
      dataConfig.order = null
      delete dataConfig.x
      delete config.axis
    }

    const keys = this.dataKeys(data)
    const colorAttribute = this.view.attributes.color
    const color = typeof colorAttribute === 'string' && colorAttribute ? colorAttribute : '#635bff'
    const rgb = hex2rgb(COLOR_SCHEMES[color] || color)
    const maxcolor = Math.max(...rgb)
    const colors = generateColorscheme(color, keys, maxcolor / (keys.length || 1))
    for (const yfield of this.view.y) {
      const fieldColor = yfield.attributes.color
      if (typeof fieldColor === 'string' && fieldColor) colors[fieldKey(yfield)] = fieldColor
    }
    dataConfig.color = (defaultColor: string, column: unknown) => {
      const key = typeof column === 'object' && column !== null && 'id' in column
        ? String((column as { id?: unknown }).id)
        : String(column)
      return colors[key] || defaultColor
    }
    return config
  }

  protected dataKeys(data: GraphData): readonly (string | number)[] {
    if (this.view.chart !== 'pie') return this.view.y.map(fieldKey)
    return Array.from({ length: Math.max(0, data.columns[0].length - 1) }, (_value, index) => index)
  }

  protected pieLabel(label: GraphCell): string {
    if (this.#xType === 'date') {
      const date = dateFromUnknown(label)
      if (date) return formatDate(this.#dateFormat, date, this.#language)
    } else if (this.#xType === 'datetime') {
      const datetime = datetimeFromUnknown(label)
      if (datetime) return formatDateTime(`${this.#dateFormat} %X`, datetime, this.#language)
    }
    return String(label ?? '')
  }

  actionKey(data: GraphClickData): GraphCell {
    if (this.view.chart === 'pie') {
      if (data.id != null) return graphCell(data.id)
      if (typeof data.index === 'number') return data.index
      const labels = this.data?.columns[0].slice(1) ?? []
      const matches = labels.flatMap((label, index) => this.pieLabel(label) === data.name ? [index] : [])
      return matches.length === 1 ? matches[0] : data.name ?? ''
    }
    let x = data.x
    if (typeof x === 'number' && this.#xType !== 'date' && this.#xType !== 'datetime') {
      x = this.data?.columns[0][x + 1] ?? x
    }
    if (x != null && this.#xType === 'datetime') {
      x = datetimeFromUnknown(x)?.toString() ?? x
    } else if (x != null && this.#xType === 'date') {
      x = dateFromUnknown(x)?.toString() ?? x
    }
    return graphCell(x)
  }

  table(data: GraphData): GraphTable {
    const description = this.screen.model.fields[this.xfield.name]?.description
    const series = data.columns.slice(1)
    const entries = data.columns[0].slice(1).map((label, index) => ({ label, index }))
    if (this.#xType === 'date' || this.#xType === 'datetime') {
      // The chart orders a time axis chronologically, whatever the record order.
      entries.sort((first, second) => String(first.label).localeCompare(String(second.label)))
    }
    const rows = entries.map(({ label, index }) => ({
      key: this.view.chart === 'pie' ? index : label,
      label: this.pieLabel(label),
      values: series.map((column, position) => this.tableValue(this.view.y[position], column[index + 1])),
    }))
    return {
      xLabel: String(this.xfield.attributes.string || description?.string || this.xfield.name),
      series: this.view.y.map(field => data.names[fieldKey(field)] || fieldKey(field)),
      rows,
    }
  }

  protected tableValue(yfield: GraphField, cell: GraphCell | undefined): string {
    if (cell == null) return ''
    const field = this.screen.model.fields[yfield.name]
    if (field?.description.type === 'timedelta') {
      const converter = (field as { converter?: (group: Group) => Parameters<typeof formatDuration>[1] }).converter
      return formatDuration(
        new Duration({ seconds: Number(cell) }),
        converter?.call(field, this.screen.group),
      )
    }
    return new Intl.NumberFormat(this.#language.replaceAll('_', '-'), { maximumFractionDigits: 6 })
      .format(Number(cell))
  }

  async action(data: GraphClickData): Promise<void> {
    await this.open(this.actionKey(data))
  }

  async open(key: GraphCell): Promise<void> {
    const ids = this.ids[String(key)] ?? []
    if (!ids.length) return
    const context = { ...this.screen.group.localContext }
    delete context.active_ids
    delete context.active_id
    const actionData = {
      model: this.screen.model.name,
      id: ids[0],
      ids,
    }
    const openKeyword = this.options.openKeyword ?? this.screen.openGraphKeyword?.bind(this.screen)
    await openKeyword?.('graph_open', actionData, context, false)
  }
}
