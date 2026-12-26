import { DateOnly } from '@sao-vue/sdk'
  
  export interface Inventory {
    id: number
    warehouse: string
    zone: string
    date: DateOnly
    total: number
    counted: number
    differences: number
  }
  
  export interface InventoryRow {
    article: string
    description: string
    lot: string
    expected: string
    actual: string
    unit: string
    difference: string
    status: 'offen' | 'gespeichert'
    countedBy: string
  }
  
  export const inventories: Inventory[] = [
    {
      id: 1001,
      warehouse: 'Synthetic Warehouse',
      zone: 'Synthetic Zone',
      date: new DateOnly({ year: 2026, month: 0, day: 2 }),
      total: 3,
      counted: 1,
      differences: 1,
    },
  ]
  
  export const inventoryRows: InventoryRow[] = [
    {
      article: 'SYN-001',
      description: 'Synthetic product alpha',
      lot: '',
      expected: '4',
      actual: '',
      unit: 'kg',
      difference: '-',
      status: 'offen',
      countedBy: '',
    },
    {
      article: 'SYN-002',
      description: 'Synthetic product beta',
      lot: 'LOT-A',
      expected: '5',
      actual: '4',
      unit: 'L',
      difference: '-1',
      status: 'gespeichert',
      countedBy: 'Inventory Tester',
    },
    {
      article: 'SYN-003',
      description: 'Synthetic product gamma',
      lot: '',
      expected: '2',
      actual: '',
      unit: 'u',
      difference: '-',
      status: 'offen',
      countedBy: '',
    },
  ]
  