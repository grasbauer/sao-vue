import { Decimal, DateOnly, Model } from '@sao-vue/sdk'
import type { DataRecord, DataSession, Group } from '@sao-vue/sdk'

export interface InventoryRow {
  id: number
  article: string
  description: string
  lot: string
  expected: number | null
  actual: number | null
  unit: string
  difference: number | null
  status: 'offen' | 'gespeichert'
  countedBy: string
  record: DataRecord
}

export interface Inventory {
  id: number
  location: string
  date: DateOnly | null
  rows: InventoryRow[]
  total: number
  counted: number
  differences: number
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value instanceof Decimal) {
    const parsed = Number(value.toString())
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function fieldText(record: DataRecord, name: string): string {
  const value = record.model.fields[name] ? record.fieldGetClient(name) : ''
  return typeof value === 'string' ? value : ''
}

function inventoryRow(line: DataRecord): InventoryRow {
  const expected = num(line.fieldGet('expected_quantity'))
  const actual = num(line.fieldGet('quantity'))
  const bracketed = /^\[(.*?)\]\s*(.*)$/.exec(fieldText(line, 'product'))
  return {
    id: line.id,
    article: bracketed?.[1] || String(line.fieldGet('product') ?? line.id),
    description: bracketed ? bracketed[2] : fieldText(line, 'product'),
    lot: fieldText(line, 'lot'),
    expected,
    actual,
    unit: fieldText(line, 'unit'),
    difference: actual !== null && expected !== null ? actual - expected : null,
    status: actual === null ? 'offen' : 'gespeichert',
    countedBy: fieldText(line, 'write_uid'),
    record: line,
  }
}

function withRow(rows: InventoryRow[], record: DataRecord): InventoryRow[] {
  return rows.map(row => row.id === record.id ? inventoryRow(record) : row)
}

function summarize(rows: InventoryRow[]): Pick<Inventory, 'total' | 'counted' | 'differences'> {
  return {
    total: rows.length,
    counted: rows.filter(row => row.actual !== null).length,
    differences: rows.filter(row => row.difference !== null && row.difference !== 0).length,
  }
}

const INVENTORY_FIELDS = ['location', 'date', 'lines'] as const
const LINE_FIELDS = [
  'product', 'quantity', 'expected_quantity', 'unit', 'lot', 'write_uid',
] as const

export async function loadInventories(session: DataSession): Promise<Inventory[]> {
  const model = session.getModel?.('stock.inventory') ?? new Model('stock.inventory', session)
  await model.fieldsGet()
  const group = await model.searchGroup([['state', '=', 'draft']], { fields: INVENTORY_FIELDS })
  return Promise.all([...group].map(async record => {
    const lines = record.fieldGetClient('lines') as Group
    await lines.model.fieldsGet()
    await Promise.all([...lines].map(line => line.load(LINE_FIELDS)))
    const rows = [...lines].map(inventoryRow)
    return {
      id: record.id,
      location: fieldText(record, 'location'),
      date: record.fieldGet('date') as DateOnly | null,
      rows,
      ...summarize(rows),
    }
  }))
}

export async function saveRowQuantity(
  inventory: Inventory,
  rowId: number,
  quantity: number | null,
): Promise<Inventory> {
  const row = inventory.rows.find(item => item.id === rowId)
  if (!row) return inventory
  await row.record.fieldSetClient('quantity', quantity)
  await row.record.save(false) // writes _timestamp context; no '*' reload
  await row.record.load(LINE_FIELDS)
  const rows = withRow(inventory.rows, row.record)
  return { ...inventory, rows, ...summarize(rows) }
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
