/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/window.js (Sao.Window.Form); see COPYRIGHT and LICENSE.
import type { DataRecord } from '../data'
import { DomainParser } from '../domain'
import type { SearchFields } from '../domain'
import { formatDateTime, localeDateFormat } from '../core/values/temporal-format'
import { DateTime } from '../core/values/temporal'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { RpcObject } from '../protocol/codec'
import type { ScreenController } from '../screens/controller'
import type { ModelAccessProvider } from '../services/metadata'
import type { ViewType } from '../views/schema'
import { applicationError, ellipsize } from './common'
import { InfoBar } from './InfoBar'

export type FormWindowResponse = 'RESPONSE_OK' | 'RESPONSE_ACCEPT' | 'RESPONSE_CANCEL'
export type FormWindowCallback = (result: boolean) => void

export interface FormWindowViewAdapter {
  readonly fields?: readonly string[]
  commit?(): void | Promise<void>
  display?(): void | Promise<void>
  focus?(newRecord?: boolean, resetView?: boolean): void | Promise<void>
  preValidate?(): boolean | Promise<boolean>
}

export interface FormWindowOptions {
  readonly title?: string | Promise<string>
  readonly breadcrumb?: readonly string[]
  readonly viewType?: Extract<ViewType, 'form' | 'tree'>
  readonly new?: boolean
  readonly defaults?: RpcObject | null
  readonly saveCurrent?: boolean
  readonly saveBeforeClose?: boolean
  readonly many?: number
  readonly canCreateAnother?: () => boolean
  readonly domain?: unknown
  readonly context?: RpcObject | null
  readonly access?: ModelAccessProvider
  readonly locale?: Locale
  readonly modelName?: string
  readonly modelHistory?: { includes(model: string): boolean }
  readonly restoreViewType?: ViewType | null
  readonly onDestroy?: () => void
  readonly onError?: (error: unknown) => string | void | Promise<string | void>
  readonly openSearch?: (
    initialFilter: string,
    context: RpcObject | null,
    domain: unknown,
  ) => Promise<readonly (readonly [id: number, name: string])[]>
}

interface ScreenPreValidation {
  readonly pre_validate?: unknown
}

function screenFields(record: DataRecord): SearchFields {
  return Object.fromEntries(Object.entries(record.model.fields).map(([name, field]) => [name, {
    ...field.description,
    string: typeof field.description.string === 'string' ? field.description.string : name,
  }]))
}

function sameDomainish(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function invalidMessage(record: DataRecord, locale: Locale = english): string {
  const parser = new DomainParser(screenFields(record), record.getContext(), { locale })
  const messages: string[] = []
  for (const name of Object.keys(record.invalidFields()).sort()) {
    const invalid = record.invalidFields()[name]
    const label = typeof record.model.fields[name]?.description.string === 'string'
      ? String(record.model.fields[name].description.string)
      : name
    if (invalid === 'required' || sameDomainish(invalid, [[name, '!=', null]])) {
      messages.push(locale.gettext('"%1" is required.', label))
    } else if (invalid === 'domain') {
      messages.push(locale.gettext('"%1" is not valid according to its domain.', label))
    } else if (invalid === 'children') {
      messages.push(locale.gettext('The values of "%1" are not valid.', label))
    } else if (Array.isArray(invalid) && parser.stringable(invalid)) {
      messages.push(parser.string(invalid))
    } else {
      messages.push(locale.gettext('"%1" is invalid.', label))
    }
  }
  return messages.join('\n')
}

export class FormWindowController {
  readonly infoBar = new InfoBar()
  readonly locale: Locale
  readonly viewType: Extract<ViewType, 'form' | 'tree'>
  readonly saveCurrent: boolean
  readonly domain: unknown
  readonly context: RpcObject | null
  readonly access?: ModelAccessProvider
  title = ''
  many: number
  destroyed = false
  readonly #listeners = new Set<() => void>()
  readonly #callback?: FormWindowCallback
  readonly #initialValue: Readonly<Record<string, unknown>> | null = null
  readonly #restoreViewType: ViewType | null
  #responding = false
  #opened = false

  constructor(
    readonly screen: ScreenController,
    callback?: FormWindowCallback,
    private readonly options: FormWindowOptions = {},
  ) {
    this.#callback = callback
    this.locale = options.locale ?? english
    this.viewType = options.viewType ?? 'form'
    this.saveCurrent = Boolean(options.saveCurrent)
    this.many = options.many ?? 0
    this.domain = options.domain ?? null
    this.context = options.context ?? null
    this.access = options.access
    this.#restoreViewType = options.restoreViewType === undefined
      ? screen.currentView?.type ?? null
      : options.restoreViewType

    if (!options.new) {
      const record = screen.currentRecord
      if (record) {
        const initial = record.getOnChangeValue()
        const parent = record.group.parent
        if (parent && Object.hasOwn(record.model.fields, record.group.parentName)) {
          initial[record.group.parentName] = record.model.fields[record.group.parentName].getEval(record)
        }
        this.#initialValue = initial
      }
    }
    this.#setTitle(typeof options.title === 'string' ? options.title : '')
    if (options.title instanceof Promise) {
      void options.title.then(title => this.#setTitle(title))
    }
  }

  get breadcrumbText(): string {
    return this.options.breadcrumb?.filter(Boolean).join(' › ') ?? ''
  }

  get isNew(): boolean {
    return Boolean(this.options.new)
  }

  get modelName(): string {
    return this.options.modelName ?? this.screen.model.name
  }

  get readonly(): boolean {
    return this.screen.group.readonly
  }

  get positionLabel(): string {
    const { position, size } = this.screen.position
    const selected = this.screen.selectedRecords.length
    let name = '_'
    if (position) {
      name = ` ${Array.isArray(position) ? position.join('.') : position}`
      if (selected > 1) name += `#${selected}`
    }
    return `${name}/${size}`
  }

  get acceptLabel(): string {
    if (this.saveCurrent && !this.readonly) return this.locale.gettext('Save')
    if (this.readonly || this.viewType === 'tree') return this.locale.gettext('Close')
    return this.isNew ? this.locale.gettext('Add') : this.locale.gettext('Apply changes')
  }

  get cancelLabel(): string {
    return this.isNew ? this.locale.gettext('Delete') : this.locale.gettext('Discard changes')
  }

  get acceptManyLabel(): string {
    return this.saveCurrent && !this.readonly ? this.locale.gettext('Save and New') : this.locale.gettext('Add and New')
  }

  get canAddAndNew(): boolean {
    return this.isNew && this.viewType === 'form' && this.many !== 0 &&
      !this.screen.readonly && this.screen.creatable && Boolean(this.screen.currentRecord) &&
      (!this.access || Boolean(this.access.get(this.screen.model.name)?.create)) &&
      (this.options.canCreateAnother?.() ?? true)
  }

  get hasSearchPort(): boolean {
    return Boolean(this.options.openSearch)
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
  }

  protected notifyChanged(): void {
    this.#changed()
  }

  #setTitle(title: string): void {
    this.title = title || this.modelName

    const screenContext = this.screen.context as RpcObject
    const revision = screenContext._datetime
    if (revision && this.options.modelHistory?.includes(this.screen.model.name)) {
      let value: DateTime | null = null
      if (revision instanceof DateTime) value = revision
      else if (typeof revision === 'object' && revision !== null) {
        const values = revision as Record<string, number>
        value = DateTime.fromUTC({
          year: values.year,
          month: values.month - 1,
          day: values.day,
          hour: values.hour,
          minute: values.minute,
          second: values.second,
          millisecond: (values.microsecond ?? 0) / 1000,
        })
      }
      if (value) {
        const datePattern = typeof screenContext.date_format === 'string'
          ? screenContext.date_format
          : localeDateFormat(this.screen.model.session.locale) ?? '%x'
        const suffix = ` @ ${formatDateTime(`${datePattern} %H:%M:%S.%f`, value, this.locale.language)}`
        this.title = `${ellipsize(this.title, Math.max(1, 80 - suffix.length), this.locale)}${suffix}`
      }
    }
    this.#changed()
  }

  async open(): Promise<void> {
    if (this.#opened) return
    this.#opened = true
    const view = await this.screen.switchView({ type: this.viewType, display: false })
    if (view?.type !== this.viewType) {
      this.destroy()
      return
    }
    if (this.options.new) {
      await this.screen.newRecord(this.options.defaults ?? null, false)
    }
  }

  async validate(adapter: FormWindowViewAdapter = {}): Promise<boolean> {
    await adapter.commit?.()
    const record = this.screen.currentRecord
    if (!record) return true
    if (!record.validate(adapter.fields ?? null)) {
      await this.redisplay(adapter)
      return false
    }
    const preValidate = (this.screen.attributes as ScreenPreValidation).pre_validate
    if (preValidate) return record.preValidate()
    if (adapter.preValidate) return adapter.preValidate()
    return true
  }

  async redisplay(adapter: FormWindowViewAdapter = {}): Promise<void> {
    if (adapter.display) await adapter.display()
    else await this.screen.display()
    if (adapter.focus) await adapter.focus(false, false)
    else await this.screen.focus()
  }

  async #saveOrValidate(adapter: FormWindowViewAdapter): Promise<boolean> {
    const record = this.screen.currentRecord
    const valid = await this.validate(adapter)
    if (!valid) {
      this.infoBar.add(record ? invalidMessage(record, this.locale) : this.locale.gettext('Invalid record'), 'danger')
      return false
    }
    if (this.saveCurrent || this.options.saveBeforeClose) return this.screen.saveCurrent()
    this.infoBar.clear()
    return true
  }

  async response(response: FormWindowResponse, adapter: FormWindowViewAdapter = {}): Promise<boolean> {
    if (this.destroyed || this.#responding) return false
    if (response === 'RESPONSE_ACCEPT' && !this.canAddAndNew) return false
    this.#responding = true
    try {
      await adapter.commit?.()
      if (response === 'RESPONSE_ACCEPT' && !this.canAddAndNew) return false
      const readonly = this.screen.group.readonly
      if ((response === 'RESPONSE_OK' || response === 'RESPONSE_ACCEPT') && !readonly && this.screen.currentRecord) {
        try {
          if (!await this.#saveOrValidate(adapter)) {
            await this.redisplay(adapter)
            return false
          }
          if (response === 'RESPONSE_ACCEPT') {
            if (this.canAddAndNew && await this.screen.newRecord()) {
              if (this.many > 0) this.many -= 1
              this.#changed()
              await this.redisplay(adapter)
            }
            return false
          }
        } catch (error) {
          await this.#handleError(error, adapter)
          return false
        }
        this.finish(true)
        return true
      }

      if (response === 'RESPONSE_CANCEL' && !readonly && this.screen.currentRecord) {
        const record = this.screen.currentRecord
        const added = record.modifiedFields.id
        try {
          if (record.id < 0 || this.saveCurrent) {
            await this.screen.cancelCurrent(this.#initialValue ?? undefined)
          } else if (record.modified) {
            record.cancel()
            await record.reload()
            await this.screen.display()
          }
          if (added) record.modifiedFields.id = added
        } catch (error) {
          await this.#handleError(error, adapter)
          return false
        }
        this.finish(false)
        return true
      }

      this.finish(response !== 'RESPONSE_CANCEL' && !readonly)
      return true
    } finally {
      this.#responding = false
    }
  }

  async #handleError(error: unknown, adapter: FormWindowViewAdapter): Promise<void> {
    const custom = await this.options.onError?.(error)
    const message = typeof custom === 'string' && custom ? custom : applicationError(error, this.locale).title
    this.infoBar.refresh('error')
    this.infoBar.add(message, 'danger', 'error')
    await this.redisplay(adapter).catch(() => undefined)
  }

  finish(result: boolean): void {
    if (this.destroyed) return
    this.#callback?.(result)
    this.destroy()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    if (this.#restoreViewType && this.#restoreViewType !== this.viewType) {
      void this.screen.switchView({ type: this.#restoreViewType, display: false }).catch(() => undefined)
    }
    this.options.onDestroy?.()
    this.#changed()
  }

  async previous(): Promise<void> {
    if (await this.validate()) await this.screen.navigate('previous')
  }

  async next(): Promise<void> {
    if (await this.validate()) await this.screen.navigate('next')
  }

  async switchView(): Promise<void> {
    await this.screen.switchView()
  }

  async newRecord(): Promise<void> {
    await this.screen.newRecord()
    if (this.many > 0) this.many -= 1
    this.#changed()
  }

  async add(initialFilter = ''): Promise<void> {
    if (!this.options.openSearch) return
    const result = await this.options.openSearch(initialFilter, this.context, this.domain)
    if (!result.length) return
    this.screen.group.load(result.map(([id]) => id), true)
    await this.screen.display(true)
  }

  async remove(unlink = false): Promise<void> {
    await this.screen.remove(false, unlink, false)
  }

  unremove(): void {
    this.screen.unremove()
  }
}
