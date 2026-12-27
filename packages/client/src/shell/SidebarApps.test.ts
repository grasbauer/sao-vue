// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import SidebarApps from './SidebarApps.vue'
import { SidebarAppRegistry } from './apps'
import type { SidebarAppEntry } from './apps'

function app(id: string, permissions?: SidebarAppEntry['permissions']): SidebarAppEntry {
  return { id, name: `App ${id}`, permissions, open: vi.fn() }
}

function mountSlot(registry: SidebarAppRegistry, collapsed = false) {
  const access = {
    load: vi.fn(async () => ({ read: true, write: false, create: false, delete: false })),
  }
  const wrapper = mount(SidebarApps, {
    props: {
      access,
      collapsed,
      groups: [10],
      registry,
    },
  })
  return { access, wrapper }
}

describe('SidebarApps slot', () => {
  it('renders nothing while no apps are registered', async () => {
    const registry = new SidebarAppRegistry()
    const { wrapper } = mountSlot(registry)

    await vi.waitFor(() => expect(wrapper.find('button').exists()).toBe(false))
    wrapper.unmount()
  })

  it('renders one launcher for newly registered permitted apps and activates it', async () => {
    const registry = new SidebarAppRegistry()
    const inventory = app('inventory', { groups: [10] })
    const { wrapper } = mountSlot(registry)

    registry.register(inventory)
    await vi.waitFor(() => expect(wrapper.get('button').text()).toContain('Apps'))
    await wrapper.get('button').trigger('click')

    expect(inventory.open).not.toHaveBeenCalled()
    expect(wrapper.emitted('activate')).toEqual([[]])
    wrapper.unmount()
  })

  it('omits the launcher when every app permission misses the session', async () => {
    const registry = new SidebarAppRegistry()
    registry.register(app('other-group', { groups: [11] }))
    registry.register(app('write-denied', { models: [{ model: 'stock.inventory', write: true }] }))
    const { access, wrapper } = mountSlot(registry)

    await vi.waitFor(() => expect(access.load).toHaveBeenCalledWith('stock.inventory'))
    expect(wrapper.find('button').exists()).toBe(false)
    wrapper.unmount()
  })

  it('uses an icon-only labelled launcher in the collapsed rail', async () => {
    const registry = new SidebarAppRegistry()
    registry.register(app('inventory'))
    const { wrapper } = mountSlot(registry, true)

    await vi.waitFor(() => expect(wrapper.get('button').attributes('aria-label')).toBe('Apps'))
    expect(wrapper.get('button').attributes('title')).toBe('Apps')
    expect(wrapper.get('ul').attributes('data-layout')).toBe('rail')
    expect(wrapper.get('button').text()).not.toContain('Apps')
    wrapper.unmount()
  })
})
