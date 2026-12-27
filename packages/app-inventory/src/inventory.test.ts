import { describe, expect, it } from 'vitest'
import { DateOnly } from '@sao-vue/sdk'
import type { RpcRequest, RpcTransport, RpcValue } from '@sao-vue/sdk'
import {
  loadInventories,
  parseQuantity,
  withRowQuantity,
  writeRowQuantity,
} from './inventory'

function transportFor(handler: (request: RpcRequest) => RpcValue): { transport: RpcTransport, calls: RpcRequest[] } {
  const calls: RpcRequest[] = []
  return {
    calls,
    transport: {
      async call(request) {
        calls.push(request)
        return handler(request)
      },
    },
  }
}

describe('inventory Tryton RPC mapping', () => {
  it('loads draft inventories and stock.inventory.line rows through the SDK transport', async () => {
    const { transport, calls } = transportFor(request => {
      switch (request.method) {
        case 'model.stock.inventory.search_read':
          return [{
            id: 1,
            date: new DateOnly({ year: 2026, month: 0, day: 2 }),
            location: 5,
            'location.': { rec_name: 'Synthetic Warehouse' },
            lines: [10, 11],
            state: 'draft',
          }] as unknown as RpcValue
        case 'model.stock.inventory.line.fields_get':
          return { unit: {}, lot: {} } as unknown as RpcValue
        case 'model.stock.inventory.line.search_read':
          return [
            {
              id: 10,
              inventory: 1,
              product: 7,
              'product.': { code: 'SYN-001', rec_name: 'Synthetic alpha' },
              quantity: null,
              expected_quantity: 4,
              unit: 3,
              'unit.': { rec_name: 'kg' },
              lot: null,
              write_uid: 2,
              'write_uid.': { rec_name: 'Inventory Tester' },
            },
            {
              id: 11,
              inventory: 1,
              product: 8,
              'product.': { code: 'SYN-002', rec_name: 'Synthetic beta' },
              quantity: 5,
              expected_quantity: 4,
              unit: 3,
              'unit.': { rec_name: 'kg' },
              lot: 6,
              'lot.': { rec_name: 'LOT-A' },
              write_uid: 2,
              'write_uid.': { rec_name: 'Inventory Tester' },
            },
          ] as unknown as RpcValue
        default:
          throw new Error(`Unexpected RPC ${request.method}`)
      }
    })

    const inventories = await loadInventories(transport)

    expect(calls.map(({ method }) => method)).toEqual([
      'model.stock.inventory.search_read',
      'model.stock.inventory.line.fields_get',
      'model.stock.inventory.line.search_read',
    ])
    expect(inventories).toHaveLength(1)
    expect(inventories[0]).toMatchObject({
      id: 1,
      location: 'Synthetic Warehouse',
      total: 2,
      counted: 1,
      differences: 1,
    })
    expect(inventories[0]?.rows[1]).toMatchObject({
      productId: 8,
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

  it('writes edited quantities to stock.inventory.line', async () => {
    const { transport, calls } = transportFor(() => null)
    await writeRowQuantity(transport, 10, 2.5, 'v1')
    expect(calls.map(({ method }) => method)).toEqual([
      'model.stock.inventory.line.write',
      'model.stock.inventory.line.read',
    ])
    expect(calls[0]).toMatchObject({
      method: 'model.stock.inventory.line.write',
      params: [[10], { quantity: 2.5 }],
      context: { _timestamp: { 'stock.inventory.line,10': 'v1' } },
    })
  })

  it('updates counts locally after a quantity write', async () => {
    const { transport } = transportFor(request => {
      if (request.method === 'model.stock.inventory.search_read') {
        return [{ id: 1, date: null, location: 5, 'location.': { rec_name: 'Warehouse' }, lines: [10], state: 'draft' }] as unknown as RpcValue
      }
      if (request.method === 'model.stock.inventory.line.fields_get') return {} as unknown as RpcValue
      return [{
        id: 10,
        inventory: 1,
        product: 7,
        'product.': { code: 'SYN-001', rec_name: 'Synthetic alpha' },
        quantity: null,
        expected_quantity: 4,
      }] as unknown as RpcValue
    })
    const [inventory] = await loadInventories(transport)
    const updated = withRowQuantity(inventory!, 10, 3)
    expect(updated.counted).toBe(1)
    expect(updated.differences).toBe(1)
    expect(updated.rows[0]).toMatchObject({ actual: 3, difference: -1, status: 'gespeichert' })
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
