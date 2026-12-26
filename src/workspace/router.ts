/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/sao.js set_url and hashchange dispatch.
import { decodeLegacyPath, splitWorkspaceHash, workspaceHash } from './route'
import type { WorkspaceDeepLink } from './route'
import type { Workspace } from './tabs'

export interface WorkspaceDeepLinkOpenPorts {
  readonly window?: Pick<Window, 'open'>
  openWizard?(link: Extract<WorkspaceDeepLink, { type: 'wizard' }>): void | Promise<void>
  openReport?(link: Extract<WorkspaceDeepLink, { type: 'report' }>): void | Promise<void>
  openExternal?(url: string): void | Promise<void>
}

export function workspaceDeepLinkOpen(
  workspace: Pick<Workspace, 'create'>,
  ports: WorkspaceDeepLinkOpenPorts = {},
): (link: WorkspaceDeepLink) => Promise<boolean> {
  return async link => {
    switch (link.type) {
      case 'model':
        return await workspace.create(link.attributes) !== null
      case 'wizard':
        if (!ports.openWizard) return false
        await ports.openWizard(link)
        return true
      case 'report':
        if (!ports.openReport) return false
        await ports.openReport(link)
        return true
      case 'url':
        if (ports.openExternal) await ports.openExternal(link.url)
        else ports.window?.open(link.url, '_blank', 'noreferrer,noopener')
        return true
    }
  }
}

export interface WorkspaceRouterPorts {
  readonly window: Window
  readonly title?: string
  open(link: WorkspaceDeepLink): void | Promise<void>
  database(): string | undefined
}

export class WorkspaceRouter {
  #listening = false
  #changing = false
  #restoringHash: string | undefined
  #unsubscribeWorkspace?: () => void

  constructor(private readonly workspace: Workspace, private readonly ports: WorkspaceRouterPorts) {}

  get window(): Window { return this.ports.window }

  start(restoreSelection = false): void {
    if (this.#listening) return
    this.#listening = true
    this.#unsubscribeWorkspace = this.workspace.subscribe(() => this.syncCurrent())
    this.window.addEventListener('hashchange', this.onHashChange)
    const { location, history } = this.window
    if (restoreSelection && !splitWorkspaceHash(location.hash)?.path) this.syncCurrent()
    else this.#navigate(restoreSelection && history.state?.saoWorkspaceHash === location.hash)
  }

  dispose(): void {
    if (!this.#listening) return
    this.#listening = false
    this.#unsubscribeWorkspace?.()
    this.#unsubscribeWorkspace = undefined
    this.window.removeEventListener('hashchange', this.onHashChange)
  }

  setTitle(name?: string): void {
    const title = [name, this.ports.title ?? 'Tryton'].filter(Boolean).join(' - ')
    this.window.document.title = title
  }

  setUrl(path = '', name?: string): void {
    const database = this.ports.database()
    if (database) {
      const hash = workspaceHash(database, path)
      if (this.window.location.hash !== hash) {
        this.#changing = true
        try {
          this.window.location.hash = hash
        } finally {
          this.#changing = false
        }
      }
      const { history } = this.window
      if (history.state?.saoWorkspaceHash !== hash) {
        history.replaceState({ ...history.state, saoWorkspaceHash: hash }, '')
      }
    }
    this.setTitle(name)
  }

  syncCurrent(): void {
    if (this.#restoringHash === this.window.location.hash) return
    const tab = this.workspace.current
    this.setUrl(tab?.url ?? '', tab?.nameShort)
  }

  readonly onHashChange = (): void => { this.#navigate() }

  #navigate(restoring = false): void {
    if (this.#changing) return
    const hash = this.window.location.hash
    if (hash === this.#restoringHash) return
    const database = this.ports.database()
    if (!database) return
    const split = splitWorkspaceHash(hash)
    if (!split || split.database !== database) return
    const url = split.path
    const current = this.workspace.current
    if (!url) {
      if (current) this.setUrl(current.url, current.name)
      return
    }

    let decoded: string
    try {
      decoded = decodeURIComponent(url)
    } catch {
      return
    }
    const matches = (path: string) => {
      try {
        return decodeURIComponent(path) === decoded
      } catch {
        return path === decoded
      }
    }
    const link = restoring ? decodeLegacyPath(url) : null
    const restoreListLink = restoring && link?.type === 'model' && link.resId === undefined
    if (!restoring || restoreListLink) {
      if (current && matches(current.url)) {
        this.setTitle(current.nameShort)
        return
      }
      for (const tab of this.workspace.tabs) {
        if (matches(tab.url)) {
          this.workspace.select(tab)
          this.setTitle(tab.nameShort)
          return
        }
      }
    }
    if (restoreListLink) {
      this.#restoringHash = hash
      void this.workspace.create(link.attributes, { restoring: true })
        .catch(() => null)
        .finally(() => {
          this.#restoringHash = undefined
          if (this.#listening && this.window.location.hash === hash) this.syncCurrent()
        })
    } else if (restoring) this.syncCurrent()
    else {
      const target = decodeLegacyPath(url)
      if (target) void this.ports.open(target)
    }
  }
}
