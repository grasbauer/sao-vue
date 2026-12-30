/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import type { ViewType } from '../views/schema'
import { decodeLegacyPath } from './route'
import { FormWorkspaceTab } from './tabs'
import type { Workspace } from './tabs'

interface SavedWorkspace {
  readonly version: 1
  readonly tabs: string[]
  readonly activeIndex: number
}

export function isWorkspaceListView(type: ViewType | undefined): boolean {
  return type === 'tree' || type === 'list-form'
}

export class WorkspacePersistence {
  readonly #key: string

  constructor(database: string, userId: number) {
    this.#key = `sao_workspace_tabs_${encodeURIComponent(database)}_${userId}`
  }

  #read(): SavedWorkspace | null {
    try {
      const raw = globalThis.localStorage.getItem(this.#key)
      if (raw === null) return null
      const saved: Partial<SavedWorkspace> | null = JSON.parse(raw)
      return saved?.version === 1 && Array.isArray(saved.tabs)
        && saved.tabs.every(path => typeof path === 'string')
        && Number.isInteger(saved.activeIndex)
        ? saved as SavedWorkspace : null
    } catch {
      return null
    }
  }

  save(workspace: Workspace): void {
    try {
      const tabs: string[] = []
      let activeIndex = -1
      for (const tab of workspace.tabs) {
        if (!(tab instanceof FormWorkspaceTab)) continue
        const type = tab.currentViewType
        const id = tab.screen.currentRecord?.id
        if (type === 'form' ? id === undefined || id < 0 : !isWorkspaceListView(type)) continue
        const path = tab.url
        if (decodeLegacyPath(path)?.type !== 'model') continue
        if (tab === workspace.current) activeIndex = tabs.length
        tabs.push(path)
      }
      if (tabs.length) {
        const saved: SavedWorkspace = { version: 1, tabs, activeIndex }
        globalThis.localStorage.setItem(this.#key, JSON.stringify(saved))
      } else {
        globalThis.localStorage.removeItem(this.#key)
      }
    } catch {
      // Workspace navigation is available even if storage is not.
    }
  }

  async restore(workspace: Workspace, isActive = () => true): Promise<number> {
    const saved = this.#read()
    if (!saved) return 0
    const restored = new Map<number, FormWorkspaceTab>()
    for (const [index, path] of saved.tabs.entries()) {
      if (!isActive()) return 0
      try {
        const link = decodeLegacyPath(path)
        if (link?.type !== 'model' || (link.resId !== undefined
          && (!Number.isSafeInteger(link.resId) || link.resId < 0))) continue
        const tab = await workspace.create(link.attributes, { restoring: true })
        if (tab instanceof FormWorkspaceTab) restored.set(index, tab)
      } catch {
        // A saved model, view or record may no longer be available.
      }
    }
    if (!isActive()) return 0
    workspace.select(restored.get(saved.activeIndex) ?? [...restored.values()].at(-1) ?? workspace.current)
    this.save(workspace)
    return restored.size
  }
}
