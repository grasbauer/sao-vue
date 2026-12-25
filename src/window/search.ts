/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/window.js (Sao.Window.Search); see COPYRIGHT and LICENSE.
import type { DataRecord, SearchOrder } from '../data'
import type { Domain } from '../domain'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { RpcObject } from '../protocol/codec'
import type { ScreenController } from '../screens/controller'

export const searchWindowButtons = ['ok', 'add', 'remove', 'delete'] as const
export type SearchWindowButton = typeof searchWindowButtons[number]
export type SearchWindowSelection = readonly (readonly [id: number, name: string])[]
export type SearchWindowCallback = (value: SearchWindowSelection | null) => void
export type SearchWindowResponse = 'RESPONSE_OK' | 'RESPONSE_APPLY' | 'RESPONSE_ACCEPT' | 'RESPONSE_CANCEL'

export interface SearchWindowOptions {
  readonly title?: string
  readonly breadcrumb?: readonly string[]
  readonly domain?: Domain
  readonly context?: RpcObject
  readonly order?: SearchOrder | null
  readonly selectionMultiple?: boolean
  readonly button?: SearchWindowButton
  readonly allowNew?: boolean
  readonly searchFilter?: string
  readonly locale?: Locale
  readonly openForm?: () => Promise<readonly [id: number, name: string] | null | undefined>
}

export function recordChoice(record: DataRecord): readonly [id: number, name: string] {
  return [record.id, typeof record.values.rec_name === 'string' ? record.values.rec_name : '']
}

export class SearchWindowController {
  readonly locale: Locale
  readonly domain: Domain
  readonly context: RpcObject
  readonly order: SearchOrder | null
  readonly selectionMultiple: boolean
  readonly button: SearchWindowButton
  readonly allowNew: boolean
  destroyed = false
  readonly #listeners = new Set<() => void>()
  readonly #callback: SearchWindowCallback
  #responding = false
  #opened = false

  constructor(
    readonly screen: ScreenController,
    callback: SearchWindowCallback,
    private readonly options: SearchWindowOptions = {},
  ) {
    this.#callback = callback
    this.locale = options.locale ?? english
    this.domain = options.domain ?? []
    this.context = options.context ?? {}
    this.order = options.order ?? null
    this.selectionMultiple = Boolean(options.selectionMultiple)
    this.button = options.button ?? 'ok'
    this.allowNew = Boolean(options.allowNew)
  }

  get title(): string {
    return this.options.title || this.screen.model.name
  }

  get dialogTitle(): string {
    return this.locale.gettext('Search %1', this.title)
  }

  get breadcrumbText(): string {
    return this.options.breadcrumb?.filter(Boolean).join(' › ') ?? ''
  }

  get actionLabel(): string {
    switch (this.button) {
      case 'add': return this.locale.gettext('Add')
      case 'remove': return this.locale.gettext('Remove')
      case 'delete': return this.locale.gettext('Delete')
      default: return this.locale.gettext('OK')
    }
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
  }

  async open(): Promise<void> {
    if (this.#opened) return
    this.#opened = true
    await this.screen.switchView({ type: 'tree', display: false })
    await this.screen.search({ text: this.options.searchFilter })
  }

  async find(text: string): Promise<void> {
    await this.screen.search({ text })
  }

  async response(
    response: SearchWindowResponse,
    selectedRecords: readonly DataRecord[] = this.screen.selectedRecords,
    text = '',
  ): Promise<void> {
    if (this.destroyed || this.#responding) return
    this.#responding = true
    try {
      if (response === 'RESPONSE_APPLY') {
        await this.find(text)
        return
      }
      if (response === 'RESPONSE_ACCEPT') {
        this.destroy()
        const created = await this.options.openForm?.()
        this.#callback(created ? [created] : null)
        return
      }
      if (response === 'RESPONSE_OK') {
        this.#callback(selectedRecords.map(recordChoice))
      } else {
        this.#callback([])
      }
      this.destroy()
    } finally {
      this.#responding = false
    }
  }

  activate(selectedRecords: readonly DataRecord[] = this.screen.selectedRecords): void {
    void this.response('RESPONSE_OK', selectedRecords)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.#changed()
  }
}
