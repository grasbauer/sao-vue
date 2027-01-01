// @vitest-environment jsdom

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { DateOnly } from '@sao-vue/sdk'
import type { DataSession, RpcRequest, RpcValue } from '@sao-vue/sdk'
import App from './App.vue'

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
  write_uid: { name: 'write_uid', type: 'many2one', relation: 'res.user' },
}

function session(calls?: RpcRequest[], failWrite = false): DataSession {
  return {
    context: {},
    async call(request: RpcRequest): Promise<RpcValue> {
      calls?.push(request)
      switch (request.method) {
        case 'model.stock.inventory.fields_get':
          return inventoryFields as unknown as RpcValue
        case 'model.stock.inventory.search':
          return [1] as unknown as RpcValue
        case 'model.stock.inventory.read':
          return [{
            id: 1,
            date: new DateOnly({ year: 2026, month: 11, day: 27 }),
            location: 3,
            'location.': { rec_name: 'Synthetic Storage' },
            lines: [10, 11],
            state: 'draft',
            rec_name: 'Inventur 1',
            _timestamp: 'inv-ts',
          }] as unknown as RpcValue
        case 'model.stock.inventory.line.fields_get':
          return lineFields as unknown as RpcValue
        case 'model.stock.inventory.line.read':
          return [{
            id: 10,
            inventory: 1,
            product: 7,
            'product.': { rec_name: '[SYN-001] Synthetic alpha' },
            quantity: 18,
            expected_quantity: 20,
            unit: 3,
            'unit.': { rec_name: 'Unit' },
            _timestamp: 'line-ts-10',
          }, {
            id: 11,
            inventory: 1,
            product: 8,
            'product.': { rec_name: '[SYN-002] Synthetic beta' },
            quantity: null,
            expected_quantity: 10,
            unit: 3,
            'unit.': { rec_name: 'Unit' },
            _timestamp: 'line-ts-11',
          }] as unknown as RpcValue
        case 'model.stock.inventory.line.write':
          if (failWrite) throw new Error('Invalid quantity')
          return null
        default:
          throw new Error(`Unexpected RPC ${request.method}`)
      }
    },
  }
}

async function openInventory(wrapper: ReturnType<typeof mount>) {
  await vi.waitFor(() => expect(wrapper.text()).toContain('1 offene Inventuren'))
  const card = wrapper.findAll('button').find(button => button.text().includes('Inventur 1'))
  expect(card).toBeDefined()
  await card!.trigger('click')
  await vi.waitFor(() => expect(wrapper.text()).toContain('Synthetic alpha'))
}

describe('inventory app session integration', () => {
  it('lists draft inventories without a login prompt', async () => {
    const wrapper = mount(App, { props: { session: session() } })

    await vi.waitFor(() => expect(wrapper.text()).toContain('1 offene Inventuren'))
    expect(wrapper.text()).not.toContain('Bitte bei')
    expect(wrapper.text()).toContain('Synthetic Storage')
    wrapper.unmount()
  })

  it('defaults to scan-first counting and keeps the table as a toggle', async () => {
    const calls: RpcRequest[] = []
    const wrapper = mount(App, { props: { session: session(calls) } })
    await openInventory(wrapper)

    expect(wrapper.find('table').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Menge erhöhen"]').exists()).toBe(true)

    const scan = wrapper.find('input[type="search"]')
    await scan.setValue('SYN-002')
    await scan.trigger('keydown.enter')
    expect(wrapper.text()).toContain('Synthetic beta')

    await wrapper.find('button[aria-label="Menge erhöhen"]').trigger('click')
    const quantity = wrapper.find('input[aria-label="Ist-Menge für SYN-002"]')
    expect((quantity.element as HTMLInputElement).value).toBe('1')

    const tableToggle = wrapper.findAll('button').find(button => button.text() === 'Tabelle')
    expect(tableToggle).toBeDefined()
    await tableToggle!.trigger('click')
    expect(wrapper.find('table').exists()).toBe(true)
    expect(wrapper.text()).toContain('ARTIKEL')
    wrapper.unmount()
  })


  it('marks a server-rejected quantity invalid', async () => {
    const calls: RpcRequest[] = []
    const wrapper = mount(App, { props: { session: session(calls, true) } })
    await openInventory(wrapper)

    const input = wrapper.find('input[aria-label="Ist-Menge für SYN-001"]')
    await input.setValue('-5')
    const save = wrapper.findAll('button').find(button => button.text() === 'Speichern')
    await save!.trigger('click')

    await vi.waitFor(() => expect(wrapper.find('[role="alert"]').text()).toBe('Invalid quantity'))
    expect(input.attributes('aria-invalid')).toBe('true')
    wrapper.unmount()
  })

  it('writes stepper quantities through the record save path', async () => {
    const calls: RpcRequest[] = []
    const wrapper = mount(App, { props: { session: session(calls) } })
    await openInventory(wrapper)

    await wrapper.find('button[aria-label="Menge erhöhen"]').trigger('click')
    const save = wrapper.findAll('button').find(button => button.text() === 'Speichern')
    expect(save).toBeDefined()
    await save!.trigger('click')

    await vi.waitFor(() => {
      expect(calls.some(call =>
        call.method === 'model.stock.inventory.line.write'
        && JSON.stringify(call.params).includes('19'))).toBe(true)
    })
    wrapper.unmount()
  })
})
