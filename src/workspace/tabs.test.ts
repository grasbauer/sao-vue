/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import type { Domain } from '../domain'
import type { RpcObject, RpcValue } from '../protocol/codec'
import { DateTime } from '../core/values/temporal'
import type { RpcRequest, RpcTransport } from '../protocol/transport'
import { ChatChannelClient, RecordChatController } from '../features/chat/controller'
import type { ChatBus } from '../features/chat/controller'
import type { AttachmentWindowController } from '../features/resources/windows'
import { FormWorkspaceTab, Workspace, WorkspaceTab } from './tabs'
import type { WorkspaceScreenLike } from './tabs'
import type { WorkspaceTabAttributes } from './route'

class TestTab extends WorkspaceTab {
  constructor(name: string, attributes: WorkspaceTabAttributes = {}) {
    super(attributes)
    this.setName(name)
  }

  override get url(): string {
    return `model/${String(this.attributes.model ?? this.nameShort)}`
  }

  override compare(attributes: WorkspaceTabAttributes): boolean {
    return this.attributes.model === attributes.model
      && JSON.stringify(this.attributes.domain ?? []) === JSON.stringify(attributes.domain ?? [])
  }
}

function tabs(names: readonly string[]) {
  const workspace = new Workspace()
  const created = names.map(name => workspace.add(new TestTab(name, { model: name })))
  return { workspace, created }
}

describe('workspace tabs', () => {
  it('opens matching tabs once and cycles selection in visual order', async () => {
    const workspace = new Workspace(attributes => new TestTab(String(attributes.name ?? attributes.model), attributes))
    const first = await workspace.create({ model: 'party.party', domain: [], name: 'Parties' })
    const second = await workspace.create({ model: 'party.party', domain: [], name: 'Duplicate name' })
    expect(second).toBe(first)
    expect(workspace.tabs).toHaveLength(1)
    expect(workspace.current).toBe(first)

    const other = await workspace.create({ model: 'product.product', domain: [], name: 'Products' })
    expect(other).not.toBe(first)
    expect(workspace.current).toBe(other)
    workspace.previousTab()
    expect(workspace.current).toBe(first)
    workspace.previousTab()
    expect(workspace.current).toBe(other)
    workspace.nextTab()
    expect(workspace.current).toBe(first)
  })

  it('orders tabs by the tablist order and closes to the next or previous neighbor', async () => {
    const { workspace, created } = tabs(['one', 'two', 'three'])
    workspace.reorder([created[2].id, created[0].id, created[1].id])
    expect(workspace.tabs.map(tab => tab.name)).toEqual(['three', 'one', 'two'])

    workspace.select(created[0])
    await expect(workspace.close(created[0])).resolves.toBe(true)
    expect(workspace.tabs.map(tab => tab.name)).toEqual(['three', 'two'])
    expect(workspace.current).toBe(created[1])

    await expect(workspace.close(created[1])).resolves.toBe(true)
    expect(workspace.current).toBe(created[2])
    expect(workspace.current?.name).toBe('three')
    await expect(workspace.close(created[2])).resolves.toBe(true)
    expect(workspace.current).toBeNull()
  })

  it('ignores a second close of a tab that is still being closed', async () => {
    const workspace = new Workspace()
    const kept = workspace.add(new TestTab('Kept'))
    const slow = workspace.add(new TestTab('Slow'))
    const last = workspace.add(new TestTab('Last'))
    let allow!: (allowed: boolean) => void
    const closeAllowed = vi.spyOn(slow, 'closeAllowed')
      .mockImplementation(() => new Promise<boolean>(resolve => { allow = resolve }))
    const first = workspace.close(slow)
    await expect(workspace.close(slow)).resolves.toBe(false)
    allow(true)
    await expect(first).resolves.toBe(true)
    expect(closeAllowed).toHaveBeenCalledOnce()
    expect(workspace.tabs).toEqual([kept, last])
  })

  it('refuses close-all when the warning or one dirty tab refuses it', async () => {
    class RefusingTab extends TestTab {
      constructor(private readonly allowed: boolean) { super('refusing') }
      override async closeAllowed() { return this.allowed }
    }
    const workspace = new Workspace()
    workspace.add(new RefusingTab(false))
    const warning = vi.fn(() => true)
    await expect(workspace.closeAll(warning)).resolves.toBe(false)
    expect(warning).toHaveBeenCalledOnce()
    expect(workspace.tabs).toHaveLength(1)

    const denying = new Workspace()
    denying.add(new TestTab('clean'))
    await expect(denying.closeAll(() => false)).resolves.toBe(false)
    expect(denying.tabs).toHaveLength(1)
    await expect(denying.closeAll(() => true)).resolves.toBe(true)
    expect(denying.tabs).toHaveLength(0)
  })
})

function screen(overrides: Partial<WorkspaceScreenLike> = {}): WorkspaceScreenLike {
  const record = { id: 12, deletable: true }
  return {
    model: { name: 'party.party' },
    attributes: { domain: [] },
    currentView: { id: 11, type: 'form', attributes: {} },
    currentRecord: record,
    selectedRecords: [record],
    viewIndex: 0,
    numberOfViews: 2,
    nextViewType: 'tree',
    localContext: { company: 1 },
    context: {},
    page: { text: '', ids: [], offset: 0, count: 1, hasNext: false, hasPrevious: false, inactive: false, tab: -1, tabCounts: [] },
    position: { position: 1, size: 1, count: 1, id: 12 },
    readonly: false,
    deletable: true,
    modified: false,
    hasPrevious: false,
    hasNext: true,
    searchable: false,
    saveTreeState: vi.fn(async () => {}),
    saveCurrent: vi.fn(async () => true),
    cancelCurrent: vi.fn(async () => {}),
    newRecord: vi.fn(async () => undefined),
    copy: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    navigate: vi.fn(async () => {}),
    switchView: vi.fn(async () => null),
    search: vi.fn(async () => undefined),
    display: vi.fn(async () => {}),
    load: vi.fn(async () => {}),
    selectRecord: vi.fn(async () => true),
    ...overrides,
  }
}

const writableAccess = { get: () => ({ read: true, write: true, create: true, delete: true }) }


function chatFactory() {
  const calls: RpcRequest[] = []
  const transport: RpcTransport = {
    async call(request: RpcRequest): Promise<RpcValue> {
      calls.push(request)
      if (request.method === 'model.ir.chat.channel.get') return []
      if (request.method === 'model.ir.chat.channel.get_followers') return []
      return null
    },
  }
  const registrations: string[] = []
  const bus: ChatBus = {
    listening: true,
    register: channel => registrations.push(channel),
    unregister: vi.fn(),
  }
  const created: RecordChatController[] = []
  const client = new ChatChannelClient(transport, () => 'alice')
  return {
    bus,
    calls,
    created,
    registrations,
    createChat(reference: string) {
      const controller = new RecordChatController(reference, client, bus)
      created.push(controller)
      return controller
    },
  }
}

describe('form workspace tab', () => {
  it('compares upstream identity fields and reuses only first-view equivalent tabs', () => {
    const tab = new FormWorkspaceTab(screen(), {
      model: 'party.party', res_id: 12, domain: [['active', '=', true]] as Domain,
      context_domain: undefined, view_ids: [11, 12], context: { company: 1 },
      search_value: [], tab_domain: [],
    })
    expect(tab.compare({
      model: 'party.party', res_id: 12, domain: [['active', '=', true]] as Domain,
      view_ids: [11, 12], context: { company: 1 }, search_value: [], tab_domain: [],
    })).toBe(true)
    expect(tab.compare({ model: 'party.party', res_id: 13, view_ids: [11, 12], context: { company: 1 } })).toBe(false)
    expect(tab.compare({ model: 'party.party', res_id: 12, view_ids: [12, 11], context: { company: 1 } })).toBe(false)
  })

  it('saves a modified record before close when the user chooses save', async () => {
    const mock = screen({ modified: true })
    const confirmModified = vi.fn(() => 'save' as const)
    const tab = new FormWorkspaceTab(mock, { model: 'party.party' }, { modelAccess: writableAccess, confirmModified })
    await expect(tab.closeAllowed()).resolves.toBe(true)
    expect(confirmModified).toHaveBeenCalledOnce()
    expect(mock.saveTreeState).toHaveBeenCalled()
    expect(mock.saveCurrent).toHaveBeenCalledOnce()
  })

  it('keeps the tab open when the modified-close prompt is cancelled or saving fails', async () => {
    const cancel = new FormWorkspaceTab(screen({ modified: true }), { model: 'party.party' }, {
      modelAccess: writableAccess, confirmModified: () => 'cancel',
    })
    await expect(cancel.closeAllowed()).resolves.toBe(false)

    const failingSave = screen({ modified: true, saveCurrent: vi.fn(async () => false) })
    const failing = new FormWorkspaceTab(failingSave, { model: 'party.party' }, {
      modelAccess: writableAccess, confirmModified: () => 'save',
    })
    await expect(failing.closeAllowed()).resolves.toBe(false)
  })

  it('discards modifications after reload and allows discarding an unsaved negative-id record', async () => {
    const existing = screen({ modified: true })
    const existingTab = new FormWorkspaceTab(existing, { model: 'party.party' }, {
      modelAccess: writableAccess, confirmModified: () => 'discard',
    })
    await expect(existingTab.closeAllowed()).resolves.toBe(true)
    expect(existing.cancelCurrent).toHaveBeenCalledOnce()
    expect(existing.display).toHaveBeenCalledWith(true)

    const draft = { id: -1, deletable: true }
    const negative = screen({
      modified: true,
      currentRecord: draft,
      selectedRecords: [draft],
      position: { position: 1, size: 1, count: 1, id: -1 },
    })
    const negativeTab = new FormWorkspaceTab(negative, { model: 'party.party' }, {
      modelAccess: writableAccess, confirmModified: () => 'discard',
    })
    await expect(negativeTab.closeAllowed()).resolves.toBe(true)
  })

  it('describes the record position, loaded and selected counts in plain language', () => {
    const fake = screen()
    Object.assign(fake, {
      position: { position: 14, size: 80, count: 248, id: 7 },
      selectedRecords: [{ id: 7 }, { id: 8 }],
    })
    const tab = new FormWorkspaceTab(fake, { model: 'party.party' })
    expect(tab.state.status).toBe('14 of 248 · 80 loaded · 2 selected')
    Object.assign(fake, { position: { position: 0, size: 248, count: 248, id: null }, selectedRecords: [] })
    expect(tab.state.status).toBe('248 records')
  })

  it('offers direct view modes and asks about modifications before switching', async () => {
    const fake = screen()
    const switchView = vi.fn(async () => null)
    Object.assign(fake, { numberOfViews: 2, switchView, modified: true })
    const confirmModified = vi.fn(() => 'cancel' as const)
    const tab = new FormWorkspaceTab(fake, { model: 'party.party' }, { confirmModified })
    expect(tab.modified).toBe(true)
    expect(tab.state.views).toEqual([
      { type: 'tree', active: false, disabled: false },
      { type: 'form', active: true, disabled: false },
    ])
    await expect(tab.showView('tree')).rejects.toThrow()
    expect(switchView).not.toHaveBeenCalled()
    Object.assign(fake, { modified: false })
    await tab.showView('tree')
    expect(switchView).toHaveBeenCalledWith({ type: 'tree' })
  })

  it('keeps the view toggle when view ids are given without their types', async () => {
    const two = () => screen({ numberOfViews: 2 })
    const linked = new FormWorkspaceTab(two(), { model: 'party.party', view_ids: [21, 22] })
    expect(linked.state.views).toEqual([])
    const defaults = new FormWorkspaceTab(two(), { model: 'party.party', view_ids: [null, null] })
    expect(defaults.state.views?.map(view => view.type)).toEqual(['tree', 'form'])
    const typed = new FormWorkspaceTab(two(), { model: 'party.party', view_ids: [21, 22], mode: ['graph', 'form'] })
    expect(typed.state.views?.map(view => view.type)).toEqual(['graph', 'form'])
  })

  it('retries the initial list search after a record link search fails', async () => {
    const fake = screen()
    const search = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('Search failed'))
    Object.assign(fake, {
      search,
      switchView: async ({ type = 'tree' }: { type?: 'tree' | 'form' } = {}) => {
        const currentView = { id: type === 'tree' ? 1 : 2, type }
        Object.assign(fake, { currentView, searchable: type === 'tree' })
        return currentView
      },
    })
    const tab = new FormWorkspaceTab(fake, { model: 'party.party', res_id: 12 })

    await expect(tab.showView('tree')).rejects.toThrow('Search failed')
    await tab.showView('form')
    await tab.runCommand('switch_')

    expect(search).toHaveBeenCalledTimes(2)
    expect(fake.currentView?.type).toBe('tree')
  })

  it('counts only the current search page as loaded', async () => {
    const fake = screen()
    Object.assign(fake, {
      page: { ...fake.page, offset: 80 },
      position: { position: 81, size: 160, count: 248, id: 7 },
    })
    const tab = new FormWorkspaceTab(fake, { model: 'party.party' })
    expect(tab.state.status).toBe('81 of 248 · 80 loaded')
    Object.assign(fake, { page: { ...fake.page, offset: 240 }, position: { position: 241, size: 248, count: 248, id: 8 } })
    expect(tab.state.status).toBe('241 of 248 · 8 loaded')
  })

  it('computes toolbar sensitivity and position like the upstream record message', () => {
    const tab = new FormWorkspaceTab(screen(), { model: 'party.party' }, { modelAccess: writableAccess })
    expect(tab.state.status).toBe('1 of 1')
    expect(tab.state.commands).toMatchObject({
      next: true, previous: false, switch_: true, delete_: true,
      print: true, relate: true, email: true, attach: true, action: true,
      new_: true, save: false, copy: true, import: true,
    })
  })

  it('runs toolbar commands through screen operations with access checks', async () => {
    const mock = screen()
    const tab = new FormWorkspaceTab(mock, { model: 'party.party' }, { modelAccess: writableAccess })
    await tab.runCommand('new_')
    expect(mock.newRecord).toHaveBeenCalledOnce()
    await tab.runCommand('copy')
    expect(mock.copy).toHaveBeenCalledOnce()
    await tab.runCommand('next')
    expect(mock.navigate).toHaveBeenCalledWith('next')
    await tab.runCommand('save')
    expect(mock.saveCurrent).toHaveBeenCalledOnce()

    const readonlyAccess = { get: () => ({ read: true, write: false, create: false, delete: false }) }
    const denied = new FormWorkspaceTab(screen(), { model: 'party.party' }, { modelAccess: readonlyAccess })
    await denied.runCommand('copy')
    expect(denied.screen.copy).not.toHaveBeenCalled()
    await expect(denied.runCommand('save')).rejects.toThrow('not writable')
  })

  it('keeps deletion disabled while viewing a revision', async () => {
    const mock = screen({ context: { _datetime: DateTime.fromEpochMilliseconds(1_000) } })
    const confirm = vi.fn(async () => true)
    const tab = new FormWorkspaceTab(mock, { model: 'party.party' }, {
      modelAccess: writableAccess,
      confirm,
    })

    expect(tab.state.commands?.delete_).toBe(false)
    await tab.runCommand('delete_')

    expect(confirm).not.toHaveBeenCalled()
    expect(mock.remove).not.toHaveBeenCalled()
  })

  it('exposes attachment and note resource count badges', async () => {
    const record = {
      id: 12,
      deletable: true,
      model: { name: 'party.party', execute: vi.fn() },
      getContext: () => ({ company: 1 }),
      getResources: vi.fn(async () => ({ attachment_count: 105, note_count: 12, note_unread: 3 }) as RpcValue),
    }
    const mock = screen({ currentRecord: record, selectedRecords: [record] })
    const tab = new FormWorkspaceTab(mock, { model: 'party.party' }, { modelAccess: writableAccess })

    await tab.refreshResources()

    expect(tab.state.badges?.attach).toMatchObject({ text: '99+' })
    expect(tab.state.badges?.note).toMatchObject({ text: '3/+', attention: true })
  })

  it('routes logs, attachments and notes commands to their window ports', async () => {
    const record = {
      id: 12,
      deletable: true,
      model: { name: 'party.party', execute: vi.fn() },
      getContext: () => ({ company: 1 }),
    }
    const mock = screen({ currentRecord: record, selectedRecords: [record] })
    const showLogs = vi.fn()
    const openAttachments = vi.fn()
    const openNotes = vi.fn()
    const tab = new FormWorkspaceTab(mock, { model: 'party.party' }, {
      modelAccess: writableAccess,
      showLogs,
      openAttachments,
      openNotes,
    })

    await tab.runCommand('logs')
    await tab.runCommand('attach')
    await tab.runCommand('note')

    expect(showLogs).toHaveBeenCalledExactlyOnceWith(record, tab)
    expect(openAttachments).toHaveBeenCalledExactlyOnceWith(record, tab)
    expect(openNotes).toHaveBeenCalledExactlyOnceWith(record, tab)
  })

  it('reloads open attachment menu entries when the current record changes', async () => {
    const attachmentRecord = (id: number, name: string) => ({
      id,
      deletable: true,
      model: {
        name: 'party.party',
        execute: async <T = RpcValue>() => null as T,
        session: {
          context: {},
          call: async () => [{ id, rec_name: name, name, type: 'data', link: null }],
        },
      },
      getContext: () => ({}),
    })
    const first = attachmentRecord(12, 'first.pdf')
    const second = attachmentRecord(13, 'second.pdf')
    const mock = screen({ currentRecord: first, selectedRecords: [first] }) as WorkspaceScreenLike & {
      currentRecord: WorkspaceScreenLike['currentRecord']
      subscribe?(listener: () => void): () => void
    }
    const listeners: (() => void)[] = []
    mock.subscribe = listener => {
      listeners.push(listener)
      return () => undefined
    }
    const tab = new FormWorkspaceTab(mock, { model: 'party.party' }, { modelAccess: writableAccess })

    await tab.prepareAttachments()
    expect(tab.attachmentEntries.map(entry => entry.name)).toEqual(['first.pdf'])

    mock.currentRecord = second
    for (const listener of listeners) listener()
    expect(tab.attachmentEntries).toEqual([])
    await vi.waitFor(() => {
      expect(tab.attachmentEntries.map(entry => entry.name)).toEqual(['second.pdf'])
    })
  })

  it('drops URI and text attachments into one attachment window controller', async () => {
    const record = {
      id: 12,
      deletable: true,
      model: { name: 'party.party', execute: vi.fn() },
      getContext: () => ({ company: 1 }),
    }
    const mock = screen({ currentRecord: record, selectedRecords: [record] })
    const controller = {
      addData: vi.fn(async () => undefined),
      addUri: vi.fn(async () => undefined),
      addText: vi.fn(async () => undefined),
    }
    const openAttachments = vi.fn(() => controller as unknown as AttachmentWindowController)
    const tab = new FormWorkspaceTab(mock, { model: 'party.party' }, {
      modelAccess: writableAccess,
      openAttachments,
    })

    await tab.dropAttachments([], ['https://example.test/a\nhttps://example.test/b'], ['plain text'])

    expect(openAttachments).toHaveBeenCalledExactlyOnceWith(record, tab)
    expect(controller.addUri.mock.calls).toEqual([
      ['https://example.test/a'],
      ['https://example.test/b'],
    ])
    expect(controller.addText).toHaveBeenCalledExactlyOnceWith('plain text')
  })

  it('queries and applies a revision through the revision dialog port', async () => {
    const revisionRows = [
      [DateTime.fromEpochMilliseconds(2_000), 12, 'write'],
      [DateTime.fromEpochMilliseconds(1_000), 12, 'create'],
    ]
    const executeCalls: [string, readonly RpcValue[] | undefined, RpcObject | undefined][] = []
    const execute = async <T = RpcValue>(
      method: string,
      params?: readonly RpcValue[],
      context?: RpcObject,
    ): Promise<T> => {
      executeCalls.push([method, params, context])
      return revisionRows as unknown as T
    }
    const record = { id: 12, deletable: true }
    const groupContext: Record<string, RpcValue> = {}
    const mock = screen({
      currentRecord: record,
      selectedRecords: [record],
      model: { name: 'party.party', execute },
      group: {
        _context: groupContext as RpcObject,
        load: vi.fn(),
      },
      clear: vi.fn(),
      searchFilter: vi.fn(async () => []),
    })
    const selectRevision = vi.fn(async () => DateTime.fromEpochMilliseconds(500))
    const tab = new FormWorkspaceTab(mock, { model: 'party.party' }, {
      modelAccess: writableAccess,
      selectRevision,
    })

    await tab.runCommand('revision')

    expect(executeCalls).toEqual([['history_revisions', [[12]], mock.context]])
    expect(selectRevision).toHaveBeenCalledOnce()
    expect((groupContext._datetime as DateTime).valueOf()).toBe(1_000)
    expect(mock.clear).toHaveBeenCalledOnce()
    expect(mock.group?.load).toHaveBeenCalledExactlyOnceWith([12])
  })
})


describe('form workspace record chat', () => {
  it('toggles the chat controller for the current record reference and disposes it', async () => {
    const factory = chatFactory()
    const tab = new FormWorkspaceTab(screen({ currentReference: 'party.party,12' }), { model: 'party.party' }, {
      createChat: factory.createChat,
    })

    await tab.runCommand('chat')
    expect(factory.created).toHaveLength(1)
    expect(tab.chat).toBe(factory.created[0])
    expect(tab.chatReference).toBe('party.party,12')
    expect(factory.registrations).toEqual(['chat:party.party,12'])
    const dispose = vi.spyOn(factory.created[0], 'dispose')

    await tab.runCommand('chat')
    expect(dispose).toHaveBeenCalledOnce()
    expect(tab.chat).toBeNull()
    expect(tab.chatReference).toBeNull()
  })

  it('does not open chat without a positive current reference', async () => {
    const factory = chatFactory()
    const tab = new FormWorkspaceTab(screen({ currentReference: null }), { model: 'party.party' }, {
      createChat: factory.createChat,
    })
    await tab.runCommand('chat')
    expect(tab.chat).toBeNull()
    expect(factory.created).toHaveLength(0)
  })

  it('replaces the open chat when the record changes and disposes it with the tab', async () => {
    let screenChanged: (() => void) | undefined
    const mock = screen({ currentReference: 'party.party,12' })
    Object.assign(mock, {
      subscribe(listener: () => void) {
        screenChanged = listener
        return () => {}
      },
    })
    const factory = chatFactory()
    const tab = new FormWorkspaceTab(mock, { model: 'party.party' }, {
      createChat: factory.createChat,
    })
    await tab.runCommand('chat')
    const firstDispose = vi.spyOn(factory.created[0], 'dispose')

    Object.assign(mock, { currentReference: 'party.party,13' })
    screenChanged?.()
    expect(firstDispose).toHaveBeenCalledOnce()
    expect(factory.created).toHaveLength(2)
    expect(tab.chat).toBe(factory.created[1])
    expect(tab.chatReference).toBe('party.party,13')

    const secondDispose = vi.spyOn(factory.created[1], 'dispose')
    tab.dispose()
    expect(secondDispose).toHaveBeenCalledOnce()
    expect(tab.chat).toBeNull()
  })
})
