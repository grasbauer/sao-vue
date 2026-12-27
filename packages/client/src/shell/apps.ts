/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import type { ModelAccessRights, RpcTransport } from '@sao-vue/sdk'

export interface SidebarAppModelPermission {
  readonly model: string
  readonly read?: boolean
  readonly write?: boolean
  readonly create?: boolean
  readonly delete?: boolean
}

export interface SidebarAppPermissions {
  /** Numeric Tryton group ids; every listed group is required. Administrators pass group gates. */
  readonly groups?: readonly number[]
  /** Model operations set to true are required before the entry is shown. */
  readonly models?: readonly SidebarAppModelPermission[]
}

export interface SidebarAppEntry {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly icon?: string
  readonly permissions?: SidebarAppPermissions
  open(): unknown | Promise<unknown>
}

export class SidebarAppRegistry {
  #entries: readonly SidebarAppEntry[] = []
  readonly #listeners = new Set<() => void>()

  get entries(): readonly SidebarAppEntry[] {
    return this.#entries
  }

  register(entry: SidebarAppEntry): () => void {
    if (!entry.id.trim()) throw new Error('A sidebar app requires an id')
    if (!entry.name.trim()) throw new Error(`Sidebar app ${entry.id} requires a name`)
    if (typeof entry.open !== 'function') throw new Error(`Sidebar app ${entry.id} requires an open handler`)
    if (this.#entries.some(item => item.id === entry.id)) {
      throw new Error(`Sidebar app ${entry.id} is already registered`)
    }
    this.#entries = [...this.#entries, entry]
    this.#notify()
    let registered = true
    return () => {
      if (!registered) return
      registered = false
      this.#entries = this.#entries.filter(item => item !== entry)
      this.#notify()
    }
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #notify(): void {
    for (const listener of this.#listeners) listener()
  }
}

export const defaultSidebarAppRegistry = new SidebarAppRegistry()

export interface SidebarAppAccessLoader {
  load(model: string): Promise<ModelAccessRights | undefined>
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

export function createSidebarAppAccessLoader(transport: RpcTransport): SidebarAppAccessLoader {
  const rights = new Map<string, ModelAccessRights>()
  let models: Promise<readonly string[]> | undefined

  function loadModels(): Promise<readonly string[]> {
    models ??= transport.call({ method: 'model.ir.model.list_models', params: [] }).then(
      result => Array.isArray(result) ? result.filter((model): model is string => typeof model === 'string') : [],
      error => {
        models = undefined
        throw error
      },
    )
    return models
  }

  return {
    async load(model) {
      const cached = rights.get(model)
      if (cached) return cached
      if (!(await loadModels()).includes(model)) return undefined
      const result = await transport.call({
        method: 'model.ir.model.access.get_access',
        params: [[model]],
      })
      const entry = objectValue(objectValue(result)?.[model])
      if (!entry) return undefined
      const access = {
        read: Boolean(entry.read),
        write: Boolean(entry.write),
        create: Boolean(entry.create),
        delete: Boolean(entry.delete),
      }
      rights.set(model, access)
      return access
    },
  }
}

const accessOperations = ['read', 'write', 'create', 'delete'] as const

function groupIds(value: unknown): ReadonlySet<number> {
  if (!Array.isArray(value)) return new Set()
  return new Set(value.filter((id): id is number => Number.isSafeInteger(id)))
}

export async function filterPermittedSidebarApps(
  entries: readonly SidebarAppEntry[],
  options: {
    readonly groups: unknown
    readonly administrator?: unknown
    readonly access: SidebarAppAccessLoader
  },
): Promise<readonly SidebarAppEntry[]> {
  const activeGroups = groupIds(options.groups)
  const permitted: SidebarAppEntry[] = []
  for (const entry of entries) {
    const requirements = entry.permissions
    if (options.administrator !== true
      && requirements?.groups?.some(group => !activeGroups.has(group))) continue
    let allowed = true
    for (const model of requirements?.models ?? []) {
      let rights: ModelAccessRights | undefined
      try {
        rights = await options.access.load(model.model)
      } catch {
        rights = undefined
      }
      if (accessOperations.some(operation => model[operation] && !rights?.[operation])) {
        allowed = false
        break
      }
    }
    if (allowed) permitted.push(entry)
  }
  return permitted
}
