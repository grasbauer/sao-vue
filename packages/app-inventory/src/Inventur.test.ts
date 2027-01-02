// @vitest-environment jsdom

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { DateOnly } from '@sao-vue/sdk'
import Inventur from './Inventur.vue'
import type { Inventory, InventoryRow } from './inventory'
import type { DataRecord } from '@sao-vue/sdk'

function inventoryRow(id: number, overrides: Partial<InventoryRow> = {}): InventoryRow {
  return {
    id,
    article: 'ART-1',
    description: 'Synthetic alpha',
    lot: '',
    expected: 10,
    actual: null,
    unit: 'Unit',
    difference: null,
    status: 'offen',
    countedBy: '',
    record: {} as DataRecord,
    ...overrides,
  }
}

function inventory(rows: InventoryRow[]): Inventory {
  return {
    id: 1,
    location: 'Synthetic Storage',
    date: new DateOnly({ year: 2026, month: 11, day: 27 }),
    rows,
    total: rows.length,
    counted: rows.filter(row => row.actual !== null).length,
    differences: rows.filter(row => row.difference !== null && row.difference !== 0).length,
  }
}

function mountInventur(rows = [inventoryRow(10)]) {
  return mount(Inventur, { props: { inventory: inventory(rows) } })
}

describe('scan-first inventory counting', () => {
  it('keeps ambiguous article scans filtered instead of picking a lot silently', async () => {
    const wrapper = mountInventur([
      inventoryRow(9, { article: 'ART-10', description: 'Partial article match' }),
      inventoryRow(10, { lot: 'LOT-A' }),
      inventoryRow(11, { lot: 'LOT-B' }),
    ])
    const scan = wrapper.find('input[type="search"]')

    await scan.setValue('ART-1')
    expect(wrapper.text()).not.toContain('Partial article match')
    await scan.trigger('keydown.enter')

    expect((scan.element as HTMLInputElement).value).toBe('ART-1')
    const tableToggle = wrapper.findAll('button').find(button => button.text() === 'Tabelle')
    await tableToggle!.trigger('click')
    expect(wrapper.find('table').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Partial article match')
    const countingToggle = wrapper.findAll('button').find(button => button.text() === 'Zählen')
    await countingToggle!.trigger('click')

    expect(wrapper.text()).toContain('Mehrere Positionen gefunden. Bitte Lot wählen.')
    const lotChoice = wrapper.findAll('button').find(button => button.text().includes('LOT-B'))
    expect(lotChoice).toBeDefined()
    await lotChoice!.trigger('click')

    expect((scan.element as HTMLInputElement).value).toBe('')
    expect(wrapper.text()).toContain('Lot LOT-B')
    wrapper.unmount()
  })

  it('shows feedback when a scan matches nothing', async () => {
    const wrapper = mountInventur()
    const scan = wrapper.find('input[type="search"]')

    await scan.setValue('NICHTS-DA')
    await scan.trigger('keydown.enter')

    expect(wrapper.text()).toContain('Keine Position für „NICHTS-DA“ gefunden.')
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)

    await scan.setValue('ART-1')
    expect(wrapper.text()).not.toContain('Keine Position für')
    wrapper.unmount()
  })

  it('does not clear table searches on enter', async () => {
    const wrapper = mountInventur([
      inventoryRow(9, { article: 'ART-10', description: 'Partial article match' }),
      inventoryRow(10),
    ])
    const toggle = wrapper.findAll('button').find(button => button.text() === 'Tabelle')
    await toggle!.trigger('click')
    const scan = wrapper.find('input[type="search"]')

    await scan.setValue('ART-1')
    await scan.trigger('keydown.enter')

    expect((scan.element as HTMLInputElement).value).toBe('ART-1')
    expect(wrapper.find('table').exists()).toBe(true)
    expect(wrapper.text()).toContain('Partial article match')
    expect(wrapper.text()).toContain('Synthetic alpha')
    wrapper.unmount()
  })

  it('keeps the status filter applied when switching views', async () => {
    const wrapper = mountInventur()
    const countedFilter = wrapper.findAll('button').find(button => button.text() === 'Gezählt')
    await countedFilter!.trigger('click')
    expect(wrapper.text()).toContain('Keine Positionen gefunden.')
    expect(wrapper.text()).not.toContain('Synthetic alpha')

    const tableToggle = wrapper.findAll('button').find(button => button.text() === 'Tabelle')
    await tableToggle!.trigger('click')
    expect(wrapper.text()).toContain('Keine Positionen gefunden.')

    const countingToggle = wrapper.findAll('button').find(button => button.text() === 'Zählen')
    await countingToggle!.trigger('click')
    expect(wrapper.text()).toContain('Keine Positionen gefunden.')
    expect(wrapper.text()).not.toContain('Synthetic alpha')
    wrapper.unmount()
  })


  it('navigates rows with arrow keys and skips text inputs', async () => {
    const wrapper = mountInventur([
      inventoryRow(10, { article: 'A1', description: 'Erste Position' }),
      inventoryRow(11, { article: 'A2', description: 'Zweite Position' }),
    ])

    expect(wrapper.text()).toContain('Erste Position')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Zweite Position')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Erste Position')

    const search = wrapper.find('input[type="search"]')
    await search.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.text()).toContain('Erste Position')
    wrapper.unmount()
  })

  it('marks the rejected counting input as invalid', () => {
    const wrapper = mount(Inventur, {
      props: {
        inventory: inventory([inventoryRow(10)]),
        saveError: 'Tryton rejected the quantity',
        invalidRowId: 10,
      },
    })

    expect(wrapper.find('[role="alert"]').text()).toBe('Tryton rejected the quantity')
    expect(wrapper.find('input[aria-label="Ist-Menge für ART-1"]').attributes('aria-invalid')).toBe('true')
    wrapper.unmount()
  })

  it('saves a typed counting quantity once from the save action', async () => {
    const wrapper = mountInventur()
    const input = wrapper.find('input[aria-label="Ist-Menge für ART-1"]')
    await input.setValue('7')
    await input.trigger('change')
    const save = wrapper.findAll('button').find(button => button.text() === 'Speichern')
    await save!.trigger('click')

    expect(wrapper.emitted('save')).toEqual([[10, '7']])
    wrapper.unmount()
  })
})
