/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/common.js; see COPYRIGHT and LICENSE.
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcTransport } from '../protocol/transport'

export interface ModelAccessRights {
  readonly read: boolean
  readonly write: boolean
  readonly create: boolean
  readonly delete: boolean
}

export interface ModelAccessProvider {
  get(model: string): ModelAccessRights | undefined
}

const FALLBACK_ACCESS: ModelAccessRights = {
  read: true,
  write: false,
  create: false,
  delete: false,
}

function isRpcObject(value: RpcValue): value is RpcObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype
}

function toStringArray(value: RpcValue): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function parseAccessRights(value: RpcValue): ModelAccessRights | undefined {
  if (!isRpcObject(value)) return undefined
  return {
    read: Boolean(value.read),
    write: Boolean(value.write),
    create: Boolean(value.create),
    delete: Boolean(value.delete),
  }
}

export class ModelAccess implements ModelAccessProvider {
  readonly batchSize: number
  #models: string[] = []
  #access = new Map<string, ModelAccessRights>()
  #loadingModels: Promise<readonly string[]> | null = null

  constructor(private readonly transport: RpcTransport, batchSize = 100) {
    this.batchSize = batchSize
  }

  get models(): readonly string[] {
    return this.#models
  }

  get(model: string): ModelAccessRights | undefined {
    return this.#access.get(model)
  }

  set(model: string, rights: ModelAccessRights): void {
    this.#access.set(model, { ...rights })
  }

  clear(): void {
    this.#models = []
    this.#access.clear()
  }

  async loadModels(refresh = false): Promise<readonly string[]> {
    if (this.#loadingModels) return this.#loadingModels
    // Access is preloaded asynchronously in this port, so refreshing the model
    // list must not drop rights already used by open screens.
    if (refresh) {
      this.#access.clear()
    }
    const loading = (async () => {
      try {
        const result = await this.transport.call({
          method: 'model.ir.model.list_models',
          params: [],
        })
        this.#models = toStringArray(result)
      } catch {
        // Matches Sao.common.ModelAccess.load_models: swallow RPC failure and keep previous list.
      }
      return this.#models
    })()
    this.#loadingModels = loading
    try {
      return await loading
    } finally {
      if (this.#loadingModels === loading) this.#loadingModels = null
    }
  }

  async load(model: string): Promise<ModelAccessRights> {
    const cached = this.#access.get(model)
    if (cached !== undefined) return cached

    let idx = this.#models.indexOf(model)
    if (idx < 0) {
      await this.loadModels(false)
      idx = this.#models.indexOf(model)
    }
    const half = Math.floor(this.batchSize / 2)
    const toLoad = idx >= 0
      ? this.#models.slice(Math.max(0, idx - half), idx + Math.max(1, half))
      : [model]

    try {
      const result = await this.transport.call({
        method: 'model.ir.model.access.get_access',
        params: [toLoad],
      })
      if (isRpcObject(result)) {
        for (const [name, entry] of Object.entries(result)) {
          const parsed = parseAccessRights(entry)
          if (parsed) this.#access.set(name, parsed)
        }
      }
    } catch {
      this.#access.set(model, { ...FALLBACK_ACCESS })
    }

    const resolved = this.#access.get(model)
    if (resolved !== undefined) return resolved
    const fallback = { ...FALLBACK_ACCESS }
    this.#access.set(model, fallback)
    return fallback
  }
}

export class ModelHistory {
  #models: string[] = []

  constructor(private readonly transport: RpcTransport) {}

  async loadHistory(): Promise<readonly string[]> {
    this.#models = []
    const result = await this.transport.call({
      method: 'model.ir.model.list_history',
      params: [],
    })
    this.#models = toStringArray(result)
    return this.#models
  }

  includes(model: string): boolean {
    return this.#models.includes(model)
  }

  clear(): void {
    this.#models = []
  }
}

export class ModelName {
  #names = new Map<string, string>()

  constructor(private readonly transport: RpcTransport) {}

  async loadNames(): Promise<Readonly<Record<string, string>>> {
    const result = await this.transport.call({
      method: 'model.ir.model.get_names',
      params: [],
    })
    this.#names.clear()
    if (isRpcObject(result)) {
      for (const [model, label] of Object.entries(result)) {
        if (typeof label === 'string') this.#names.set(model, label)
      }
    }
    return Object.fromEntries(this.#names)
  }

  get(model: string): string {
    return this.#names.get(model) ?? ''
  }

  clear(): void {
    this.#names.clear()
  }
}

export class ModelNotification {
  #depends: Map<string, readonly string[]> | null = null

  constructor(private readonly transport: RpcTransport) {}

  get loaded(): boolean {
    return this.#depends !== null
  }

  async loadNames(): Promise<Readonly<Record<string, readonly string[]>>> {
    const result = await this.transport.call({
      method: 'model.ir.model.get_notification',
      params: [],
    })
    const map = new Map<string, readonly string[]>()
    if (isRpcObject(result)) {
      for (const [model, fields] of Object.entries(result)) {
        map.set(model, toStringArray(fields))
      }
    }
    this.#depends = map
    return Object.fromEntries(map)
  }

  get(model: string): readonly string[] {
    return this.#depends?.get(model) ?? []
  }

  clear(): void {
    this.#depends = null
  }
}

export class ModelChat {
  #models: Set<string> | null = null
  #loading?: Promise<readonly string[]>

  constructor(private readonly transport: RpcTransport) {}

  async loadNames(): Promise<readonly string[]> {
    if (this.#models) return [...this.#models]
    this.#loading ??= this.transport.call({
      method: 'model.ir.chat.channel.get_models',
      params: [],
    }).then(result => {
      const models = new Set<string>()
      if (Array.isArray(result)) {
        for (const entry of result) {
          if (Array.isArray(entry) && typeof entry[0] === 'string') {
            models.add(entry[0])
          } else if (typeof entry === 'string') {
            models.add(entry)
          }
        }
      }
      this.#models = models
      return [...models]
    }).finally(() => { this.#loading = undefined })
    return this.#loading
  }

  hasOwn(model: string): boolean {
    return this.#models?.has(model) ?? false
  }

  clear(): void {
    this.#models = null
  }
}
