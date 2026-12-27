// @vitest-environment jsdom

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { DateOnly, english } from '@sao-vue/sdk'
import type { RpcRequest, RpcValue, SaoHostContext } from '@sao-vue/sdk'
import App from './App.vue'

function transport(calls?: RpcRequest[], failWrite = false) {
  return {
    async call(request: RpcRequest): Promise<RpcValue> {
      calls?.push(request)
      switch (request.method) {
        case 'model.stock.inventory.search_read':
          return [{
            id: 1,
            date: new DateOnly({ year: 2026, month: 11, day: 27 }),
            location: 3,
            'location.': { rec_name: 'Synthetic Storage' },
            lines: [10, 11],
            state: 'draft',
          }] as unknown as RpcValue
        case 'model.stock.inventory.line.fields_get':
          return { unit: {} } as unknown as RpcValue
        case 'model.stock.inventory.line.search_read':
          return [{
            id: 10,
            inventory: 1,
            product: 7,
            'product.': { code: 'SYN-001', rec_name: 'Synthetic alpha' },
            quantity: 18,
            expected_quantity: 20,
            unit: 3,
            'unit.': { rec_name: 'Unit' },
          }, {
            id: 11,
            inventory: 1,
            product: 8,
            'product.': { code: 'SYN-002', rec_name: 'Synthetic beta' },
            quantity: null,
            expected_quantity: 10,
            unit: 3,
            'unit.': { rec_name: 'Unit' },
          }] as unknown as RpcValue
        case 'model.stock.inventory.line.write':
          if (failWrite) throw new Error('Invalid quantity')
          return null
        case 'model.stock.inventory.line.read':
          return [{ id: 10, _timestamp: '2026-12-27T13:00:00' }] as unknown as RpcValue
        default:
          throw new Error(`Unexpected RPC ${request.method}`)
      }
    },
  }
}

function hostContext(jump = vi.fn(), calls?: RpcRequest[], failWrite = false): SaoHostContext {
  return {
    transport: transport(calls, failWrite),
    database: 'synthetic',
    userId: 1,
    login: 'admin',
    context: {},
    locale: english,
    jump,
  }
}

async function openInventory(wrapper: ReturnType<typeof mount>) {
  await vi.waitFor(() => expect(wrapper.text()).toContain('1 offene Inventuren'))
  const card = wrapper.findAll('button').find(button => button.text().includes('Inventur 1'))
  expect(card).toBeDefined()
  await card!.trigger('click')
  await vi.waitFor(() => expect(wrapper.text()).toContain('Synthetic alpha'))
}

describe('inventory app host integration', () => {
  it('uses the host session and jumps back into a client function', async () => {
    const jump = vi.fn()
    const wrapper = mount(App, { props: { host: hostContext(jump), embedded: true } })

    await vi.waitFor(() => expect(wrapper.text()).toContain('1 offene Inventuren'))
    expect(wrapper.text()).not.toContain('Bitte bei synthetic anmelden.')

    const card = wrapper.findAll('button').find(button => button.text().includes('Inventur 1'))
    expect(card).toBeDefined()
    await card!.trigger('click')
    const open = wrapper.findAll('button').find(button => button.text() === 'In Tryton öffnen')
    expect(open).toBeDefined()
    await open!.trigger('click')

    expect(jump).toHaveBeenCalledWith({
      model: 'stock.inventory',
      resId: 1,
      name: 'Inventur 1',
    })
    wrapper.unmount()
  })

  it('defaults to scan-first counting and keeps the table as a toggle', async () => {
    const calls: RpcRequest[] = []
    const wrapper = mount(App, { props: { host: hostContext(vi.fn(), calls), embedded: true } })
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
    const wrapper = mount(App, { props: { host: hostContext(vi.fn(), calls, true), embedded: true } })
    await openInventory(wrapper)

    const input = wrapper.find('input[aria-label="Ist-Menge für SYN-001"]')
    await input.setValue('-5')
    const save = wrapper.findAll('button').find(button => button.text() === 'Speichern')
    await save!.trigger('click')

    await vi.waitFor(() => expect(wrapper.find('[role="alert"]').text()).toBe('Invalid quantity'))
    expect(input.attributes('aria-invalid')).toBe('true')
    wrapper.unmount()
  })

  it('writes stepper quantities through the host transport', async () => {
    const calls: RpcRequest[] = []
    const wrapper = mount(App, { props: { host: hostContext(vi.fn(), calls), embedded: true } })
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
