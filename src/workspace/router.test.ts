// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceRouter, workspaceDeepLinkOpen } from './router'
import { Workspace, WorkspaceTab } from './tabs'
import { workspaceHash } from './route'

class LinkedTab extends WorkspaceTab {
  constructor(name: string, private readonly path: string, attributes = {}) {
    super(attributes)
    this.setName(`Module / ${name}`)
  }
  override get url() { return this.path }
}

function dispatchHashChange(window: Window) {
  window.dispatchEvent(new Event('hashchange'))
}

describe('workspace router', () => {
  afterEach(() => {
    window.location.hash = ''
    document.title = ''
  })

  it('writes database-qualified deep links and restores existing tabs from browser history', () => {
    const workspace = new Workspace()
    const first = workspace.add(new LinkedTab('Parties', 'model/party.party'))
    const second = workspace.add(new LinkedTab('Products', 'model/product.product'))
    const open = vi.fn()
    const router = new WorkspaceRouter(workspace, {
      window, database: () => 'demo database', open, title: 'Tryton',
    })
    router.start()
    workspace.select(first)
    router.syncCurrent()
    expect(window.location.hash).toBe('#demo%20database/model/party.party')
    expect(document.title).toBe('Parties - Tryton')

    workspace.select(second)
    router.syncCurrent()
    expect(window.location.hash).toBe('#demo%20database/model/product.product')
    window.location.hash = workspaceHash('demo database', 'model/party.party')
    dispatchHashChange(window)
    expect(workspace.current).toBe(first)
    expect(open).not.toHaveBeenCalled()
    router.dispose()
  })

  it('synchronizes selection changes, tab URL changes and the empty workspace automatically', async () => {
    const workspace = new Workspace()
    const router = new WorkspaceRouter(workspace, { window, database: () => 'demo', open: vi.fn() })
    router.start()
    const first = workspace.add(new LinkedTab('Parties', 'model/party.party'))
    expect(window.location.hash).toBe('#demo/model/party.party')
    const second = workspace.add(new LinkedTab('Products', 'model/product.product'))
    expect(window.location.hash).toBe('#demo/model/product.product')

    Object.defineProperty(first, 'url', { get: () => 'model/party.party/8' })
    workspace.select(first)
    first.changed()
    expect(window.location.hash).toBe('#demo/model/party.party/8')

    await workspace.close(first)
    expect(window.location.hash).toBe('#demo/model/product.product')
    await workspace.close(second)
    expect(window.location.hash).toBe('#demo')
    expect(document.title).toBe('Tryton')
    router.dispose()
  })

  it('opens a deep link already present when the router starts', () => {
    window.location.hash = '#demo/model/party.party/7'
    const workspace = new Workspace()
    const open = vi.fn()
    const router = new WorkspaceRouter(workspace, { window, database: () => 'demo', open })
    router.start()
    expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      type: 'model', model: 'party.party', resId: 7,
    }))
    router.dispose()
  })

  it('opens unknown deep links through the legacy route codec', () => {
    const workspace = new Workspace()
    const open = vi.fn()
    const router = new WorkspaceRouter(workspace, {
      window, database: () => 'demo', open,
    })
    router.start()
    window.location.hash = '#demo/model/party.party/7;views=%5B4%5D'
    dispatchHashChange(window)
    expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      type: 'model', model: 'party.party', resId: 7,
      attributes: expect.objectContaining({ res_id: 7, mode: ['form', 'tree'], view_ids: [4] }),
    }))
    router.dispose()
  })

  it('opens model deep links in the workspace and delegates other link types', async () => {
    const workspace = new Workspace(attributes => new LinkedTab(String(attributes.name ?? attributes.model), `model/${String(attributes.model)}`, attributes))
    const openWizard = vi.fn()
    const openReport = vi.fn()
    const openExternal = vi.fn()
    const open = workspaceDeepLinkOpen(workspace, { openWizard, openReport, openExternal })
    await expect(open({
      type: 'model', model: 'party.party', resId: 7,
      attributes: { model: 'party.party', res_id: 7, name: 'Parties' },
    })).resolves.toBe(true)
    expect(workspace.tabs).toHaveLength(1)
    expect(workspace.tabs[0].attributes.res_id).toBe(7)

    const wizard = { type: 'wizard', action: 'party.erase', data: {}, directPrint: false, name: '', window: false, context: {} } as const
    const report = { type: 'report', name: 'party.label', data: {}, directPrint: false, context: {} } as const
    await expect(open(wizard)).resolves.toBe(true)
    await expect(open(report)).resolves.toBe(true)
    await expect(open({ type: 'url', url: 'https://example.test/record' })).resolves.toBe(true)
    expect(openWizard).toHaveBeenCalledWith(wizard)
    expect(openReport).toHaveBeenCalledWith(report)
    expect(openExternal).toHaveBeenCalledWith('https://example.test/record')
  })

  it('restores the current tab URL when history moves back to the bare database hash', () => {
    const workspace = new Workspace()
    const tab = workspace.add(new LinkedTab('Parties', 'model/party.party'))
    const router = new WorkspaceRouter(workspace, { window, database: () => 'demo', open: vi.fn() })
    router.start()
    workspace.select(tab)
    router.syncCurrent()
    window.location.hash = '#demo'
    dispatchHashChange(window)
    expect(window.location.hash).toBe('#demo/model/party.party')
    router.dispose()
  })

  it('ignores hashes for another database and malformed percent escapes', () => {
    const workspace = new Workspace()
    workspace.add(new LinkedTab('Parties', 'model/party.party'))
    const open = vi.fn()
    const router = new WorkspaceRouter(workspace, { window, database: () => 'demo', open })
    router.start()
    window.location.hash = '#other/model/party.party'
    dispatchHashChange(window)
    window.location.hash = '#demo/model/%E0%A4%A'
    expect(() => dispatchHashChange(window)).not.toThrow()
    expect(open).not.toHaveBeenCalled()
    router.dispose()
  })
})
