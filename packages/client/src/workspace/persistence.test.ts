// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ViewType } from '../views/schema'
import { WizardWorkspaceTab } from '../wizards/tab'
import type { WizardFormController } from '../wizards/wizard'
import { BoardWorkspaceTab } from './board-tab'
import { WorkspacePersistence } from './persistence'
import type { WorkspaceTabAttributes } from './route'
import { FormWorkspaceTab, Workspace } from './tabs'
import type { WorkspaceScreenLike } from './tabs'

const database = 'demo shop'
const userId = 12
const key = 'sao_workspace_tabs_demo%20shop_12'
const list = 'model/party.party'
const record = 'model/product.product/4'

function formTab(
  path: string,
  type: ViewType = 'tree',
  id?: number,
  attributes: WorkspaceTabAttributes = {},
) {
  const screen = {
    model: { name: attributes.model ?? 'party.party' },
    currentView: { type },
    currentRecord: id === undefined ? null : { id },
    page: { ids: [] },
  } as unknown as WorkspaceScreenLike
  return new class extends FormWorkspaceTab {
    override get url() { return path }
  }(screen, attributes)
}

function targetWorkspace() {
  const factory = vi.fn((attributes: WorkspaceTabAttributes) => {
    if (attributes.model === 'test.missing') throw new Error('Model no longer exists')
    const id = typeof attributes.res_id === 'number' ? attributes.res_id : undefined
    const path = `model/${attributes.model}${id === undefined ? '' : `/${id}`}`
    return formTab(path, id === undefined ? 'tree' : 'form', id, attributes)
  })
  return { workspace: new Workspace(factory), factory }
}

function seed(tabs: string[], activeIndex: number) {
  localStorage.setItem(key, JSON.stringify({ version: 1, tabs, activeIndex }))
}

describe('workspace persistence', () => {
  beforeEach(() => localStorage.clear())

  it('scopes saved tabs by database and user', async () => {
    const workspace = new Workspace()
    workspace.add(formTab(list))
    new WorkspacePersistence(database, userId).save(workspace)
    const target = targetWorkspace().workspace
    await expect(new WorkspacePersistence(database, 42).restore(target)).resolves.toBe(0)
    await expect(new WorkspacePersistence('other shop', userId).restore(target)).resolves.toBe(0)
    await expect(new WorkspacePersistence(database, userId).restore(target)).resolves.toBe(1)
  })

  it('saves only lists and saved record links and clears an empty workspace', async () => {
    const workspace = new Workspace()
    const persistence = new WorkspacePersistence(database, userId)
    workspace.add(formTab(list))
    const active = workspace.add(formTab(record, 'form', 4))
    workspace.add(formTab('model/party.party', 'form', -1))
    workspace.add(formTab('model/party.party', 'form'))
    workspace.add(formTab('model/party.party', 'graph'))
    workspace.add(formTab(''))
    workspace.add(formTab('wizard/test.wizard'))
    workspace.add(new WizardWorkspaceTab({ name: 'Wizard' } as WizardFormController))
    const board = new BoardWorkspaceTab({ name: 'Board' }, {
      session: { context: {}, call: async () => ({ arch: '<board/>' }) },
    })
    workspace.add(board)
    await board.ready
    workspace.select(active)
    persistence.save(workspace)
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ version: 1, tabs: [list, record], activeIndex: 1 })
    persistence.save(new Workspace())
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('restores model tabs in order and selects the saved active tab', async () => {
    seed([list, record], 0)
    const { workspace, factory } = targetWorkspace()
    await expect(new WorkspacePersistence(database, userId).restore(workspace)).resolves.toBe(2)
    expect(workspace.tabs.map(tab => tab.url)).toEqual([list, record])
    expect(workspace.current?.url).toBe(list)
    expect(factory).toHaveBeenNthCalledWith(2,
      expect.objectContaining({ model: 'product.product', res_id: 4 }), { restoring: true })
  })

  it('drops invalid paths and failed openings without losing the remaining tabs', async () => {
    seed([list, 'wizard/test.wizard', 'model/test.missing', 'model/party.party;bad=%E0%A4', record], 2)
    const { workspace, factory } = targetWorkspace()
    await expect(new WorkspacePersistence(database, userId).restore(workspace)).resolves.toBe(2)
    expect(factory).toHaveBeenCalledTimes(3)
    expect(workspace.tabs.map(tab => tab.url)).toEqual([list, record])
    expect(workspace.current?.url).toBe(record)
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ version: 1, tabs: [list, record], activeIndex: 1 })
  })

  it('ignores malformed and unavailable storage', async () => {
    const persistence = new WorkspacePersistence(database, userId)
    const { workspace, factory } = targetWorkspace()
    for (const value of ['{', '{"version":2,"tabs":[],"activeIndex":0}', '{"version":1,"tabs":[42],"activeIndex":0}']) {
      localStorage.setItem(key, value)
      await expect(persistence.restore(workspace)).resolves.toBe(0)
    }
    const storage = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Unavailable') })
    try {
      await expect(persistence.restore(workspace)).resolves.toBe(0)
      expect(factory).not.toHaveBeenCalled()
    } finally {
      storage.mockRestore()
    }
  })
})
