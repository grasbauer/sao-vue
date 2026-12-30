// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionController } from '../auth/session'
import type { RpcValue } from '@sao-vue/sdk'
import { RpcError } from '@sao-vue/sdk'
import type { RpcRequest } from '@sao-vue/sdk'
import { BusService } from '@sao-vue/sdk'
import AuthenticatedShell from './AuthenticatedShell.vue'

const menuAction = JSON.stringify({
  type: 'ir.action.act_window',
  name: 'Menu',
  res_model: 'ir.ui.menu',
  views: [[10, 'tree']],
  pyson_context: '{}',
  pyson_domain: '[["parent","=",null]]',
  pyson_order: 'null',
  pyson_search_value: '[]',
  domains: [],
})

function shellSession(
  menuRows: RpcValue = [],
  childMenuRows: RpcValue = [],
  keywordActions: Readonly<Record<number, RpcValue>> = {},
  startupActions: readonly number[] = [],
) {
  const calls: RpcRequest[] = []
  let retrySearch = false
  const call = async (request: RpcRequest): Promise<RpcValue> => {
    calls.push(request)
    switch (request.method) {
      case 'model.ir.model.list_models':
        return ['ir.ui.menu', 'res.user', 'res.notification']
      case 'model.ir.model.list_history':
      case 'model.ir.chat.channel.get_models':
        return []
      case 'model.ir.model.get_names':
        return {}
      case 'model.res.user.get_preferences':
        return request.params?.[0] === false
          ? { status_bar: 'Demo User', actions: [...startupActions], pyson_menu: menuAction }
          : { language: 'en' }
      case 'model.ir.ui.menu.search_read':
        return menuRows
      case 'model.ir.ui.menu.favorite.get':
        return []
      case 'model.ir.ui.menu.favorite.set':
      case 'model.ir.ui.menu.favorite.unset':
        return null
      case 'model.ir.model.global_search':
        if (request.params?.[0] === 'unavailable' && !retrySearch) {
          retrySearch = true
          throw new Error('Search unavailable')
        }
        return []
      case 'model.ir.ui.menu.read': {
        const ids = new Set(request.params?.[0] as number[])
        return [
          ...(menuRows as Record<string, unknown>[]),
          ...(childMenuRows as Record<string, unknown>[]),
        ].filter(row => ids.has(row.id as number)) as RpcValue
      }
      case 'model.ir.action.keyword.get_keyword': {
        if (Object.keys(keywordActions).length) {
          const target = Array.isArray(request.params?.[1]) ? request.params[1][1] : null
          const action = typeof target === 'number' ? keywordActions[target] : undefined
          return action ? [action].flat() : []
        }
        return [{
          id: 20,
          type: 'ir.action.act_window',
          name: 'Dashboard',
          res_model: null,
          view_id: [11, 'board'],
          pyson_context: '{}',
          pyson_domain: '[]',
          pyson_order: 'null',
          pyson_search_value: '[]',
          domains: [],
        }]
      }
      case 'model.ir.ui.view.view_get':
        return { arch: '<board><action name="parties"/></board>', view_id: 11 }
      case 'model.ir.action.act_window.get':
        return {
          type: 'ir.action.act_window',
          name: 'Parties',
          res_model: 'party.party',
          views: [[17, 'tree']],
          pyson_context: '{}',
          pyson_domain: '[]',
          pyson_order: 'null',
          pyson_search_value: '[]',
          domains: [],
          limit: null,
        }
      case 'model.party.party.fields_view_get':
        if (request.params?.[0] === 29 || (request.params?.[0] === null && request.params[1] === 'form')) {
          return {
            type: 'form', view_id: 29, arch: '<form><field name="name"/></form>',
            fields: { name: { name: 'name', type: 'char', string: 'Name' } },
          }
        }
        return {
          type: 'tree', view_id: 17, arch: '<tree><field name="name"/></tree>',
          fields: { name: { name: 'name', type: 'char', string: 'Name' } },
        }
      case 'model.party.party.search':
        return [4]
      case 'model.party.party.read':
        return [{ id: 4, name: 'Example Party', rec_name: 'Example Party' }]
      case 'model.party.party.default_get':
        return {}
      case 'model.ir.model.access.get_access':
        return Object.fromEntries((request.params?.[0] as string[]).map(model => [model, {
          read: true, write: true, create: true, delete: true,
        }]))
      case 'model.res.notification.get_count':
        return 0
      case 'model.res.notification.get':
        return []
      case 'wizard.test.wizard.create':
        return [77, 'start', 'end']
      case 'wizard.test.wizard.execute':
        return {
          view: {
            fields_view: {
              type: 'form',
              view_id: 50,
              model: 'test.wizard',
              arch: '<form><label name="reason"/><field name="reason"/></form>',
              fields: {
                reason: { name: 'reason', type: 'char', string: 'Reason' },
              },
            },
            defaults: { reason: '' },
            values: {},
            buttons: [{ state: 'end', icon: 'tryton-cancel', default: false, validate: false, string: 'Cancel' }],
            state: 'start',
          },
          actions: [],
        }
      case 'wizard.test.wizard.delete':
        return null
      case 'model.test.wizard.default_get':
        return { reason: '' }
      default:
        throw new Error(`Unexpected RPC: ${request.method}`)
    }
  }
  const session = {
    context: { language: 'en' },
    database: 'fixture',
    userId: 12,
    reloadContext: vi.fn(),
    call,
  } as unknown as SessionController
  return { session, calls }
}

function mockMatchMedia(compact = false, phone = false) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: (compact && query === '(max-width: 991px)') || (phone && query === '(max-width: 767px)'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  })
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true }
  HTMLDialogElement.prototype.close = function close() {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  window.location.hash = ''
  window.localStorage.clear()
})

describe('AuthenticatedShell workspace persistence', () => {
  function mountShell(session: SessionController, bus?: BusService) {
    mockMatchMedia()
    return mount(AuthenticatedShell, {
      props: {
        session,
        bus,
        identity: {
          database: 'fixture',
          login: 'demo',
          userId: 12,
          busUrlHost: null,
          loginService: null,
        },
      },
    })
  }

  const key = 'sao_workspace_tabs_fixture_12'
  const listPath = '#fixture/model/party.party;name=%22Parties%22&views=%5B17%2C29%5D'
  const recordPath = '#fixture/model/party.party/4;name=%22Saved%20Party%22&views=%5B29%2C17%5D'

  it('opens record chat on a restored supported tab', async () => {
    localStorage.setItem(key, JSON.stringify({
      version: 1, tabs: [recordPath.slice('#fixture/'.length)], activeIndex: 0,
    }))
    const { session } = shellSession()
    const call = session.call
    const rpc = vi.spyOn(session, 'call').mockImplementation(async request => {
      switch (request.method) {
        case 'model.ir.chat.channel.get_models':
          return [['party.party', 'Party']]
        case 'model.ir.chat.channel.get':
          return [{ id: 1, user: 12, author: 'Demo User', content: 'Saved conversation' }]
        case 'model.ir.chat.channel.get_followers':
          return [{ type: 'user', key: 'demo', name: 'Demo User' }]
        case 'model.ir.chat.channel.post':
          return null
        default:
          return call(request)
      }
    })
    const bus = new BusService('test')
    const register = vi.spyOn(bus, 'register')
    const unregister = vi.spyOn(bus, 'unregister')
    const wrapper = mountShell(session, bus)
    try {
      await vi.waitFor(() => {
        expect(wrapper.get('[role="tab"]').text()).toBe('Saved Party')
        expect(wrapper.get('button#chat').attributes('disabled')).toBeUndefined()
      })
      await wrapper.get('button#chat').trigger('click')
      const panel = wrapper.get('[role="tabpanel"] aside .chat')
      await vi.waitFor(() => {
        expect(panel.get('.chat-content').text()).toBe('Saved conversation')
        expect(panel.get('button[title="Show followers"]').classes()).toContain('active')
      })
      expect(register).toHaveBeenCalledWith('chat:party.party,4', expect.any(Function))
      for (const method of ['get', 'get_followers']) {
        expect(rpc).toHaveBeenCalledWith(expect.objectContaining({
          method: `model.ir.chat.channel.${method}`, params: ['party.party,4'],
        }))
      }
      await panel.get('textarea').setValue('New message')
      await panel.get('form').trigger('submit')
      expect(rpc).toHaveBeenCalledWith(expect.objectContaining({
        method: 'model.ir.chat.channel.post', params: ['party.party,4', 'New message', 'public'],
      }))
      await wrapper.get('button#chat').trigger('click')
      expect(wrapper.find('[role="tabpanel"] aside').exists()).toBe(false)
      expect(unregister).toHaveBeenCalledWith('chat:party.party,4', expect.any(Function))
      expect(rpc.mock.calls.filter(([{ method }]) => method === 'model.ir.chat.channel.get_models'))
        .toHaveLength(1)
    } finally {
      wrapper.unmount()
      bus.dispose()
    }
  })

  it.each(['empty', 'unavailable'])('opens a record tab without chat when discovery is %s', async availability => {
    window.location.hash = recordPath
    const { session } = shellSession()
    const call = session.call
    const rpc = vi.spyOn(session, 'call').mockImplementation(async request => {
      if (availability === 'unavailable' && request.method === 'model.ir.chat.channel.get_models') {
        throw new Error('Chat model discovery is unavailable')
      }
      return call(request)
    })
    const wrapper = mountShell(session)
    try {
      await vi.waitFor(() => expect(wrapper.get('[role="tab"]').text()).toBe('Saved Party'))
      expect(wrapper.find('button#chat').exists()).toBe(false)
      expect(rpc.mock.calls.filter(([{ method }]) => method === 'model.ir.chat.channel.get_models'))
        .toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('restores open tabs and their selection instead of running startup actions', async () => {
    window.location.hash = listPath
    const wrapper = mountShell(shellSession().session)
    await vi.waitFor(() => expect(wrapper.get('[role="tab"]').text()).toBe('Parties'))
    window.location.hash = recordPath
    await vi.waitFor(() => expect(wrapper.findAll('[role="tab"]').map(tab => tab.text()))
      .toEqual(['Parties', 'Saved Party']))
    await wrapper.findAll('[role="tab"]')[0].trigger('click')
    wrapper.unmount()

    const { session, calls } = shellSession([], [], {}, [42])
    const reloaded = mountShell(session)
    await vi.waitFor(() => {
      expect(reloaded.findAll('[role="tab"]').map(tab => tab.text())).toEqual(['Parties', 'Saved Party'])
      expect(reloaded.get('[role="tab"][aria-selected="true"]').text()).toBe('Parties')
    })
    expect(calls.some(call => call.method === 'model.ir.action.get_action_value')).toBe(false)
    reloaded.unmount()
  })

  it('preserves saved tabs when loading the menu temporarily fails', async () => {
    const saved = JSON.stringify({
      version: 1,
      tabs: [listPath, recordPath].map(path => path.slice('#fixture/'.length)),
      activeIndex: 1,
    })
    localStorage.setItem(key, saved)
    const { session } = shellSession()
    const call = session.call
    const request = vi.fn(async (request: RpcRequest) => {
      if (request.method === 'model.res.user.get_preferences' || request.method.startsWith('model.party.party.')) {
        throw new RpcError({ kind: 'network' })
      }
      return call(request)
    })
    session.call = request
    const wrapper = mountShell(session)
    try {
      await vi.waitFor(() => {
        expect(wrapper.get('.sao-menu [role="alert"]').text()).toBe('The action failed.')
        expect(window.location.hash).toBe('#fixture')
      })
      expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'model.party.party.fields_view_get' }))
      expect(wrapper.findAll('[role="tab"]')).toHaveLength(0)
      expect(localStorage.getItem(key)).toBe(saved)

      await wrapper.findAll('details[data-kind="account"] [role="menuitem"]').find(button => button.text() === 'Logout')!.trigger('click')
      await vi.waitFor(() => expect(wrapper.emitted('logout')).toHaveLength(1))
      expect(localStorage.getItem(key)).toBe(saved)
    } finally {
      wrapper.unmount()
    }
  })

  it('opens a list link instead of a different saved active record', async () => {
    const hash = listPath.replace('&views=', '&tab_domain=%5B%5B%22All%22%2C%5B%5D%2Cfalse%5D%5D&views=')
    window.history.replaceState({ saoWorkspaceHash: hash }, '', hash)
    localStorage.setItem(key, JSON.stringify({
      version: 1, tabs: [recordPath.slice('#fixture/'.length)], activeIndex: 0,
    }))
    const { session, calls } = shellSession()
    const wrapper = mountShell(session)
    try {
      await vi.waitFor(() => {
        const current = wrapper.get('[role="tab"][aria-selected="true"]')
        expect(current.text()).toBe('Parties')
        expect(wrapper.get(`[aria-labelledby="${current.attributes('id')}"] .sao-screen-tab`).text()).toContain('All')
      })
      expect(calls.filter(call => call.method === 'model.party.party.search')).toHaveLength(2)
      expect(window.location.hash).toBe(hash)
      expect(wrapper.findAll('[role="tab"]').map(tab => tab.text())).toEqual(['Saved Party', 'Parties'])
    } finally {
      wrapper.unmount()
      window.history.replaceState(null, '')
    }
  })

  it('selects the saved form record within the restored search results', async () => {
    localStorage.setItem(key, JSON.stringify({
      version: 1, tabs: [recordPath.slice('#fixture/'.length)], activeIndex: 0,
    }))
    window.history.replaceState({ saoWorkspaceHash: recordPath }, '', recordPath)
    const { session } = shellSession()
    const call = session.call
    const search = vi.fn(() => [3, 4, 5])
    session.call = async request => {
      if (request.method === 'model.party.party.search') return search()
      if (request.method === 'model.party.party.read') {
        return (request.params?.[0] as number[]).map(id => ({
          id, name: `Party ${id}`, rec_name: `Party ${id}`,
        }))
      }
      return call(request)
    }
    const wrapper = mountShell(session)
    const expectRecord = (id: number, status: string) => {
      expect(wrapper.get('[data-record-status]').text()).toBe(status)
      expect((wrapper.get('input[name="name"]').element as HTMLInputElement).value).toBe(`Party ${id}`)
      expect(window.location.hash).toBe(recordPath.replace('/4;', `/${id};`))
    }
    try {
      await vi.waitFor(() => expectRecord(4, '2 / 3'))
      expect(wrapper.get('button#previous').attributes('disabled')).toBeUndefined()
      expect(wrapper.get('button#next').attributes('disabled')).toBeUndefined()
      await wrapper.get('button#next').trigger('click')
      await vi.waitFor(() => expectRecord(5, '3 / 3'))
      await wrapper.get('button#previous').trigger('click')
      await vi.waitFor(() => expectRecord(4, '2 / 3'))
      await wrapper.get('button#switch_').trigger('click')
      await vi.waitFor(() => expect(wrapper.get('.search-panel form[role="search"] [role="status"]').text()).toBe('1–3 / 3'))
      expect(search).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
      window.history.replaceState(null, '')
    }
  })

  it('searches for the full list when switching from a restored record', async () => {
    for (const [ids, status] of [[[], '0 / 0'], [[5, 6], '1–2 / 2'], [null, '1–2 / 2']] as const) {
      localStorage.setItem(key, JSON.stringify({
        version: 1, tabs: [recordPath.slice('#fixture/'.length)], activeIndex: 0,
      }))
      window.location.hash = '#fixture'
      const { session } = shellSession()
      const call = session.call
      const search = vi.fn(() => [...(ids ?? [4, 5])])
      if (ids === null) search.mockImplementationOnce(() => { throw new Error('Search unavailable') })
      session.call = async request => {
        if (request.method === 'model.party.party.search') return search()
        if (request.method === 'model.party.party.read') {
          return (request.params?.[0] as number[]).map(id => ({
            id, name: `Party ${id}`, rec_name: `Party ${id}`,
          }))
        }
        return call(request)
      }
      const wrapper = mountShell(session)
      try {
        await vi.waitFor(() => expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe('Saved Party'))
        expect(window.location.hash).toBe(recordPath)
        expect(search).toHaveBeenCalledOnce()
        expect(wrapper.get('[data-record-status]').text()).toBe('1 / 1')
        expect(wrapper.find('button[data-mobile="back"]').exists()).toBe(true)
        await wrapper.get('button#switch_').trigger('click')
        await vi.waitFor(() => {
          expect(window.location.hash).toBe('#fixture/model/party.party;name=%22Saved%20Party%22&views=%5B17%2C29%5D')
          expect(wrapper.get('.search-panel form[role="search"] [role="status"]').text()).toBe(status)
        })
        expect(search).toHaveBeenCalledTimes(2)
        expect(wrapper.find('button[data-mobile="back"]').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  })

  it('keeps the workspace after logout and resumes saving after a cancelled logout', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const logout = 'details[data-kind="account"] [role="menuitem"]'
    window.location.hash = listPath
    const wrapper = mountShell(shellSession().session)
    try {
      await vi.waitFor(() => expect(wrapper.get('[role="tab"]').text()).toBe('Parties'))
      const logoutButton = wrapper.findAll(logout).find(button => button.text() === 'Logout')!
      await logoutButton.trigger('click')
      expect(confirm).toHaveBeenCalledOnce()
      expect(wrapper.emitted('logout')).toBeUndefined()
      window.location.hash = recordPath
      await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(key)!).activeIndex).toBe(1))
      const saved = localStorage.getItem(key)
      await logoutButton.trigger('click')
      await vi.waitFor(() => expect(wrapper.emitted('logout')).toHaveLength(1))
      expect(wrapper.findAll('[role="tab"]')).toHaveLength(0)
      expect(localStorage.getItem(key)).toBe(saved)
    } finally {
      wrapper.unmount()
      confirm.mockRestore()
    }

    const loggedIn = mountShell(shellSession().session)
    await vi.waitFor(() => {
      expect(loggedIn.findAll('[role="tab"]').map(tab => tab.text())).toEqual(['Parties', 'Saved Party'])
      expect(loggedIn.get('[role="tab"][aria-selected="true"]').text()).toBe('Saved Party')
    })
    loggedIn.unmount()
  })

  it('drops a deleted active record silently and restores the remaining list', async () => {
    window.location.hash = listPath
    const wrapper = mountShell(shellSession().session)
    await vi.waitFor(() => expect(wrapper.get('[role="tab"]').text()).toBe('Parties'))
    window.location.hash = recordPath
    await vi.waitFor(() => expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe('Saved Party'))
    wrapper.unmount()

    const { session } = shellSession()
    const call = session.call
    session.call = async request => {
      if (request.method === 'model.party.party.read') return []
      return call(request)
    }
    const reloaded = mountShell(session)
    await vi.waitFor(() => {
      expect(window.location.hash).toBe(listPath)
      expect(reloaded.findAll('[role="tab"]').map(tab => tab.text())).toEqual(['Parties'])
    })
    expect(reloaded.find('dialog[open]').exists()).toBe(false)
    expect(reloaded.text()).not.toContain('The action failed.')
    expect(JSON.parse(localStorage.getItem(key)!).tabs).toHaveLength(1)
    reloaded.unmount()
  })

  it('does not reopen an unsaved form from the workspace URL after reload', async () => {
    window.location.hash = '#fixture/model/party.party;name=%22New%20Party%22&views=%5B29%5D'
    const wrapper = mountShell(shellSession().session)
    await vi.waitFor(() => expect(wrapper.get('[role="tab"]').text()).toContain('Unsaved changes'))
    expect(localStorage.getItem(key)).toBeNull()
    wrapper.unmount()

    const reloaded = mountShell(shellSession().session)
    await vi.waitFor(() => expect(window.location.hash).toBe('#fixture'))
    expect(reloaded.findAll('[role="tab"]')).toHaveLength(0)
    reloaded.unmount()
  })
})

describe('AuthenticatedShell sidebar', () => {
  function mountShell(session: SessionController) {
    return mount(AuthenticatedShell, {
      props: {
        session,
        identity: {
          database: 'fixture',
          login: 'demo',
          userId: 12,
          busUrlHost: null,
          loginService: null,
        },
      },
    })
  }

  it('keeps only pinned and top-level icons when the desktop sidebar collapses', async () => {
    mockMatchMedia()
    const { session, calls } = shellSession([
      { id: 1, name: 'Sales', icon: null, favorite: false, childs: [2] },
      { id: 3, name: 'Reports', icon: null, favorite: false, childs: [] },
    ], [{ id: 2, name: 'Orders', icon: null, favorite: false, childs: [] }])
    const wrapper = mountShell(session)
    await vi.waitFor(() => expect(wrapper.get('.sao-menu').text()).toContain('Sales'))
    await wrapper.get('button[aria-label="Expand Sales"]').trigger('click')
    const orders = wrapper.get('.sao-menu-tree:not([data-pinned]) > li:nth-child(2)')
    await orders.get('[aria-pressed]').trigger('click')
    expect(wrapper.findAll('.sao-menu h2').map(heading => heading.text())).toEqual(['Pinned'])
    await orders.get('.sao-menu-tree li > div > button:first-child').trigger('click')
    await vi.waitFor(() => expect(orders.attributes('aria-current')).toBe('page'))

    await wrapper.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')
    expect(wrapper.get('.sao-layout').attributes('data-menu-collapsed')).toBe('true')
    const rail = wrapper.get('.sao-menu')
    expect(rail.findAll('.sao-menu-tree[data-pinned] summary, .sao-menu-tree:not([data-pinned]) li > div > button:first-child').map(label => label.text())).toEqual(['', '', ''])
    expect(rail.find('h2').exists()).toBe(false)
    expect(rail.find('[aria-pressed]').exists()).toBe(false)
    expect(rail.find('li > div > button[aria-expanded]').exists()).toBe(false)
    expect(rail.findAll('.sao-menu-tree[data-pinned] summary, .sao-menu-tree:not([data-pinned]) li > div > button:first-child').map(button => button.attributes('aria-label')))
      .toEqual(['Pinned', 'Sales', 'Reports'])
    expect(rail.get('.sao-menu-tree[data-pinned] summary').attributes('title')).toBe('Pinned')
    expect(rail.findAll('.sao-menu-tree[data-pinned] details > ul button').map(button => button.text())).toEqual(['Orders'])
    for (const button of rail.findAll('.sao-menu-tree:not([data-pinned]) li > div > button:first-child')) {
      expect(button.attributes('title')).toBe(button.attributes('aria-label'))
      expect(button.find('img.sao-icon').exists()).toBe(true)
    }
    expect(rail.find('.sao-menu-tree [data-active="true"] [aria-label="Sales"]').exists()).toBe(true)
    await rail.get('[aria-label="Reports"]').trigger('click')
    await vi.waitFor(() => expect(rail.get('.sao-menu-tree:not([data-pinned]) > li[aria-current="page"]').text()).toBe('Reports'))
    expect(wrapper.get('.sao-layout').attributes('data-menu-collapsed')).toBe('false')
    await wrapper.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')
    await rail.get('.sao-menu-tree[data-pinned] summary').trigger('click')
    await rail.get('.sao-menu-tree[data-pinned] details > ul button').trigger('click')
    await vi.waitFor(() => expect(rail.get('.sao-menu-tree[data-pinned] button').attributes('aria-current'))
      .toBe('page'))
    expect(wrapper.get('.sao-layout').attributes('data-menu-collapsed')).toBe('false')
    expect(calls.filter(call => call.method === 'model.ir.action.keyword.get_keyword').map(call => call.params))
      .toEqual([['tree_open', ['ir.ui.menu', 2]], ['tree_open', ['ir.ui.menu', 3]], ['tree_open', ['ir.ui.menu', 2]]])
    await wrapper.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')
    await rail.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')
    expect(wrapper.get('.sao-layout').attributes('data-menu-collapsed')).toBe('false')
    expect(rail.text()).toContain('Orders')
    wrapper.unmount()
  })

  it('expands the desktop sidebar and opens the group from a rail folder', async () => {
    mockMatchMedia()
    const { session, calls } = shellSession([
      { id: 1, name: 'Sales', icon: null, favorite: false, childs: [2] },
    ], [{ id: 2, name: 'Orders', icon: null, favorite: false, childs: [] }])
    const wrapper = mountShell(session)
    await vi.waitFor(() => expect(wrapper.get('.sao-menu').text()).toContain('Sales'))
    await wrapper.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')
    expect(wrapper.find('.sao-menu-tree[data-pinned]').exists()).toBe(false)
    expect(wrapper.findAll('.sao-menu-tree li > div > button:first-child')).toHaveLength(1)

    await wrapper.get('button[aria-label="Sales"]').trigger('click')
    expect(wrapper.get('.sao-layout').attributes('data-menu-collapsed')).toBe('false')
    expect(wrapper.get('.sao-menu [aria-expanded="true"][role="treeitem"]').text()).toContain('Sales')
    expect(wrapper.get('.sao-menu').text()).toContain('Orders')
    expect(calls.find(call => call.method === 'model.ir.action.keyword.get_keyword')?.params)
      .toEqual(['tree_open', ['ir.ui.menu', 1]])
    await vi.waitFor(() => expect(wrapper.get('[role="tab"]').text()).toContain('Dashboard'))
    wrapper.unmount()
  })

  it.each([
    ['folder', '.sao-menu-tree:not([data-pinned]) [aria-label="Sales"]', 'Sales'],
    ['leaf', '.sao-menu-tree:not([data-pinned]) [aria-label="Reports"]', 'Reports'],
    ['pinned favorite', '.sao-menu-tree[data-pinned] details > ul button', 'Orders'],
  ])('opens the sidebar at a clicked rail %s', async (_kind, selector, name) => {
    mockMatchMedia()
    const { session } = shellSession([
      { id: 1, name: 'Sales', icon: null, favorite: false, childs: [2] },
      { id: 3, name: 'Reports', icon: null, favorite: false, childs: [] },
    ], [{ id: 2, name: 'Orders', icon: null, favorite: false, childs: [] }])
    const call = session.call
    vi.spyOn(session, 'call').mockImplementation(async request => (
      request.method === 'model.ir.ui.menu.favorite.get' ? [[2, 'Orders', null]] : call(request)
    ))
    const scrolled: Element[] = []
    HTMLElement.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this) }
    const wrapper = mountShell(session)
    document.body.append(wrapper.element)
    await vi.waitFor(() => expect(wrapper.find('.sao-menu-tree[data-pinned]').exists()).toBe(true))
    await wrapper.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')

    const clicked = wrapper.get(selector).element
    await wrapper.get(selector).trigger('click')
    expect(wrapper.get('.sao-layout').attributes('data-menu-collapsed')).toBe('false')
    const button = clicked.isConnected ? clicked : wrapper.get('.sao-menu-tree[data-pinned] button').element
    await vi.waitFor(() => expect(scrolled).toContain(button))
    expect(document.activeElement).toBe(button)
    expect(button.textContent).toBe(name)
    wrapper.unmount()
    document.body.innerHTML = ''
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  })

  it.each([
    ['folder', '[aria-label="Sales"]', ['Sales']],
    ['leaf', '[aria-label="Reports"]', []],
    ['pinned favorite', '.sao-menu-tree[data-pinned] button', ['Stock']],
  ])('collapses other top-level branches when opened from a rail %s', async (_kind, selector, open) => {
    mockMatchMedia()
    const { session } = shellSession([
      { id: 1, name: 'Sales', icon: null, favorite: false, childs: [2] },
      { id: 3, name: 'Stock', icon: null, favorite: false, childs: [4] },
      { id: 5, name: 'Reports', icon: null, favorite: false, childs: [] },
    ], [
      { id: 2, name: 'Orders', icon: null, favorite: false, childs: [] },
      { id: 4, name: 'Moves', icon: null, favorite: false, childs: [] },
    ])
    const call = session.call
    vi.spyOn(session, 'call').mockImplementation(async request => (
      request.method === 'model.ir.ui.menu.favorite.get' ? [[4, 'Moves', null]] : call(request)
    ))
    const wrapper = mountShell(session)
    const openBranches = () => wrapper.findAll('[role="treeitem"][aria-expanded="true"]').map(item => item.text())
    await vi.waitFor(() => expect(wrapper.find('.sao-menu-tree[data-pinned]').exists()).toBe(true))
    await wrapper.get('button[aria-label="Expand Sales"]').trigger('click')
    await wrapper.get('button[aria-label="Expand Stock"]').trigger('click')
    expect(openBranches()).toEqual(['Sales', 'Stock'])

    await wrapper.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')
    await wrapper.get(selector).trigger('click')
    expect(openBranches()).toEqual(open)
    wrapper.unmount()
  })

  it('opens a flyout of pinned names from the rail pin and dismisses it', async () => {
    mockMatchMedia()
    const { session, calls } = shellSession([{ id: 1, name: 'Sales', icon: null, favorite: false, childs: [] }])
    const call = session.call
    vi.spyOn(session, 'call').mockImplementation(async request => (
      request.method === 'model.ir.ui.menu.favorite.get'
        ? [[4, 'Customer Invoices', null], [6, 'Supplier Shipments', null]]
        : call(request)
    ))
    const wrapper = mountShell(session)
    document.body.append(wrapper.element)
    await vi.waitFor(() => expect(wrapper.find('.sao-menu-tree[data-pinned]').exists()).toBe(true))
    await wrapper.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')

    expect(wrapper.findAll('.sao-menu-tree[data-pinned] summary')).toHaveLength(1)
    const details = wrapper.get('.sao-menu-tree[data-pinned] details').element as HTMLDetailsElement
    const pin = wrapper.get('.sao-menu-tree[data-pinned] summary')
    expect(details.open).toBe(false)
    await pin.trigger('click')
    expect(details.open).toBe(true)
    expect(wrapper.findAll('.sao-menu-tree[data-pinned] details > ul button').map(button => button.text()))
      .toEqual(['Customer Invoices', 'Supplier Shipments'])
    expect(calls.some(entry => entry.method === 'model.ir.action.keyword.get_keyword')).toBe(false)
    expect(wrapper.get('.sao-layout').attributes('data-menu-collapsed')).toBe('true')

    await wrapper.get('.sao-menu-tree[data-pinned] details > ul button').trigger('keydown', { key: 'Escape' })
    expect(details.open).toBe(false)
    expect(document.activeElement).toBe(pin.element)

    await pin.trigger('click')
    await wrapper.get('[aria-label="Sales"]').trigger('pointerdown')
    expect(details.open).toBe(false)

    await pin.trigger('click')
    wrapper.get<HTMLElement>('[aria-label="Sales"]').element.focus()
    expect(details.open).toBe(false)
    wrapper.unmount()
    document.body.innerHTML = ''
  })

  it('closes the compact drawer so the action picker is usable', async () => {
    mockMatchMedia(true)
    const action = { id: 20, type: 'ir.action.act_window', name: 'Dashboard' }
    const { session } = shellSession(
      [{ id: 3, name: 'Reports', icon: null, favorite: false, childs: [] }],
      [],
      { 3: [action, { ...action, id: 21, name: 'Summary' }] },
    )
    const wrapper = mountShell(session)
    await vi.waitFor(() => expect(wrapper.find('.sao-menu-tree li > div > button:first-child').exists()).toBe(true))
    await wrapper.get('.sao-shell > header > button[aria-label="Menu"]').trigger('click')
    await wrapper.get('.sao-menu-tree li > div > button:first-child').trigger('click')

    await vi.waitFor(() => expect(wrapper.find('.sao-action-choice').exists()).toBe(true))
    expect(wrapper.get('.sao-layout').attributes('data-menu-open')).toBe('false')
    await wrapper.get('.sao-action-choice > div button:last-of-type').trigger('click')
    expect(wrapper.find('.sao-action-choice').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps collapsed loading and error states readable without visible text', async () => {
    mockMatchMedia()
    const { session } = shellSession()
    const call = session.call
    vi.spyOn(session, 'call').mockImplementation(async request => {
      if (request.method === 'model.ir.ui.menu.search_read') throw new Error('Menu unavailable')
      return call(request)
    })
    const wrapper = mountShell(session)
    await wrapper.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')
    const menu = wrapper.get('.sao-menu')
    expect(menu.get('[role="status"] img').attributes('alt')).toBe('Loading...')
    await vi.waitFor(() => expect(menu.get('[role="alert"] img').attributes('alt')).toBe('The action failed.'))
    expect(menu.get('[role="alert"]').text()).toBe('')
    await menu.get('.sao-menu > header button[aria-label="Menu"]').trigger('click')
    expect(menu.get('[role="alert"]').text()).toBe('The action failed.')
    wrapper.unmount()
  })

  it('keeps the compact sidebar as a closed drawer rather than an icon rail', async () => {
    mockMatchMedia(true)
    const { session } = shellSession()
    const wrapper = mountShell(session)
    const layout = wrapper.get('.sao-layout')
    await vi.waitFor(() => expect(layout.attributes('data-menu-open')).toBe('false'))
    expect(layout.attributes('data-menu-collapsed')).toBe('false')
    expect(wrapper.find('.sao-menu > footer').exists()).toBe(false)
    await wrapper.get('.sao-shell > header > button[aria-label="Menu"]').trigger('click')
    expect(layout.attributes('data-menu-open')).toBe('true')
    expect(layout.attributes('data-menu-collapsed')).toBe('false')
    await wrapper.get('button[aria-label="Close menu"]').trigger('click')
    expect(layout.attributes('data-menu-open')).toBe('false')
    await vi.waitFor(() => expect(wrapper.find('.sao-menu [role="tree"][aria-label="Menu"]').exists()).toBe(true))
    expect(wrapper.find('.sao-menu h2').exists()).toBe(false)
    expect(wrapper.findAll('.sao-menu-tree li > div > button:first-child')).toHaveLength(0)
    wrapper.unmount()
  })
})

describe('AuthenticatedShell sidebar chrome', () => {
  it('dismisses global search results only when clicking outside the search form', async () => {
    mockMatchMedia()
    const { session } = shellSession([{ id: 1, name: 'Sales', icon: null, favorite: false, childs: [] }])
    const wrapper = mount(AuthenticatedShell, {
      attachTo: document.body,
      props: {
        session,
        identity: { database: 'fixture', login: 'demo', userId: 12, busUrlHost: null, loginService: null },
      },
    })
    try {
      const menuItem = await vi.waitFor(() => wrapper.get('.sao-menu-tree li > div > button:first-child'))
      await wrapper.get('input[type="search"]').setValue('Sales')
      const results = wrapper.get('#search-results')
      await results.trigger('pointerdown')
      expect(wrapper.find('#search-results').exists()).toBe(true)
      await menuItem.trigger('pointerdown')
      expect(wrapper.find('#search-results').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('places search and identity in the desktop sidebar and reduces both to icons when collapsed', async () => {
    mockMatchMedia()
    const { session } = shellSession()
    const error = new Error('Notifications unavailable')
    const call = session.call
    vi.spyOn(session, 'call').mockImplementation(async request => {
      if (request.method === 'model.res.notification.get') throw error
      return call(request)
    })
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    Object.assign(session.context, { 'company.rec_name': 'Fixture Company' })
    const wrapper = mount(AuthenticatedShell, {
      props: {
        session,
        identity: { database: 'fixture', login: 'demo', userId: 12, busUrlHost: null, loginService: null },
      },
    })
    const header = wrapper.get('.sao-menu > header')
    const footer = wrapper.get('.sao-menu > footer')
    expect(wrapper.find('.sao-shell > header').exists()).toBe(false)
    expect(header.find('img[alt="Tryton"]').exists()).toBe(false)
    await vi.waitFor(() => expect(header.find('input[type="search"]').exists()).toBe(true))
    expect(header.get('kbd').text()).toBe('Ctrl+K')
    expect(footer.get('details[data-kind="account"] summary > span + span').text()).toBe('Fixture Company')
    expect(footer.find('.sao-favorites').exists()).toBe(false)
    expect(footer.find('details[data-kind="notifications"]').exists()).toBe(true)
    expect(footer.find('.sao-shell > header > button[aria-label="Show this help"]').exists()).toBe(false)
    expect(footer.get('details[data-kind="account"] [aria-keyshortcuts="F1"]').text()).toBe('Help...')

    const hamburger = header.get('[aria-label="Menu"]')
    expect(hamburger.attributes('aria-expanded')).toBe('true')
    await hamburger.trigger('click')
    expect(hamburger.attributes('aria-expanded')).toBe('false')
    await hamburger.trigger('click')
    expect(hamburger.attributes('aria-expanded')).toBe('true')
    await hamburger.trigger('click')
    expect(header.find('img[alt="Tryton"]').exists()).toBe(false)
    expect(header.find('input[type="search"]').exists()).toBe(false)
    expect(footer.find('details[data-kind="notifications"]').exists()).toBe(true)
    expect(footer.find('details[data-kind="notifications"] [aria-keyshortcuts="F1"]').exists()).toBe(false)
    expect(footer.find('details[data-kind="account"] summary > span:first-child > :is(img, span)').exists()).toBe(true)
    expect(footer.find('details[data-kind="account"] summary > span + span').exists()).toBe(false)
    expect(hamburger.attributes('aria-expanded')).toBe('false')
    const bell = footer.get<HTMLDetailsElement>('details[data-kind="notifications"]')
    bell.element.open = true
    await vi.waitFor(() => expect(bell.text()).toContain('No notifications at this time'))
    expect(logError).toHaveBeenCalledWith(error)
    await wrapper.get('.sao-menu [aria-label="Global search"]').trigger('click')
    await vi.waitFor(() => expect(header.find('input[type="search"]').exists()).toBe(true))
    wrapper.unmount()
  })

  it('keeps mobile search in the top bar and puts account and notifications in the open drawer', async () => {
    mockMatchMedia(true, true)
    const { session } = shellSession()
    const wrapper = mount(AuthenticatedShell, {
      props: {
        session,
        identity: { database: 'fixture', login: 'demo', userId: 12, busUrlHost: null, loginService: null },
      },
    })
    const navbar = await vi.waitFor(() => wrapper.get('.sao-shell > header'))
    expect(navbar.find('img[alt="Tryton"]').exists()).toBe(true)
    expect(navbar.find('[aria-label="Global search"]').exists()).toBe(true)
    expect(wrapper.find('.sao-menu > footer').exists()).toBe(false)
    await navbar.get('.sao-shell > header > button[aria-label="Menu"]').trigger('click')
    expect(wrapper.get('.sao-menu > header').find('[aria-label="Menu"]').exists()).toBe(false)
    const footer = wrapper.get('.sao-menu > footer')
    expect(navbar.find('details[data-kind="account"]').exists()).toBe(false)
    expect(footer.find('.sao-favorites').exists()).toBe(false)
    expect(footer.find('.sao-shell > header > button[aria-label="Show this help"]').exists()).toBe(false)
    expect(footer.get('details[data-kind="account"]').text()).toContain('Help...')

    const menu = footer.get('details[data-kind="notifications"]').element as HTMLDetailsElement
    menu.open = true
    await vi.waitFor(() => expect(footer.get('details[data-kind="notifications"]').text()).toContain('No notifications at this time'))
    expect(footer.get('details[data-kind="notifications"]').text()).toContain('All Notifications...')
    wrapper.unmount()
  })
})

describe('AuthenticatedShell wizards', () => {
  it('opens a window wizard deep link as a workspace tab', async () => {
    mockMatchMedia()
    const { session, calls } = shellSession()
    const data = encodeURIComponent(JSON.stringify({ ids: [1], model: 'party.party' }))
    window.location.hash = `#fixture/wizard/test.wizard;data=${data}&window=true&name=%22Test%20Wizard%22`

    const wrapper = mount(AuthenticatedShell, {
      props: {
        session,
        identity: {
          database: 'fixture',
          login: 'demo',
          userId: 12,
          busUrlHost: null,
          loginService: null,
        },
      },
    })

    await vi.waitFor(() => {
      expect(wrapper.find('[role="tab"]').text()).toContain('Test Wizard')
      expect(wrapper.find('input').exists()).toBe(true)
      expect(wrapper.text()).toContain('Reason')
    })
    expect(calls.map(call => call.method)).toContain('wizard.test.wizard.create')
    expect(calls.map(call => call.method)).toContain('wizard.test.wizard.execute')

    wrapper.unmount()
  })

  it('opens a menu-launched wizard and keeps it rendered', async () => {
    mockMatchMedia()
    const keywordAction = {
      window: false,
      wiz_name: 'test.wizard',
      id: 221,
      name: 'Enter Timesheet',
      records: 'selected',
      type: 'ir.action.wizard',
      keyword: 'tree_open',
    }
    const { session, calls } = shellSession([
      { id: 154, name: 'Timesheet', icon: null, favorite: null, childs: [160] },
    ], [
      { id: 160, name: 'Enter Timesheet', icon: null, favorite: false, childs: [] },
    ], { 160: keywordAction })

    const wrapper = mount(AuthenticatedShell, {
      props: {
        session,
        identity: {
          database: 'fixture',
          login: 'demo',
          userId: 12,
          busUrlHost: null,
          loginService: null,
        },
      },
    })

    await vi.waitFor(() => {
      expect(wrapper.findAll('.sao-menu-tree li > div > button:first-child').some(item => item.text() === 'Timesheet')).toBe(true)
    })
    await wrapper.findAll('.sao-menu-tree li > div > button:first-child').find(item => item.text() === 'Timesheet')?.trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.findAll('.sao-menu-tree li > div > button:first-child').some(item => item.text() === 'Enter Timesheet')).toBe(true)
    })
    await wrapper.findAll('.sao-menu-tree li > div > button:first-child').find(item => item.text() === 'Enter Timesheet')?.trigger('click')

    await vi.waitFor(() => {
      expect(wrapper.find('dialog.sao-wizard-dialog').exists()).toBe(true)
      expect((wrapper.find('dialog.sao-wizard-dialog').element as HTMLDialogElement).open).toBe(true)
      expect(wrapper.find('input[name="reason"]').exists()).toBe(true)
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(wrapper.find('dialog.sao-wizard-dialog').exists()).toBe(true)
    expect(wrapper.text()).toContain('Enter Timesheet')
    expect(calls.map(call => call.method)).toContain('wizard.test.wizard.create')
    expect(calls.map(call => call.method)).toContain('wizard.test.wizard.execute')

    wrapper.unmount()
  })

  it('keeps a failed menu wizard hidden and reports the server error', async () => {
    mockMatchMedia()
    const keywordAction = {
      window: false,
      wiz_name: 'test.wizard',
      id: 221,
      name: 'Enter Timesheet',
      records: 'selected',
      type: 'ir.action.wizard',
      keyword: 'tree_open',
    }
    const { session, calls } = shellSession([
      { id: 154, name: 'Timesheet', icon: null, favorite: null, childs: [160] },
    ], [
      { id: 160, name: 'Enter Timesheet', icon: null, favorite: false, childs: [] },
    ], { 160: keywordAction })
    const originalExecute = session.call
    let rejectExecute!: (error: unknown) => void
    vi.spyOn(session, 'call').mockImplementation(async request => {
      calls.push(request)
      if (request.method === 'wizard.test.wizard.execute') {
        return new Promise<RpcValue>((_resolve, reject) => { rejectExecute = reject })
      }
      return originalExecute(request)
    })

    const wrapper = mount(AuthenticatedShell, {
      props: {
        session,
        identity: {
          database: 'fixture',
          login: 'demo',
          userId: 12,
          busUrlHost: null,
          loginService: null,
        },
      },
    })

    await vi.waitFor(() => {
      expect(wrapper.findAll('.sao-menu-tree li > div > button:first-child').some(item => item.text() === 'Timesheet')).toBe(true)
    })
    await wrapper.findAll('.sao-menu-tree li > div > button:first-child').find(item => item.text() === 'Timesheet')?.trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.findAll('.sao-menu-tree li > div > button:first-child').some(item => item.text() === 'Enter Timesheet')).toBe(true)
    })
    await wrapper.findAll('.sao-menu-tree li > div > button:first-child').find(item => item.text() === 'Enter Timesheet')?.trigger('click')

    await vi.waitFor(() => {
      expect(calls.map(call => call.method)).toContain('wizard.test.wizard.execute')
      expect(wrapper.find('dialog.sao-wizard-dialog').exists()).toBe(true)
    })
    expect((wrapper.find('dialog.sao-wizard-dialog').element as HTMLDialogElement).open).toBe(false)
    expect(wrapper.find('dialog.sao-common-dialog').exists()).toBe(false)

    rejectExecute(new RpcError({
      kind: 'user-error',
      message: 'You are not allowed to execute wizard "timesheet.line.enter".',
      description: '',
      domain: undefined,
    }))

    await vi.waitFor(() => {
      const errorDialog = wrapper.find('dialog.sao-common-dialog')
      expect(errorDialog.exists()).toBe(true)
      expect((errorDialog.element as HTMLDialogElement).open).toBe(true)
      expect(errorDialog.text()).toContain('You are not allowed to execute wizard "timesheet.line.enter".')
    })
    await vi.waitFor(() => {
      expect(calls.map(call => call.method)).toContain('wizard.test.wizard.delete')
      expect(wrapper.find('dialog.sao-wizard-dialog').exists()).toBe(false)
    })

    wrapper.unmount()
  })

  it('opens a board menu action as a rendered board workspace tab', async () => {
    mockMatchMedia()
    const { session, calls } = shellSession([
      { id: 1, name: 'Dashboard', icon: null, favorite: false, childs: [2] },
    ], [
      { id: 2, name: 'Child dashboard', icon: null, favorite: false, childs: [] },
    ])

    const wrapper = mount(AuthenticatedShell, {
      props: {
        session,
        identity: {
          database: 'fixture',
          login: 'demo',
          userId: 12,
          busUrlHost: null,
          loginService: null,
        },
      },
    })

    await vi.waitFor(() => {
      expect(wrapper.find('.sao-menu-tree li > div > button:first-child').text()).toContain('Dashboard')
    })
    await wrapper.find('.sao-menu-tree li > div > button:first-child').trigger('click')

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('Child dashboard')
      expect(wrapper.find('[role="tab"]').text()).toContain('Dashboard')
      expect(wrapper.find('.sao-board').exists()).toBe(true)
      expect(wrapper.text()).toContain('Example Party')
    })
    expect(calls.map(call => call.method)).toContain('model.ir.ui.view.view_get')
    expect(calls.map(call => call.method)).toContain('model.ir.action.act_window.get')
    expect(calls.map(call => call.method)).toContain('model.party.party.search')

    expect(wrapper.find('.sao-menu-tree[data-pinned]').exists()).toBe(false)
    await wrapper.get('[aria-pressed]').trigger('click')
    expect(wrapper.get('.sao-menu-tree[data-pinned]').text()).toContain('Dashboard')
    await vi.waitFor(() => expect(calls.at(-1)?.method).toBe('model.ir.ui.menu.favorite.set'))
    await wrapper.get('[aria-pressed]').trigger('click')
    expect(wrapper.find('.sao-menu-tree[data-pinned]').exists()).toBe(false)

    const globalSearch = wrapper.get('input[aria-label="Global search"]')
    await globalSearch.setValue('unavailable')
    await vi.waitFor(() => expect(wrapper.get('.sao-global-search-results [role="alert"]').text())
      .toContain('Your current tab is unaffected.'))
    expect(wrapper.find('.sao-board').exists()).toBe(true)
    await wrapper.get('#search-results [role="alert"] button').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('.sao-global-search-results [role="status"]').text())
      .toContain('No records or menu items matched "unavailable".'))
    await globalSearch.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('.sao-global-search-results').exists()).toBe(false)
    expect(wrapper.find('.sao-board').exists()).toBe(true)

    wrapper.unmount()
  })
})
