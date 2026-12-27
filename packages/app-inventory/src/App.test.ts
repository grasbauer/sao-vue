// @vitest-environment jsdom

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { DateOnly, english } from '@sao-vue/sdk'
import type { RpcRequest, RpcValue, SaoHostContext } from '@sao-vue/sdk'
import App from './App.vue'

function transport() {
  return {
    async call(request: RpcRequest): Promise<RpcValue> {
      switch (request.method) {
        case 'model.stock.inventory.search_read':
          return [{
            id: 1,
            date: new DateOnly({ year: 2026, month: 11, day: 27 }),
            location: 3,
            'location.': { rec_name: 'Synthetic Storage' },
            lines: [10],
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
          }] as unknown as RpcValue
        default:
          throw new Error(`Unexpected RPC ${request.method}`)
      }
    },
  }
}

describe('inventory app host integration', () => {
  it('uses the host session and jumps back into a client function', async () => {
    const jump = vi.fn()
    const host: SaoHostContext = {
      transport: transport(),
      database: 'synthetic',
      userId: 1,
      login: 'admin',
      context: {},
      locale: english,
      jump,
    }
    const wrapper = mount(App, { props: { host, embedded: true } })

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
})
