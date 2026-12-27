// @vitest-environment jsdom

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import AppsLauncherPanel from './AppsLauncherPanel.vue'
import { IconFactory } from './icons'
import type { SidebarAppEntry } from './apps'

function entry(id: string, open = vi.fn(async () => {})): SidebarAppEntry {
  return { id, name: `App ${id}`, description: `Description ${id}`, icon: 'tryton-launch', open }
}

function mountPanel(entries: readonly SidebarAppEntry[]) {
  const access = {
    load: vi.fn(async () => ({ read: true, write: true, create: false, delete: false })),
  }
  const icons = new IconFactory({ call: vi.fn(async () => []) })
  const wrapper = mount(AppsLauncherPanel, {
    props: {
      access,
      icons,
      entries,
      groups: [],
    },
  })
  return { wrapper }
}

describe('Apps launcher panel', () => {
  it('opens a permitted app from its tile', async () => {
    const open = vi.fn(async () => {})
    const { wrapper } = mountPanel([entry('inventory', open)])

    await vi.waitFor(() => expect(wrapper.text()).toContain('App inventory'))
    await wrapper.get('button').trigger('click')

    expect(open).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('surfaces a failing app launch instead of throwing past the tile', async () => {
    const failure = new Error('launch failed')
    const open = vi.fn(async () => { throw failure })
    const { wrapper } = mountPanel([entry('inventory', open)])

    await vi.waitFor(() => expect(wrapper.text()).toContain('App inventory'))
    await wrapper.get('button').trigger('click')
    await vi.waitFor(() => expect(wrapper.emitted('error')).toEqual([[failure]]))
    wrapper.unmount()
  })
})
