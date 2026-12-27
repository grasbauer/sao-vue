import { Decimal, DateOnly } from '@sao-vue/sdk'
import type { RpcTransport, RpcValue } from '@sao-vue/sdk'

export interface InventoryRow {
  id: number
  productId: number | null
  article: string
  description: string
  lot: string
  expected: number | null
  actual: number | null
  unit: string
  difference: number | null
  status: 'offen' | 'gespeichert'
  countedBy: string
  timestamp: string | null
}

export interface Inventory {
  id: number
  location: string
  date: DateOnly | null
  state: string
  rows: InventoryRow[]
  total: number
  counted: number
  differences: number
}

const inventoryFields = [
  'date',
  'location',
  'location.rec_name',
  'lines',
  'state',
] as const

const lineFields = [
  'inventory',
  'product',
  'product.code',
  'product.rec_name',
  'quantity',
  'expected_quantity',
  'write_uid',
  'write_uid.rec_name',
  '_timestamp',
] as const

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function rows(value: RpcValue): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.map(objectValue).filter((row): row is Record<string, unknown> => row !== undefined)
    : []
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function related(row: Record<string, unknown>, field: string): Record<string, unknown> {
  return objectValue(row[`${field}.`]) ?? {}
}

function relatedText(row: Record<string, unknown>, field: string, key = 'rec_name'): string {
  const nested = related(row, field)[key]
  return text(nested) || text(row[`${field}.${key}`])
}

function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value instanceof Decimal) {
    const parsed = Number(value.toString())
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function productParts(row: Record<string, unknown>): { article: string, description: string } {
  const nested = related(row, 'product')
  const article = text(nested.code) || text(row['product.code'])
  const recName = relatedText(row, 'product')
  if (article && recName.startsWith(`[${article}]`)) {
    return { article, description: recName.slice(article.length + 2).trim() }
  }
  return { article, description: recName }
}

function inventoryRow(row: Record<string, unknown>): InventoryRow | null {
  if (!Number.isSafeInteger(row.id)) return null
  const expected = numberValue(row.expected_quantity)
  const actual = numberValue(row.quantity)
  const difference = actual !== null && expected !== null ? actual - expected : null
  const product = productParts(row)
  return {
    id: row.id as number,
    productId: typeof row.product === 'number' ? row.product : null,
    article: product.article || String(row.product ?? row.id),
    description: product.description,
    lot: relatedText(row, 'lot'),
    expected,
    actual,
    unit: relatedText(row, 'unit'),
    difference,
    status: actual === null ? 'offen' : 'gespeichert',
    countedBy: relatedText(row, 'write_uid'),
    timestamp: typeof row._timestamp === 'string' ? row._timestamp : null,
  }
}

function summarize(rows: InventoryRow[]): Pick<Inventory, 'total' | 'counted' | 'differences'> {
  return {
    total: rows.length,
    counted: rows.filter(row => row.actual !== null).length,
    differences: rows.filter(row => row.difference !== null && row.difference !== 0).length,
  }
}

export function withRowQuantity(
  inventory: Inventory,
  rowId: number,
  quantity: number | null,
  timestamp?: string | null,
): Inventory {
  const rows = inventory.rows.map(row => {
    if (row.id !== rowId) return row
    const difference = quantity !== null && row.expected !== null ? quantity - row.expected : null
    return {
      ...row,
      actual: quantity,
      difference,
      status: quantity === null ? 'offen' as const : 'gespeichert' as const,
      timestamp: timestamp === undefined ? row.timestamp : timestamp,
    }
  })
  return { ...inventory, rows, ...summarize(rows) }
}

async function optionalLineFields(transport: RpcTransport): Promise<string[]> {
  const result = await transport.call({
    method: 'model.stock.inventory.line.fields_get',
    params: [['unit', 'lot']],
  })
  const fields = objectValue(result) ?? {}
  return [
    ...Object.hasOwn(fields, 'unit') ? ['unit', 'unit.rec_name'] : [],
    ...Object.hasOwn(fields, 'lot') ? ['lot', 'lot.rec_name'] : [],
  ]
}

async function searchRead(transport: RpcTransport, model: string, params: readonly RpcValue[]) {
  const result = await transport.call({ method: `model.${model}.search_read`, params })
  return rows(result)
}

export async function loadInventories(transport: RpcTransport): Promise<Inventory[]> {
  const inventories = await searchRead(transport, 'stock.inventory', [
    [['state', '=', 'draft']],
    0,
    null,
    null,
    [...inventoryFields],
  ])
  const inventoryIds = inventories.map(row => row.id).filter((id): id is number => Number.isSafeInteger(id))
  if (inventoryIds.length === 0) return []

  const optional = await optionalLineFields(transport)
  const lineRows = await searchRead(transport, 'stock.inventory.line', [
    [['inventory', 'in', inventoryIds]],
    0,
    null,
    null,
    [...lineFields, ...optional],
  ])
  const linesByInventory = new Map<number, InventoryRow[]>()
  for (const row of lineRows) {
    const parsed = inventoryRow(row)
    const inventoryId = typeof row.inventory === 'number' ? row.inventory : null
    if (!parsed || inventoryId === null) continue
    linesByInventory.set(inventoryId, [...linesByInventory.get(inventoryId) ?? [], parsed])
  }

  return inventories.flatMap(row => {
    if (!Number.isSafeInteger(row.id)) return []
    const inventoryRows = linesByInventory.get(row.id as number) ?? []
    return [{
      id: row.id as number,
      location: relatedText(row, 'location'),
      date: row.date instanceof DateOnly ? row.date : null,
      state: text(row.state),
      rows: inventoryRows,
      ...summarize(inventoryRows),
    }]
  })
}

export async function writeRowQuantity(
  transport: RpcTransport,
  rowId: number,
  quantity: number | null,
  timestamp: string | null,
): Promise<string | null> {
  await transport.call({
    method: 'model.stock.inventory.line.write',
    params: [[rowId], { quantity }],
    ...(timestamp ? { context: { _timestamp: { [`stock.inventory.line,${rowId}`]: timestamp } } } : {}),
  })
  const result = await transport.call({
    method: 'model.stock.inventory.line.read',
    params: [[rowId], ['_timestamp']],
  })
  const row = rows(result)[0]
  return typeof row?._timestamp === 'string' ? row._timestamp : null
}

export function parseQuantity(input: string): number | null {
  const value = input.trim()
  if (!value) return null
  let normalized = value
  if (value.includes(',')) {
    if (value.includes('.') && !/^[+-]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(value)) {
      throw new Error('Ungültige Menge')
    }
    normalized = value.replace(/\./g, '').replace(',', '.')
  } else if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(value)) normalized = value.replace(/\./g, '')
  const quantity = Number(normalized)
  if (!Number.isFinite(quantity)) throw new Error('Ungültige Menge')
  return quantity
}

export function formatQuantity(quantity: number | null): string {
  return quantity === null ? '' : new Intl.NumberFormat('de-DE', { maximumFractionDigits: 4 }).format(quantity)
}

export function formatDifference(quantity: number | null): string {
  return quantity === null ? '–' : formatQuantity(quantity)
}
