// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { RpcValue } from '@sao-vue/sdk'
import type { RpcRequest, RpcTransport } from '@sao-vue/sdk'
import { ChatChannelClient, RecordChatController } from '../features/chat/controller'
import { saoPluginRegistry } from '../extensions/compatibility'
import type { SaoCompatibilityWindow } from '../extensions/compatibility'
import WorkspaceView from './WorkspaceView.vue'
import { Workspace, WorkspaceTab } from './tabs'
import type { WorkspaceCommandId } from './tabs'

class VisualTab extends WorkspaceTab {
  readonly commands = vi.fn(async (_id: WorkspaceCommandId) => { void _id })
  constructor(name: string) {
    super({ model: name })
    this.setName(`Module / ${name}`)
  }
  override runCommand(id: WorkspaceCommandId) { return this.commands(id) }
}

function setup(names = ['Parties', 'Products', 'Orders']) {
  const workspace = new Workspace()
  const tabs = names.map(name => workspace.add(new VisualTab(name)) as VisualTab)
  const wrapper = mount(WorkspaceView, {
    props: { workspace },
    slots: {
      panel: '<article>{{ tab.name }}</article>',
      empty: 'No workspace tab',
    },
  })
  return { workspace, tabs, wrapper }
}

describe('workspace view', () => {
  it('offers phone Save and back-to-list controls in the record toolbar', async () => {
    class RecordTab extends VisualTab {
      dirty = false
      active: 'tree' | 'form' = 'form'
      readonly showView = vi.fn(async (_type: string) => { void _type })
      override get modified() { return this.dirty }
      override get state() {
        return { views: (['tree', 'form'] as const).map(type => ({ type, active: type === this.active, disabled: false })) }
      }
      refresh() { this.changed() }
    }
    const workspace = new Workspace()
    const tab = workspace.add(new RecordTab('Sales')) as RecordTab
    const wrapper = mount(WorkspaceView, { props: { workspace } })
    expect(wrapper.find('button[data-mobile="save"]').exists()).toBe(false)

    await wrapper.get('button[data-mobile="back"]').trigger('click')
    expect(tab.showView).toHaveBeenCalledWith('tree')

    tab.dirty = true
    tab.active = 'tree'
    tab.refresh()
    await flushPromises()
    expect(wrapper.find('button[data-mobile="back"]').exists()).toBe(false)
    await wrapper.get('button[data-mobile="save"]').trigger('click')
    expect(tab.commands).toHaveBeenCalledWith('save')
  })

  it('drops record paging from the list toolbar and keeps it in the form view', async () => {
    class PagedTab extends VisualTab {
      active: 'tree' | 'form' = 'tree'
      override get currentViewType() { return this.active }
      override get state() { return { status: '50 records' } }
      refresh() { this.changed() }
    }
    const workspace = new Workspace()
    const tab = workspace.add(new PagedTab('Sales')) as PagedTab
    const wrapper = mount(WorkspaceView, { props: { workspace } })
    expect(wrapper.find('[role="group"][data-group="navigation"]').exists()).toBe(false)
    expect(wrapper.find('[data-record-status]').exists()).toBe(false)

    tab.active = 'form'
    tab.refresh()
    await flushPromises()
    const navigation = wrapper.get('[role="group"][data-group="navigation"]')
    expect(navigation.get('[data-record-status]').text()).toBe('50 records')
    expect(navigation.find('#previous').exists()).toBe(true)
    expect(navigation.find('#next').exists()).toBe(true)
  })

  it('renders tabs and panels with ARIA wiring and activates clicks', async () => {
    const { workspace, tabs, wrapper } = setup(['Parties', 'Products', 'Invoices / Customer Invoices'])
    const buttons = wrapper.findAll('[role="tab"]')
    expect(buttons).toHaveLength(3)
    expect(buttons[2].text()).toBe('Customer Invoices')
    expect(buttons[2].attributes('title')).toBe('Module / Invoices / Customer Invoices')
    expect(buttons[2].attributes('aria-selected')).toBe('true')
    expect(wrapper.get(`#${tabs[2].id}-panel`).isVisible()).toBe(true)
    expect(wrapper.get(`#${tabs[2].id}-panel [data-title="long"]`).text())
      .toBe('Module / Invoices / Customer Invoices')
    expect(wrapper.get(`#${tabs[0].id}-panel`).attributes('style')).toContain('display: none')

    await buttons[0].trigger('mousedown', { button: 0 })
    expect(workspace.current).toBe(tabs[0])
    expect(wrapper.emitted('select')?.at(-1)).toEqual([tabs[0]])
    expect(wrapper.findAll('[role="tab"]')[0].attributes('aria-selected')).toBe('true')

    await buttons[1].trigger('click')
    expect(workspace.current).toBe(tabs[1])
    expect(wrapper.emitted('select')?.at(-1)).toEqual([tabs[1]])
  })

  it('updates tabs rendered after the workspace changes dynamically', async () => {
    const workspace = new Workspace()
    const wrapper = mount(WorkspaceView, { props: { workspace } })
    expect(wrapper.findAll('[role="tab"]')).toHaveLength(0)
    const tab = workspace.add(new VisualTab('Late'))
    await flushPromises()
    expect(wrapper.findAll('[role="tab"]')).toHaveLength(1)
    expect(wrapper.get('[role="tab"]').attributes('aria-controls')).toBe(`${tab.id}-panel`)

    const single = new WorkspaceTab()
    single.setName('  Standalone  ')
    workspace.add(single)
    await flushPromises()
    const button = wrapper.get(`#${single.id}-tab`)
    expect(button.get('span').element.textContent).toBe('Standalone')
    expect(button.attributes('title')).toBe('  Standalone  ')
  })

  it('closes tabs from the close button and middle click', async () => {
    const { workspace, tabs, wrapper } = setup()
    await wrapper.findAll('[role="tablist"] > li > button[aria-label="Close"]')[0].trigger('click')
    await flushPromises()
    expect(workspace.tabs).not.toContain(tabs[0])
    expect(wrapper.emitted('close')).toEqual([[tabs[0]]])

    await wrapper.findAll('[role="tab"]')[0].trigger('mousedown', { button: 1 })
    await flushPromises()
    expect(workspace.tabs).not.toContain(tabs[1])
  })

  it('reorders tabs by drag and drop order', async () => {
    const { workspace, tabs, wrapper } = setup()
    const items = wrapper.findAll('[role="tablist"] > li')
    await items[0].trigger('dragstart')
    await items[2].trigger('drop')
    expect(workspace.tabs).toEqual([tabs[1], tabs[2], tabs[0]])
  })

  it('renders the record toolbar, status and command shortcuts', async () => {
    const { tabs, wrapper } = setup(['Parties'])
    const tab = tabs[0]
    expect(wrapper.get('[data-title="long"]').text()).toBe('Module / Parties')
    expect(wrapper.get('[data-title="short"]').text()).toBe('Parties')
    expect(wrapper.find('[aria-label="Copy link"]').exists()).toBe(false)
    const save = wrapper.get('button#save')
    expect(save.attributes('aria-keyshortcuts')).toBe('ctrl+s')
    await save.trigger('click')
    expect(tab.commands).toHaveBeenCalledWith('save')

    const toolbarActions = vi.fn(async () => ({
      action: [{ id: 31, type: 'ir.action.wizard', name: 'Launch thing' }],
      relate: [],
      print: [],
      exports: [],
      emails: [],
    }))
    const executeToolbarAction = vi.fn(async () => undefined)
    toolbarActions.mockRejectedValueOnce(new Error('offline'))
    Object.assign(tab, { toolbarActions, executeToolbarAction })
    const actionSummary = wrapper.get('summary#action')
    expect(actionSummary.text()).toBe('')
    expect(actionSummary.attributes('title')).toBe('Launch action')
    expect(actionSummary.attributes('aria-label')).toBe('Launch action')
    expect(actionSummary.get('img').attributes('src')).toContain('tryton-launch.svg')
    const actionMenu = actionSummary.element.closest('details')
    expect(actionMenu).not.toBeNull()
    actionMenu!.setAttribute('open', '')
    await flushPromises()
    expect(toolbarActions).toHaveBeenCalledOnce()
    expect(wrapper.findAll('details[data-menu="actions"] [role="menuitem"]')
      .some(item => item.text() === 'Launch thing')).toBe(false)
    actionMenu!.removeAttribute('open')
    actionMenu!.dispatchEvent(new Event('toggle'))
    actionMenu!.setAttribute('open', '')
    await flushPromises()
    expect(toolbarActions).toHaveBeenCalledTimes(2)
    const toolbarEntry = wrapper.findAll('details[data-menu="actions"] [role="menuitem"]')
      .find(item => item.text() === 'Launch thing')
    expect(toolbarEntry).toBeDefined()
    await toolbarEntry!.trigger('click')
    expect(executeToolbarAction).toHaveBeenCalledWith(expect.objectContaining({ id: 31 }))
    expect(actionMenu!.hasAttribute('open')).toBe(false)

    await wrapper.get('.sao-record-toolbar > details > summary').trigger('click')
    const actionMenuItem = wrapper.findAll('.sao-record-toolbar > details [role="menuitem"]')
      .find(item => item.text().includes('Actions...'))
    expect(actionMenuItem).toBeDefined()
    await actionMenuItem!.trigger('click')
    expect(actionMenu!.hasAttribute('open')).toBe(true)
    actionMenu!.removeAttribute('open')

    await wrapper.get('.sao-record-toolbar > details > summary').trigger('click')
    const close = wrapper.findAll('[role="menuitem"]').find(item => item.text().includes('Close Tab'))
    expect(close).toBeDefined()
    await close!.trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toEqual([[tab]])
  })

  it('refreshes cached print exports when the tab toolbar cache is cleared', async () => {
    let exportName = 'Old export'
    const toolbarActions = vi.fn(async () => ({
      action: [],
      relate: [],
      print: [],
      exports: [{ id: 41, type: 'ir.action.report', name: exportName }],
      emails: [],
    }))
    class CachedTab extends VisualTab {
      version = 0
      readonly toolbarActions = toolbarActions
      get toolbarCacheVersion() { return this.version }
      clearToolbarCache() {
        this.version += 1
        this.changed()
      }
    }
    const workspace = new Workspace()
    const tab = workspace.add(new CachedTab('Parties')) as CachedTab
    const wrapper = mount(WorkspaceView, { props: { workspace } })
    const printMenu = wrapper.get('details:has(summary#print)')
    const togglePrintMenu = async (open: boolean) => {
      if (open) printMenu.element.setAttribute('open', '')
      else printMenu.element.removeAttribute('open')
      printMenu.element.dispatchEvent(new Event('toggle'))
      await flushPromises()
    }

    await togglePrintMenu(true)
    expect(toolbarActions).toHaveBeenCalledOnce()
    expect(printMenu.text()).toContain('Old export')
    await togglePrintMenu(false)
    await togglePrintMenu(true)
    expect(toolbarActions).toHaveBeenCalledOnce()

    exportName = 'New export'
    tab.clearToolbarCache()
    await flushPromises()
    expect(printMenu.text()).not.toContain('Old export')
    await togglePrintMenu(false)
    await togglePrintMenu(true)
    expect(toolbarActions).toHaveBeenCalledTimes(2)
    expect(printMenu.text()).toContain('New export')
    wrapper.unmount()
  })

  it('groups plugins into toolbar menus alongside server entries and enables plugin-only menus', async () => {
    class PluginTab extends VisualTab {
      override get state() { return { commands: { relate: false, print: false } } }
      readonly screen = {
        model: { name: 'fixture.plugin' },
        currentRecord: null,
        selectedRecords: [],
        localContext: {},
      }

      readonly toolbarActions = vi.fn(async () => ({
        action: [{ id: 31, type: 'ir.action.wizard', name: 'Server action' }],
        relate: [],
        print: [],
        exports: [],
        emails: [],
      }))
    }

    const workspace = new Workspace()
    const tab = new PluginTab('Plugins')
    workspace.add(tab)
    const wrapper = mount(WorkspaceView, { props: { workspace } })
    const registry = saoPluginRegistry(window as unknown as SaoCompatibilityWindow)
    const runPlugin = vi.fn()
    const plugin = {
      get_plugins: (model: string) => model === tab.screen.model.name ? [
        ['Action plugin', runPlugin],
        ['Relate plugin', runPlugin, 'relate'],
        ['Print plugin', runPlugin, 'print'],
      ] as const : [],
    }

    try {
      expect(wrapper.get('summary#relate').attributes('aria-disabled')).toBe('true')
      registry.push(plugin)
      await flushPromises()

      const action = wrapper.get('details:has(summary#action)')
      action.element.setAttribute('open', '')
      await flushPromises()
      expect(action.findAll('li').map(item => item.attributes('role') === 'separator' ? 'separator' : item.text()))
        .toEqual(['Server action', 'separator', 'Action plugin'])
      expect(tab.toolbarActions).toHaveBeenCalledOnce()

      for (const [keyword, name] of [['relate', 'Relate plugin'], ['print', 'Print plugin']]) {
        const summary = wrapper.get(`summary#${keyword}`)
        expect(summary.attributes('aria-disabled')).toBe('false')
        await summary.trigger('click')
        await flushPromises()
        const menu = wrapper.get(`details[open]:has(summary#${keyword})`)
        expect(menu.findAll('li').map(item => item.text())).toEqual([name])
        await menu.get('button[role="menuitem"]').trigger('click')
        expect(menu.attributes('open')).toBeUndefined()
      }
      expect(tab.toolbarActions).toHaveBeenCalledOnce()
      expect(runPlugin).toHaveBeenCalledTimes(2)
      expect(runPlugin).toHaveBeenCalledWith({
        model: 'fixture.plugin', model_context: null, id: null, ids: [], paths: [],
      })
    } finally {
      registry.splice(registry.indexOf(plugin), 1)
      wrapper.unmount()
    }
  })

  it('shows the chat command only for tabs whose model enables chat', async () => {
    class ChatEnabledTab extends VisualTab {
      override get chatEnabled() { return true }
    }
    const workspace = new Workspace()
    workspace.add(new VisualTab('Plain'))
    workspace.add(new ChatEnabledTab('Chattable'))
    const wrapper = mount(WorkspaceView, { props: { workspace } })
    await flushPromises()

    expect(wrapper.find('button#chat').exists()).toBe(true)
    workspace.select(workspace.tabs[0])
    await flushPromises()
    const panels = wrapper.findAll('[role="tabpanel"]')
    expect(panels[0].find('button#chat').exists()).toBe(false)
    expect(panels[1].find('button#chat').exists()).toBe(true)
  })

  it('renders the record chat panel beside a tab that exposes a chat controller', async () => {
    const { tabs, wrapper } = setup(['Parties'])
    const transport: RpcTransport = {
      async call(request: RpcRequest): Promise<RpcValue> {
        if (request.method === 'model.ir.chat.channel.get') return []
        if (request.method === 'model.ir.chat.channel.get_followers') return []
        return null
      },
    }
    const client = new ChatChannelClient(transport, () => 'alice')
    const controller = new RecordChatController('party.party,7', client)
    Object.assign(tabs[0], { chat: controller })
    tabs[0].changed()
    await flushPromises()

    expect(wrapper.find('[role="tabpanel"] aside .chat').exists()).toBe(true)
    expect(wrapper.get('textarea').attributes('placeholder')).toBe('Enter a message')
    controller.dispose()
  })

  it('offers close actions for the right-clicked tab from its context menu', async () => {
    const { workspace, tabs, wrapper } = setup(['A', 'B', 'C', 'D'])
    const open = async (index: number) => {
      await wrapper.findAll('[role="tablist"] > li')[index].trigger('contextmenu', { clientX: 5, clientY: 5 })
    }
    const entry = (id: string) => wrapper.get(`.sao-workspace-tabs > ul[role="menu"] [data-action="${id}"]`)

    await open(3)
    expect(wrapper.findAll('.sao-workspace-tabs > ul[role="menu"] [role="menuitem"]').map(item => item.text()))
      .toEqual(['Close', 'Close others', 'Close to the right', 'Close all'])
    expect(entry('close-right').attributes('disabled')).toBeDefined()

    await open(1)
    await entry('close-right').trigger('click')
    await flushPromises()
    expect(workspace.tabs).toEqual([tabs[0], tabs[1]])
    expect(workspace.current).toBe(tabs[1])
    expect(wrapper.emitted('close')).toEqual([[tabs[2]], [tabs[3]]])
    expect(wrapper.find('.sao-workspace-tabs > ul[role="menu"]').exists()).toBe(false)

    await open(0)
    await entry('close-others').trigger('click')
    await flushPromises()
    expect(workspace.tabs).toEqual([tabs[0]])
    expect(workspace.current).toBe(tabs[0])

    await open(0)
    expect(entry('close-others').attributes('disabled')).toBeDefined()
    await entry('close').trigger('click')
    await flushPromises()
    expect(workspace.tabs).toEqual([])
  })

  it('stops closing at a tab that refuses and keeps it selected', async () => {
    const { workspace, tabs, wrapper } = setup(['A', 'B', 'C'])
    const refused = vi.spyOn(tabs[1], 'closeAllowed').mockResolvedValue(false)
    await wrapper.findAll('[role="tablist"] > li')[2].trigger('contextmenu', { clientX: 5, clientY: 5 })
    await wrapper.get('[data-action="close-all"]').trigger('click')
    await flushPromises()
    expect(refused).toHaveBeenCalledOnce()
    expect(workspace.tabs).toEqual([tabs[1], tabs[2]])
    expect(workspace.current).toBe(tabs[1])
  })

  it('opens the tab menu from the keyboard and dismisses it with Escape or an outside press', async () => {
    const workspace = new Workspace()
    workspace.add(new VisualTab('A'))
    workspace.add(new VisualTab('B'))
    const wrapper = mount(WorkspaceView, { props: { workspace }, attachTo: document.body })
    const tab = wrapper.findAll('[role="tab"]')[0]
    await tab.trigger('keydown', { key: 'F10', shiftKey: true })
    await flushPromises()
    expect(document.activeElement?.textContent?.trim()).toBe('Close')
    await wrapper.get('.sao-workspace-tabs > ul[role="menu"]').trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement?.textContent?.trim()).toBe('Close all')
    await wrapper.get('.sao-workspace-tabs > ul[role="menu"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('.sao-workspace-tabs > ul[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(tab.element)

    await tab.trigger('contextmenu', { clientX: 5, clientY: 5 })
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    expect(wrapper.find('.sao-workspace-tabs > ul[role="menu"]').exists()).toBe(false)
    expect(workspace.tabs).toHaveLength(2)
    wrapper.unmount()
  })

  it('lists open tabs in a picker and marks unsaved tabs, including background ones', async () => {
    class DraftTab extends VisualTab {
      dirty = false
      override get modified() { return this.dirty }
    }
    const workspace = new Workspace()
    const draft = workspace.add(new DraftTab('Draft')) as DraftTab
    workspace.add(new VisualTab('Other'))
    const wrapper = mount(WorkspaceView, { props: { workspace } })
    expect(wrapper.get('.sao-workspace-tabs > header > details summary').text()).toBe('All tabs (2)')
    expect(wrapper.find('[data-modified]').exists()).toBe(false)

    draft.dirty = true
    draft.changed()
    await flushPromises()
    expect(wrapper.findAll('[role="tab"]')[0].text()).toContain('(Unsaved changes)')
    const entries = wrapper.findAll('.sao-workspace-tabs > header > details button')
    expect(entries[0].text()).toContain('Module / Draft')
    expect(entries[0].text()).toContain('*')
    expect(entries[1].attributes('aria-current')).toBe('true')

    await entries[0].trigger('click')
    expect(workspace.current).toBe(draft)
  })

  it('labels frequent commands, switches views from one icon and copies the tab link', async () => {
    class LinkTab extends VisualTab {
      override get url() { return 'model/party.party/7' }
      override get state() {
        return {
          status: '14 / 248',
          views: [
            { type: 'tree' as const, active: false, disabled: false },
            { type: 'form' as const, active: true, disabled: false },
          ],
        }
      }
    }
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    window.location.hash = '#demo/model/party.party'
    const workspace = new Workspace()
    const tab = workspace.add(new LinkTab('Parties')) as LinkTab
    const wrapper = mount(WorkspaceView, { props: { workspace } })

    expect(['save', 'new_', 'reload'].map(id => wrapper.get(`button#${id}`).text()))
      .toEqual(['Save', 'New', 'Reload'])
    const viewSwitch = wrapper.get('button#switch_')
    expect(viewSwitch.text()).toBe('')
    expect(viewSwitch.attributes('aria-label')).toBe('Switch view')
    expect(viewSwitch.attributes('title')).toContain('Switch view')
    expect(viewSwitch.get('img').attributes('src')).toContain('tryton-switch.svg')
    await viewSwitch.trigger('click')
    expect(tab.commands).toHaveBeenCalledWith('switch_')

    expect(wrapper.find('[data-buttons] [aria-label="Copy link"]').exists()).toBe(false)
    const copyLink = wrapper.findAll('.sao-record-toolbar > details [role="menuitem"]')
      .find(item => item.text() === 'Copy link')!
    expect(copyLink.get('img').attributes('src')).toContain('tryton-copy.svg')
    expect(wrapper.get('#relate img').attributes('src')).toContain('tryton-link.svg')

    const link = `${window.location.href.split('#')[0]}#demo/model/party.party/7`
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue(null)
    writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'))
    await copyLink.trigger('click')
    await flushPromises()
    expect(prompt).toHaveBeenCalledWith('Copy link', link)
    expect(wrapper.get('[data-buttons] > span[role="status"]').text()).toBe('')
    prompt.mockRestore()

    await copyLink.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenLastCalledWith(link)
    expect(wrapper.get('[data-buttons] > span[role="status"]').text()).toBe('Link copied')
    window.location.hash = ''
    wrapper.unmount()
  })

  it('moves attachments, notes and chat into the right rail while a form view is shown', async () => {
    class RecordTab extends VisualTab {
      readonly screen = { currentView: { type: 'form' } }
      override get chatEnabled() { return true }
    }
    const workspace = new Workspace()
    const tab = workspace.add(new RecordTab('Invoices')) as RecordTab
    const wrapper = mount(WorkspaceView, { props: { workspace } })
    await flushPromises()
    const rail = wrapper.get('[role="toolbar"][aria-orientation="vertical"]')
    const toolbar = wrapper.get('.sao-record-toolbar')
    const resources = ['details[data-menu="attachments"]', 'button#note', 'button#chat']

    for (const selector of resources) {
      expect(rail.element.querySelector(selector)).not.toBeNull()
      expect(toolbar.element.querySelector(selector)).toBeNull()
    }
    for (const selector of ['summary#action', 'summary#relate', 'summary#print', 'button#email']) {
      expect(toolbar.element.querySelector(selector)).not.toBeNull()
    }
    rail.element.querySelector<HTMLButtonElement>('button#note')!.click()
    expect(tab.commands).toHaveBeenCalledWith('note')

    tab.screen.currentView = { type: 'tree' }
    tab.changed()
    await flushPromises()
    expect((rail.element as HTMLElement).style.display).toBe('none')
    for (const selector of resources) {
      expect(toolbar.element.querySelector(selector)).not.toBeNull()
      expect(rail.element.querySelector(selector)).toBeNull()
    }
    wrapper.unmount()
  })

  it('shows the empty slot when no tab is open', () => {
    const workspace = new Workspace()
    const wrapper = mount(WorkspaceView, {
      props: { workspace },
      slots: { empty: 'No workspace tab' },
    })
    expect(wrapper.text()).toContain('No workspace tab')
  })
})
