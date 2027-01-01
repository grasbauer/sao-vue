import { describe, expect, it } from 'vitest'
import { DateOnly } from '@sao-vue/sdk'
import type { DataRecord, DataSession, RpcRequest, RpcValue } from '@sao-vue/sdk'
import {
  loadInventories,
  parseQuantity,
  saveRowQuantity,
} from './inventory'

const inventoryFields = {
  date: { name: 'date', type: 'date' },
  location: { name: 'location', type: 'many2one', relation: 'stock.location' },
  lines: { name: 'lines', type: 'one2many', relation: 'stock.inventory.line', relation_field: 'inventory', loading: 'lazy' },
  state: { name: 'state', type: 'selection' },
}

const lineFields = {
  inventory: { name: 'inventory', type: 'many2one', relation: 'stock.inventory' },
  product: { name: 'product', type: 'many2one', relation: 'product.product' },
  quantity: { name: 'quantity', type: 'float' },
  expected_quantity: { name: 'expected_quantity', type: 'float' },
  unit: { name: 'unit', type: 'many2one', relation: 'product.uom' },
  lot: { name: 'lot', type: 'many2one', relation: 'stock.lot' },
  write_uid: { name: 'write_uid', type: 'many2one', relation: 'res.user' },
}

const inventoryRead = [{
  id: 1,
  date: new DateOnly({ year: 2026, month: 0, day: 2 }),
  location: 5,
  'location.': { rec_name: 'Synthetic Warehouse' },
  lines: [10, 11],
  state: 'draft',
  rec_name: 'Inventur 1',
  _timestamp: 'inv-ts',
}]

const lineRead = [
  {
    id: 10,
    inventory: 1,
    product: 7,
    'product.': { rec_name: '[SYN-001] Synthetic alpha' },
    quantity: null,
    expected_quantity: 4,
    unit: 3,
    'unit.': { rec_name: 'kg' },
    lot: null,
    write_uid: 2,
    'write_uid.': { rec_name: 'Inventory Tester' },
    _timestamp: 'line-ts-10',
  },
  {
    id: 11,
    inventory: 1,
    product: 8,
    'product.': { rec_name: '[SYN-002] Synthetic beta' },
    quantity: 5,
    expected_quantity: 4,
    unit: 3,
    'unit.': { rec_name: 'kg' },
    lot: 6,
    'lot.': { rec_name: 'LOT-A' },
    write_uid: 2,
    'write_uid.': { rec_name: 'Inventory Tester' },
    _timestamp: 'line-ts-11',
  },
]

function sessionFor(handler: (request: RpcRequest) => RpcValue): { session: DataSession, calls: RpcRequest[] } {
  const calls: RpcRequest[] = []
  return {
    calls,
    session: {
      context: {},
      async call(request) {
        calls.push(request)
        return handler(request)
      },
    },
  }
}

function inventorySession(overrides: Partial<Record<string, RpcValue>> = {}) {
  return sessionFor(request => {
    if (request.method in overrides) return overrides[request.method] as RpcValue
    switch (request.method) {
      case 'model.stock.inventory.fields_get': return inventoryFields as unknown as RpcValue
      case 'model.stock.inventory.search': return [1] as unknown as RpcValue
      case 'model.stock.inventory.read': return inventoryRead as unknown as RpcValue
      case 'model.stock.inventory.line.fields_get': return lineFields as unknown as RpcValue
      case 'model.stock.inventory.line.read': return lineRead as unknown as RpcValue
      case 'model.stock.inventory.line.write': {
        const [ids, values] = request.params as [number[], { quantity: number | null }]
        for (const record of lineRead) {
          if (ids.includes(record.id as number)) record.quantity = values.quantity
        }
        return null
      }
      default: throw new Error(`Unexpected RPC ${request.method}`)
    }
  })
}

describe('inventory record-layer mapping', () => {
  it('loads draft inventories and their lines through the record layer', async () => {
    const { session, calls } = inventorySession()

    const inventories = await loadInventories(session)

    const methods = calls.map(({ method }) => method)
    expect(methods.slice(0, 3)).toEqual([
      'model.stock.inventory.fields_get',
      'model.stock.inventory.search',
      'model.stock.inventory.read',
    ])
    expect(methods).toContain('model.stock.inventory.line.fields_get')
    expect(methods).toContain('model.stock.inventory.line.read')
    expect(inventories).toHaveLength(1)
    expect(inventories[0]).toMatchObject({
      id: 1,
      location: 'Synthetic Warehouse',
      total: 2,
      counted: 1,
      differences: 1,
    })
    expect(inventories[0]?.rows[1]).toMatchObject({
      article: 'SYN-002',
      description: 'Synthetic beta',
      lot: 'LOT-A',
      expected: 4,
      actual: 5,
      difference: 1,
      unit: 'kg',
      status: 'gespeichert',
      countedBy: 'Inventory Tester',
    })
  })

  it('writes edited quantities via the record save path', async () => {
    const { session, calls } = inventorySession()
    const [inventory] = await loadInventories(session)
    calls.length = 0

    const updated = await saveRowQuantity(inventory!, 10, 2.5)

    const write = calls.find(call => call.method === 'model.stock.inventory.line.write')
    expect(write).toBeDefined()
    expect(write).toMatchObject({ params: [[10], { quantity: 2.5 }] })
    expect(JSON.stringify(write!.context?._timestamp)).toContain('line-ts-10')
    expect(updated.rows[0]).toMatchObject({
      actual: 2.5, // reloaded after write
      status: 'gespeichert',
    })
  })

  it('parses German quantity input without hard-coded sample data', () => {
    expect(parseQuantity('')).toBeNull()
    expect(parseQuantity('2,5')).toBe(2.5)
    expect(parseQuantity('1.000')).toBe(1000)
    expect(parseQuantity('1.234,5')).toBe(1234.5)
    expect(parseQuantity('+1.234,5')).toBe(1234.5)
    expect(parseQuantity('2.5')).toBe(2.5)
    expect(() => parseQuantity('12.5,0')).toThrow('Ungültige Menge')
    expect(() => parseQuantity('1.23,5')).toThrow('Ungültige Menge')
  })
})

// Inventur.test.ts builds rows without records; InventoryRow.record is only
// needed on the write path.
export function stubRecord(): DataRecord {
  return {} as DataRecord
}
