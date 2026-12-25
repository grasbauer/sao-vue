/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Icon lookup and conversion ported from Sao.common.IconFactory in sao/src/common.js.
import type { RpcObject, RpcValue } from '../protocol/codec'
import { iconUrl } from './assets'
import type { IconName } from './assets'

export interface IconSession {
  call(request: { method: string; params?: readonly RpcValue[]; context?: RpcObject }): Promise<RpcValue>
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function objectUrl(svg: string): string {
  const blob = new Blob([svg], { type: 'image/svg+xml' })
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob)
  }
  return `data:image/svg+xml;base64,${btoa(svg)}`
}

export class IconFactory {
  readonly batchSize = 10
  #name2id: Record<string, number> | null = null
  readonly #icons = new Map<string, Promise<string | null>>()

  constructor(
    private readonly session: IconSession,
    private readonly send: typeof fetch | undefined = globalThis.fetch?.bind(globalThis),
  ) {}

  async loadIcons(refresh = false): Promise<Record<string, number>> {
    if (this.#name2id && !refresh) return this.#name2id
    let result: RpcValue
    try {
      result = await this.session.call({ method: 'model.ir.ui.icon.list_icons', params: [], context: {} })
    } catch {
      result = []
    }
    const name2id: Record<string, number> = {}
    if (Array.isArray(result)) {
      for (const item of result) {
        if (Array.isArray(item) && typeof item[0] === 'number' && typeof item[1] === 'string') {
          name2id[item[1]] = item[0]
        }
      }
    }
    this.#name2id = name2id
    return name2id
  }

  #convert(data: string): string {
    try {
      const xml = new DOMParser().parseFromString(data, 'image/svg+xml')
      xml.documentElement.setAttribute('fill', '#3f3f46')
      return objectUrl(new XMLSerializer().serializeToString(xml))
    } catch {
      return objectUrl(data)
    }
  }

  async #local(name: IconName): Promise<string | null> {
    const path = iconUrl(name)
    if (!path || !this.send) return null
    try {
      const response = await this.send(path)
      const type = response.headers.get('Content-Type') ?? ''
      if (!response.ok || !type.includes('image/svg')) {
        await response.body?.cancel()
        return null
      }
      return this.#convert(await response.text())
    } catch {
      return null
    }
  }

  async #remote(name: IconName): Promise<string | null> {
    let name2id = await this.loadIcons()
    if (!(name in name2id)) {
      name2id = await this.loadIcons(true)
      if (!(name in name2id)) return null
    }
    const entries = Object.entries(name2id)
    const index = entries.findIndex(([, iconId]) => iconId === name2id[name])
    const half = Math.floor(this.batchSize / 2)
    const ids = entries.slice(Math.max(0, index - half), index + Math.max(1, half)).map(([, iconId]) => iconId)
    try {
      const result = await this.session.call({
        method: 'model.ir.ui.icon.read',
        params: [ids, ['name', 'icon']],
        context: {},
      })
      if (!Array.isArray(result)) return null
      let target: string | null = null
      for (const row of result) {
        const icon = object(row)
        if (!icon || typeof icon.name !== 'string' || typeof icon.icon !== 'string') continue
        const url = this.#convert(icon.icon)
        this.#icons.set(icon.name, Promise.resolve(url))
        if (icon.name === name) target = url
      }
      return target
    } catch {
      return null
    }
  }

  getIconUrl(name: string | null | undefined): Promise<string | null> {
    if (!name || !/^tryton-[a-z-]+$/.test(name)) return Promise.resolve(null)
    const iconName = name as IconName
    let pending = this.#icons.get(iconName)
    if (!pending) {
      pending = this.#local(iconName).then(local => local ?? this.#remote(iconName))
      this.#icons.set(iconName, pending)
    }
    return pending
  }

  clear(): void {
    for (const pending of this.#icons.values()) {
      void pending.then(url => {
        if (url?.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
      })
    }
    this.#icons.clear()
    this.#name2id = null
  }
}
