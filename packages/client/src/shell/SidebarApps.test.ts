// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { IconFactory } from './icons'
import SidebarApps from './SidebarApps.vue'
import { SidebarAppRegistry } from './apps'
import type { SidebarAppEntry } from './apps'

const icons = {
  getIconUrl: vi.fn(async () => null),
  clear: vi.fn(),
} as unknown as IconFactory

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
      icons,
      registry,
    },
  })
  return { access, wrapper }
}

describe('SidebarApps slot', () => {
  it('renders nothing while no apps are registered', async () => {
    const registry = new SidebarAppRegistry()
    const { wrapper } = mountSlot(registry)

    await vi.waitFor(() => expect(wrapper.html()).toBe('<!--v-if-->'))
    expect(wrapper.find('section').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders newly registered permitted apps and activates their open handler', async () => {
    const registry = new SidebarAppRegistry()
    const inventory = app('inventory', { groups: [10] })
    const { wrapper } = mountSlot(registry)

    registry.register(inventory)
    await vi.waitFor(() => expect(wrapper.get('section').text()).toContain('App inventory'))
    await wrapper.get('button').trigger('click')

    expect(inventory.open).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('activate')).toEqual([[inventory]])
    wrapper.unmount()
  })

  it('omits apps whose group or model permissions do not match the session', async () => {
    const registry = new SidebarAppRegistry()
    registry.register(app('other-group', { groups: [11] }))
    registry.register(app('write-denied', { models: [{ model: 'stock.inventory', write: true }] }))
    registry.register(app('read-allowed', { models: [{ model: 'stock.inventory', read: true }] }))
    const { access, wrapper } = mountSlot(registry)

    await vi.waitFor(() => expect(wrapper.get('section').text()).toContain('App read-allowed'))
    expect(wrapper.get('section').text()).not.toContain('App other-group')
    expect(wrapper.get('section').text()).not.toContain('App write-denied')
    expect(access.load).toHaveBeenCalledWith('stock.inventory')
    wrapper.unmount()
  })

  it('uses icon-only labelled buttons in the collapsed rail', async () => {
    const registry = new SidebarAppRegistry()
    registry.register(app('inventory'))
    const { wrapper } = mountSlot(registry, true)

    await vi.waitFor(() => expect(wrapper.get('button').attributes('aria-label')).toBe('App inventory'))
    expect(wrapper.get('button').attributes('title')).toBe('App inventory')
    expect(wrapper.get('ul').attributes('data-layout')).toBe('rail')
    expect(wrapper.text()).not.toContain('App inventory')
    wrapper.unmount()
  })
})
