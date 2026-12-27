/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/tab.js workspace tab lifecycle and record toolbar behavior.
import { viewToolbarGet } from '../actions/tab'
import type { ModelToolbars, ToolbarScreenLike } from '../actions/tab'
import type { ActionValue } from '../actions/action'
import { compareArrays } from '@sao-vue/sdk'
import type { Domain } from '@sao-vue/sdk'
import type { DataRecord, DataSession } from '@sao-vue/sdk'
import type { RecordChatController } from '../features/chat/controller'
import { readFileData } from '@sao-vue/sdk'
import {
  listRecordAttachments,
  openAttachment,
  uploadAttachments as uploadRecordAttachments,
} from '../features/resources/attachments'
import type { AttachmentWindowController } from '../features/resources/windows'
import type { AttachmentMenuEntry } from '../features/resources/attachments'
import { attachmentBadge, noteBadge, parseResourceCounts } from '../features/resources/counts'
import {
  applyScreenRevision,
  initialRevisionForDialog,
  queryScreenRevisions,
  revisionSuffix,
} from '../features/resources/revision'
import type { RevisionEntry, RevisionScreenLike } from '../features/resources/revision'
import type { RpcObject, RpcValue } from '@sao-vue/sdk'
import type { SearchInput, SearchPage } from '../search/controller'
import type { ModelAccessProvider, ModelChat } from '@sao-vue/sdk'
import { humanize } from '@sao-vue/sdk'
import type { DateTime } from '@sao-vue/sdk'
import { localeDateFormat } from '@sao-vue/sdk'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import { ellipsize } from '../window/common'
import { InfoBar } from '../window/InfoBar'
import type { ViewId, ViewType } from '../views/schema'
import { encodeModelPath, rotateViewIds } from './route'
import type { WorkspaceTabAttributes } from './route'

let counter = 0

export type WorkspaceCommandId =
  | 'switch_'
  | 'previous'
  | 'next'
  | 'search'
  | 'new_'
  | 'save'
  | 'reload'
  | 'copy'
  | 'delete_'
  | 'logs'
  | 'revision'
  | 'attach'
  | 'note'
  | 'chat'
  | 'action'
  | 'relate'
  | 'print'
  | 'email'
  | 'export'
  | 'import'
  | 'close'

export interface WorkspaceToolbarItem {
  readonly id: WorkspaceCommandId | null
  readonly icon?: string
  readonly label?: string
  readonly tooltip?: string
  readonly dropdown?: boolean
}

export function workspaceToolbarItems(gettext: (message: string) => string = message => message,
  { history = false, chat = false }: { history?: boolean; chat?: boolean } = {},
): readonly (WorkspaceToolbarItem | null)[] {
  return [
    { id: 'switch_', icon: 'tryton-switch', label: gettext('Switch'), tooltip: gettext('Switch view') },
    { id: 'previous', icon: 'tryton-back', label: gettext('Previous'), tooltip: gettext('Previous Record') },
    { id: 'next', icon: 'tryton-forward', label: gettext('Next'), tooltip: gettext('Next Record') },
    { id: 'search', icon: 'tryton-search', label: gettext('Search') },
    null,
    { id: 'new_', icon: 'tryton-create', label: gettext('New'), tooltip: gettext('Create a new record') },
    { id: 'save', icon: 'tryton-save', label: gettext('Save'), tooltip: gettext('Save this record') },
    { id: 'reload', icon: 'tryton-refresh', label: gettext('Reload/Undo'), tooltip: gettext('Reload') },
    { id: 'copy', icon: 'tryton-copy', label: gettext('Duplicate') },
    { id: 'delete_', icon: 'tryton-delete', label: gettext('Delete...') },
    null,
    { id: 'logs', icon: 'tryton-log', label: gettext('View Logs...') },
    history ? { id: 'revision', icon: 'tryton-history', label: gettext('Show revisions...') } : null,
    null,
    { id: 'attach', icon: 'tryton-attach', label: gettext('Attachments...'), tooltip: gettext('Add an attachment to the record'), dropdown: true },
    { id: 'note', icon: 'tryton-note', label: gettext('Notes...'), tooltip: gettext('Add a note to the record') },
    chat ? { id: 'chat', icon: 'tryton-chat', label: gettext('Chat'), tooltip: gettext('Chat on the record') } : null,
    { id: 'action', icon: 'tryton-launch', label: gettext('Actions...') },
    null,
    { id: 'relate', icon: 'tryton-link', label: gettext('Relate...') },
    { id: 'print', icon: 'tryton-print', label: gettext('Print...') },
    { id: 'email', icon: 'tryton-email', label: gettext('Email...'), tooltip: gettext('Send an email using the record') },
    null,
    { id: 'export', icon: 'tryton-export', label: gettext('Export...') },
    { id: 'import', icon: 'tryton-import', label: gettext('Import...') },
    null,
    { id: 'close', icon: 'tryton-close', label: gettext('Close Tab') },
  ]
}

function compareValues(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) return compareArrays(left, right)
  return left === right
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
}

export interface WorkspaceCommandBadge {
  readonly text: string
  readonly title: string
  readonly attention: boolean
}

export interface WorkspaceViewMode {
  readonly type: ViewType
  readonly active: boolean
  readonly disabled: boolean
}

export interface WorkspaceTabState {
  readonly status?: string
  readonly views?: readonly WorkspaceViewMode[]
  readonly commands?: Readonly<Partial<Record<WorkspaceCommandId, boolean>>>
  readonly badges?: Readonly<Partial<Record<WorkspaceCommandId, WorkspaceCommandBadge>>>
}

export class WorkspaceTab {
  readonly id = `tab-${counter++}`
  readonly attributes: WorkspaceTabAttributes
  scrollTop = 0
  #name = ''
  readonly #listeners = new Set<() => void>()

  constructor(attributes: WorkspaceTabAttributes = {}) {
    this.attributes = { ...attributes }
  }

  get name(): string { return this.#name }
  get nameShort(): string { return this.#name.split(' / ').pop() ?? '' }
  get nameLong(): string { return this.#name }
  get url(): string { return '' }
  get currentViewType(): ViewType { return 'form' }
  get state(): WorkspaceTabState { return {} }
  get modified(): boolean { return false }

  setName(name: string): void {
    this.#name = name
    this.changed()
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  changed(): void {
    for (const listener of this.#listeners) listener()
  }

  get chatEnabled(): boolean {
    return false
  }

  get historyEnabled(): boolean {
    return false
  }

  compare(_attributes: WorkspaceTabAttributes): boolean {
    void _attributes
    return false
  }

  async closeAllowed(): Promise<boolean> {
    return true
  }

  async runCommand(id: WorkspaceCommandId): Promise<void> {
    void id
  }

  dispose(): void {
    this.#listeners.clear()
  }
}

interface WorkspaceCreateOptions {
  readonly restoring?: boolean
}

export type WorkspaceTabFactory = (
  attributes: WorkspaceTabAttributes,
  options: WorkspaceCreateOptions,
) => WorkspaceTab | Promise<WorkspaceTab>

export class Workspace {
  readonly #tabs: WorkspaceTab[] = []
  readonly #listeners = new Set<() => void>()
  readonly #tabSubscriptions = new Map<WorkspaceTab, () => void>()
  readonly #closing = new Set<WorkspaceTab>()
  #current: WorkspaceTab | null = null

  constructor(private readonly factory?: WorkspaceTabFactory) {}

  get tabs(): readonly WorkspaceTab[] { return this.#tabs }
  get current(): WorkspaceTab | null { return this.#current }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  changed(): void {
    for (const listener of this.#listeners) listener()
  }

  add(tab: WorkspaceTab): WorkspaceTab {
    if (!this.#tabs.includes(tab)) {
      this.#tabs.push(tab)
      this.#tabSubscriptions.set(tab, tab.subscribe(() => this.changed()))
    }
    this.select(tab)
    return tab
  }

  async create(attributes: WorkspaceTabAttributes, options: WorkspaceCreateOptions = {}): Promise<WorkspaceTab | null> {
    const input = { ...attributes, context: attributes.context ?? {} }
    if (!options.restoring) {
      for (const tab of this.#tabs) {
        if (tab.compare(input)) {
          this.select(tab)
          return tab
        }
      }
    }
    if (!this.factory) return null
    return this.add(await this.factory(input, options))
  }

  select(tab: WorkspaceTab | null): void {
    if (tab && !this.#tabs.includes(tab)) return
    if (this.#current === tab) return
    this.#current = tab
    this.changed()
  }

  indexOf(tab: WorkspaceTab): number {
    return this.#tabs.indexOf(tab)
  }

  async close(tab = this.#current): Promise<boolean> {
    if (!tab || !this.#tabs.includes(tab) || this.#closing.has(tab)) return false
    this.select(tab)
    this.#closing.add(tab)
    try {
      if (!await tab.closeAllowed()) return false
    } finally {
      this.#closing.delete(tab)
    }
    const index = this.#tabs.indexOf(tab)
    this.#tabs.splice(index, 1)
    this.#tabSubscriptions.get(tab)?.()
    this.#tabSubscriptions.delete(tab)
    tab.dispose()
    if (this.#current === tab) {
      const next = this.#tabs[index] ?? this.#tabs[index - 1] ?? null
      this.#current = null
      this.select(next)
    }
    this.changed()
    return true
  }

  async closeCurrent(): Promise<boolean> {
    return this.close(this.#current)
  }

  async closeAll(warning?: () => boolean | Promise<boolean>): Promise<boolean> {
    if (warning && this.#tabs.length && !await warning()) return false
    while (this.#tabs.length) {
      const tab = this.#tabs[0]
      if (!await this.close(tab)) return false
    }
    return true
  }

  reorder(ids: readonly string[]): void {
    const rank = new Map(ids.map((id, index) => [id, index]))
    this.#tabs.sort((left, right) =>
      (rank.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(right.id) ?? Number.MAX_SAFE_INTEGER))
    this.changed()
  }

  move(direction: 1 | -1): void {
    if (!this.#current || !this.#tabs.length) return
    const index = this.#tabs.indexOf(this.#current)
    const next = this.#tabs[(index + direction + this.#tabs.length) % this.#tabs.length]
    this.select(next)
  }

  previousTab(): void { this.move(-1) }
  nextTab(): void { this.move(1) }
}


export interface WorkspaceRecordLike {
  readonly id: number
  readonly model?: {
    readonly name: string
    readonly session?: unknown
    execute?<T = RpcValue>(method: string, params?: readonly RpcValue[], context?: RpcObject): Promise<T>
  }
  getContext?(): RpcObject
  getResources?(reload?: boolean): Promise<RpcValue | null>
}

export interface WorkspaceScreenLike {
  readonly model: {
    readonly name: string
    readonly session?: DataSession
    execute?<T = RpcValue>(method: string, params?: readonly RpcValue[], context?: RpcObject): Promise<T>
  }
  readonly attributes?: { readonly domain?: Domain }
  readonly group?: {
    _context: RpcObject
    get?(id: number): WorkspaceRecordLike | undefined
    load(ids: readonly number[]): unknown
  }
  readonly currentView: { readonly id: ViewId; readonly type: ViewType; readonly attributes?: Readonly<Record<string, unknown>> } | null
  readonly currentRecord: WorkspaceRecordLike | null
  readonly currentReference?: string | null
  readonly selectedRecords: readonly { id: number; readonly deletable?: boolean }[]
  readonly viewIndex: number
  readonly numberOfViews: number
  readonly nextViewType?: ViewType
  readonly localContext: RpcObject
  readonly context: RpcObject
  readonly page: SearchPage
  readonly limit?: number | null
  readonly position: {
    readonly position: number | readonly number[]
    readonly size: number
    readonly count: number
    readonly id: number | null
  }
  readonly readonly: boolean
  readonly deletable: boolean
  readonly modified: boolean
  readonly hasPrevious: boolean
  readonly hasNext: boolean
  readonly searchable: boolean
  saveTreeState(store?: boolean): Promise<void>
  saveCurrent(): Promise<boolean>
  cancelCurrent(): Promise<void>
  newRecord(): Promise<unknown>
  copy(): Promise<void>
  remove(destroy?: boolean, unlink?: boolean, force?: boolean): Promise<void>
  navigate(direction: 'next' | 'previous'): Promise<void>
  switchView(options?: unknown): Promise<unknown>
  search(input?: SearchInput): Promise<SearchPage | undefined>
  display(setCursor?: boolean): Promise<void>
  clear?(): void
  searchFilter?(text: string): Promise<unknown>
  load(ids: readonly number[]): Promise<void>
  selectRecord(record: unknown): Promise<boolean> | boolean
  clientAction?(action: string): Promise<void>
}

export type ModifiedChoice = 'save' | 'discard' | 'cancel'
export type ModifiedResult = 'clean' | 'saved' | 'discarded' | 'discarded-new'

class WorkspaceCommandError extends Error {}

export interface FormTabPorts {
  readonly modelAccess?: ModelAccessProvider
  readonly locale?: Locale
  confirmModified?(message: string): ModifiedChoice | Promise<ModifiedChoice>
  confirm?(message: string): boolean | Promise<boolean>
  info?(message: string, kind?: 'info' | 'danger'): void
  command?(id: WorkspaceCommandId, tab: FormWorkspaceTab): void | Promise<void>
  refreshResources?(reload?: boolean): void | Promise<void>
  countTabDomain?(force?: boolean): void | Promise<void>
  invalidMessage?(): string
  readonly modelChat?: Pick<ModelChat, 'hasOwn'>
  readonly modelHistory?: { includes(model: string): boolean }
  createChat?(reference: string, tab: FormWorkspaceTab): RecordChatController
  openAttachments?(record: DataRecord, tab: FormWorkspaceTab): AttachmentWindowController | void
  openNotes?(record: DataRecord, tab: FormWorkspaceTab): void
  showLogs?(record: DataRecord, tab: FormWorkspaceTab): void
  selectRevision?(
    revisions: readonly RevisionEntry[],
    current: DateTime | null,
    tab: FormWorkspaceTab,
  ): Promise<DateTime | null>
  executeToolbarAction?(tab: FormWorkspaceTab, action: ActionValue): void | Promise<void>
  executeToolbarExport?(tab: FormWorkspaceTab, template: ActionValue): void | Promise<void>
}

export class FormWorkspaceTab extends WorkspaceTab {
  actionRunning = false
  readonly infoBar = new InfoBar()
  readonly #unsubscribeScreen?: () => void
  #chat: RecordChatController | null = null
  #chatReference: string | null = null
  #resources: RpcValue | null = null
  #resourceGeneration = 0
  #attachmentEntries: readonly AttachmentMenuEntry[] = []
  #attachmentGeneration = 0
  #attachmentsRequested = false
  #needsListSearch: boolean
  #toolbarCacheVersion = 0

  constructor(
    readonly screen: WorkspaceScreenLike,
    attributes: WorkspaceTabAttributes,
    private readonly ports: FormTabPorts = {},
  ) {
    super(attributes)
    this.#needsListSearch = typeof attributes.res_id === 'number' && attributes.res_id >= 0
      && screen.currentView?.type === 'form' && screen.currentRecord?.id === attributes.res_id
      && !screen.page.ids.includes(attributes.res_id)
    this.#unsubscribeScreen = (screen as { subscribe?(listener: () => void): () => void }).subscribe?.(() => {
      this.syncChat()
      void this.refreshResources()
      if (this.#attachmentsRequested) void this.prepareAttachments()
      else this.#attachmentEntries = []
      this.changed()
    })
    this.setName(attributes.name || attributes.model || screen.model.name)
    void this.refreshResources()
  }

  override get chatEnabled(): boolean {
    return this.ports.modelChat?.hasOwn(this.screen.model.name) ?? false
  }

  override get historyEnabled(): boolean {
    return this.ports.modelHistory?.includes(this.screen.model.name) ?? false
  }

  override get modified(): boolean {
    return this.screen.modified
  }

  get attachmentEntries(): readonly AttachmentMenuEntry[] {
    return this.#attachmentEntries
  }

  get toolbarCacheVersion(): number {
    return this.#toolbarCacheVersion
  }

  clearToolbarCache(): void {
    this.#toolbarCacheVersion += 1
    this.changed()
  }

  override get nameLong(): string {
    return this.withRevisionSuffix(super.nameLong)
  }

  override get nameShort(): string {
    return this.withRevisionSuffix(super.nameShort)
  }

  private withRevisionSuffix(name: string): string {
    const context = this.screen.context
    const suffix = revisionSuffix(
      context._datetime,
      typeof context.date_format === 'string'
        ? context.date_format
        : localeDateFormat(this.screen.model.session?.locale) ?? '%x',
      this.locale.language,
    )
    return suffix ? `${ellipsize(name, Math.max(1, 80 - suffix.length), this.locale)}${suffix}` : name
  }

  private resourceRecord(): DataRecord | null {
    const record = this.screen.currentRecord
    if (!record || record.id < 0 || !record.model?.execute || typeof record.getContext !== 'function') return null
    return record as unknown as DataRecord
  }

  async refreshResources(reload = false): Promise<void> {
    const generation = ++this.#resourceGeneration
    const record = this.screen.currentRecord
    if (!record || typeof record.getResources !== 'function') {
      this.#resources = null
      return
    }
    try {
      const resources = await record.getResources(reload)
      if (generation === this.#resourceGeneration) {
        this.#resources = resources
        this.changed()
      }
    } catch {
      if (generation === this.#resourceGeneration) this.#resources = null
    }
  }

  async prepareAttachments(): Promise<readonly AttachmentMenuEntry[]> {
    const generation = ++this.#attachmentGeneration
    this.#attachmentsRequested = true
    this.#attachmentEntries = []
    this.changed()
    const record = this.resourceRecord()
    const entries = await listRecordAttachments(record)
    if (generation === this.#attachmentGeneration) {
      this.#attachmentEntries = entries
      this.changed()
    }
    return entries
  }

  async openAttachmentEntry(entry: AttachmentMenuEntry): Promise<boolean> {
    const record = this.resourceRecord()
    return record ? openAttachment(record, entry) : false
  }

  async toolbarActions(): Promise<ModelToolbars> {
    return viewToolbarGet(this.screen as unknown as ToolbarScreenLike)
  }

  async executeToolbarAction(action: ActionValue): Promise<void> {
    await this.modifiedSave()
    await this.ports.executeToolbarAction?.(this, action)
  }

  async executeToolbarExport(template: ActionValue): Promise<void> {
    await this.modifiedSave()
    await this.ports.executeToolbarExport?.(this, template)
  }

  async uploadAttachments(files: readonly File[]): Promise<number[]> {
    return this.dropAttachments(files, [], [])
  }

  async dropAttachments(
    files: readonly File[],
    uris: readonly string[],
    texts: readonly string[],
  ): Promise<number[]> {
    const record = this.resourceRecord()
    if (!record || !this.access()?.write || (!files.length && !uris.length && !texts.length)) return []
    const controller = this.ports.openAttachments?.(record, this)
    if (controller) {
      for (const file of files) {
        await controller.addData(await readFileData(file), file.name)
      }
      for (const value of uris) {
        for (const uri of value.split(/\r?\n/).filter(Boolean)) {
          await controller.addUri(uri)
        }
      }
      for (const text of texts) {
        await controller.addText(text)
      }
      return []
    }
    const ids = files.length ? await uploadRecordAttachments(record, files) : []
    await this.refreshResources(true)
    return ids
  }

  async showRevision(): Promise<void> {
    if (!this.ports.selectRevision || !this.screen.model.execute) return
    if (!this.screen.group || !this.screen.clear || !this.screen.searchFilter) return
    const currentId = this.screen.currentRecord?.id ?? null
    await this.modifiedSave()
    const revisionScreen = this.screen as unknown as RevisionScreenLike
    const revisions = await queryScreenRevisions(revisionScreen)
    const selected = await this.ports.selectRevision(
      revisions,
      initialRevisionForDialog(this.screen.context),
      this,
    )
    if (await applyScreenRevision(revisionScreen, revisions, selected, currentId)) {
      this.changed()
    }
  }

  get chat(): RecordChatController | null {
    return this.#chat
  }

  get chatReference(): string | null {
    return this.#chatReference
  }

  override dispose(): void {
    this.#chat?.dispose()
    this.#chat = null
    this.#chatReference = null
    this.#unsubscribeScreen?.()
    super.dispose()
  }

  private currentChatReference(): string | null {
    if (this.screen.currentReference !== undefined) return this.screen.currentReference
    const record = this.screen.currentRecord
    return record && record.id > 0 ? `${this.screen.model.name},${record.id}` : null
  }

  private syncChat(): void {
    if (!this.#chat) return
    const reference = this.currentChatReference()
    if (!reference || !this.ports.createChat) {
      this.closeChat()
    } else if (reference !== this.#chatReference) {
      this.#chat.dispose()
      this.#chatReference = reference
      this.#chat = this.ports.createChat(reference, this)
    }
  }

  closeChat(): void {
    if (!this.#chat) return
    this.#chat.dispose()
    this.#chat = null
    this.#chatReference = null
    this.changed()
  }

  toggleChat(): void {
    if (this.#chat) {
      this.closeChat()
      return
    }
    const reference = this.currentChatReference()
    if (!reference || !this.ports.createChat) return
    this.#chatReference = reference
    this.#chat = this.ports.createChat(reference, this)
    this.changed()
  }

  override get url(): string {
    const routed = (this.screen as { getUrl?(name?: string): string }).getUrl?.(this.name)
    if (routed) return routed
    const currentView = this.screen.currentView
    const loadedIds = this.viewIds
    const rotated = currentView && (currentView.type !== 'form' || (this.screen.currentRecord?.id ?? -1) >= 0)
      ? rotateViewIds(loadedIds, currentView.id)
      : loadedIds
    return encodeModelPath({
      model: this.screen.model.name,
      domain: this.screen.attributes?.domain ?? (this.attributes.domain as Domain | undefined),
      contextDomain: this.attributes.context_domain,
      context: this.screen.localContext,
      contextModel: this.attributes.context_model,
      name: this.name,
      viewIds: rotated,
      viewType: currentView?.type,
      recordId: this.screen.currentRecord?.id ?? null,
      tabDomain: this.attributes.tab_domain as RpcValue,
      searchValue: this.searchValue,
    })
  }

  override get currentViewType(): ViewType {
    return this.screen.currentView?.type ?? 'form'
  }

  get viewIds(): readonly ViewId[] {
    const pending = this.attributes.view_ids ?? []
    const current = this.screen.currentView?.id
    return current !== null && current !== undefined && !pending.includes(current)
      ? [current, ...pending]
      : pending
  }

  get searchValue(): RpcValue {
    if (this.attributes.search_value) return this.attributes.search_value
    try {
      const parser = (this.screen as { parser?: { parse(text: string): RpcValue } }).parser
      return this.screen.searchable && parser ? parser.parse(this.screen.page.text) : []
    } catch {
      return []
    }
  }

  override compare(attributes: WorkspaceTabAttributes): boolean {
    if (!attributes) return false
    return this.screen.viewIndex <= 0
      && this.screen.model.name === attributes.model
      && this.attributes.res_id === attributes.res_id
      && compareValues(this.attributes.domain ?? [], attributes.domain ?? [])
      && compareValues(this.attributes.context_domain ?? [], attributes.context_domain ?? [])
      && compareValues(this.attributes.view_ids ?? [], attributes.view_ids ?? [])
      && (Boolean(attributes.view_ids) || compareValues(this.attributes.mode ?? ['tree', 'form'], attributes.mode ?? ['tree', 'form']))
      && sameJson(this.screen.localContext, attributes.context ?? {})
      && compareValues(this.attributes.search_value ?? [], attributes.search_value ?? [])
      && sameJson(this.attributes.tab_domain, attributes.tab_domain)
  }

  protected access() {
    return this.ports.modelAccess?.get(this.screen.model.name)
  }

  protected get locale(): Locale {
    return this.ports.locale ?? english
  }

  protected reportInfo(message: string, kind: 'info' | 'danger'): void {
    this.infoBar.add(message, kind)
    this.ports.info?.(message, kind)
  }

  async modifiedSave(): Promise<ModifiedResult> {
    await this.screen.saveTreeState()
    if (!this.screen.modified) return 'clean'
    const choice = await this.ports.confirmModified?.(
      this.locale.gettext('This record has been modified\ndo you want to save it?')) ?? 'cancel'
    switch (choice) {
      case 'save':
        await this.save(false)
        return 'saved'
      case 'discard': {
        const recordId = this.screen.currentRecord?.id ?? null
        await this.reload(false)
        if (recordId !== null) {
          if (recordId < 0) return 'discarded-new'
          if (this.screen.currentRecord && recordId !== this.screen.currentRecord.id) {
            throw new WorkspaceCommandError('Record selection changed while discarding')
          }
        }
        return 'discarded'
      }
      default:
        throw new WorkspaceCommandError('Modified record close cancelled')
    }
  }

  override async closeAllowed(): Promise<boolean> {
    try {
      await this.modifiedSave()
      return true
    } catch {
      return false
    }
  }

  async save(storeTreeState = true): Promise<void> {
    if (storeTreeState) await this.screen.saveTreeState()
    const access = this.access()
    if (this.screen.readonly || !(access?.write || access?.create)) {
      throw new WorkspaceCommandError('Record is not writable')
    }
    if (!await this.screen.saveCurrent()) {
      this.reportInfo(this.ports.invalidMessage?.() ?? this.locale.gettext('Invalid record'), 'danger')
      throw new WorkspaceCommandError('Record is invalid')
    }
    this.reportInfo(this.locale.gettext('Record saved.'), 'info')
    await this.ports.countTabDomain?.(true)
    this.changed()
  }

  async reload(testModified = true): Promise<void> {
    if (testModified) await this.modifiedSave()
    else await this.screen.saveTreeState(false)
    await this.screen.cancelCurrent()
    const recordId = this.screen.currentRecord?.id ?? null
    if (this.screen.currentView?.type !== 'form') {
      await this.screen.search({ text: this.screen.page.text })
      const record = recordId === null ? undefined
        : this.screen.selectedRecords.find(item => item.id === recordId) ?? this.screen.group?.get?.(recordId)
      if (record) await this.screen.selectRecord(record)
    } else {
      await this.ports.refreshResources?.(true)
    }
    await this.screen.display(true)
    await this.ports.countTabDomain?.()
    this.changed()
  }

  async deleteRecords(): Promise<void> {
    const access = this.access()
    if (!access?.delete || !this.screen.deletable || this.screen.context._datetime) return
    const size = this.screen.currentView?.type === 'form' ? 1 : this.screen.selectedRecords.length
    const message = this.locale.ngettext(
      'Are you sure you want to delete this record?',
      'Are you sure you want to delete these %1 records?', size, size)
    if (!await this.ports.confirm?.(message)) return
    try {
      await this.screen.remove(true, false, true)
      this.reportInfo(this.locale.gettext('Records removed.'), 'info')
    } catch (error) {
      this.reportInfo(this.locale.gettext('Records not removed.'), 'danger')
      throw error
    } finally {
      await this.ports.countTabDomain?.(true)
      this.changed()
    }
  }

  override async runCommand(id: WorkspaceCommandId): Promise<void> {
    if (this.actionRunning) return
    this.actionRunning = true
    try {
      switch (id) {
        case 'new_':
          if (this.access()?.create) {
            await this.modifiedSave()
            await this.screen.newRecord()
          }
          break
        case 'save':
          await this.save(true)
          break
        case 'switch_':
          await this.switchView()
          break
        case 'reload':
          await this.reload(true)
          break
        case 'copy':
          if (this.access()?.create) {
            await this.modifiedSave()
            await this.screen.copy()
            this.reportInfo(this.locale.gettext('Working now on the duplicated record(s).'), 'info')
            await this.ports.countTabDomain?.(true)
          }
          break
        case 'delete_':
          await this.deleteRecords()
          break
        case 'previous':
        case 'next':
          await this.modifiedSave()
          await this.screen.navigate(id)
          break
        case 'search':
          await this.modifiedSave()
          await this.screen.switchView({ searchable: true, display: false })
          await this.screen.display(true)
          break
        case 'chat':
          this.toggleChat()
          break
        case 'logs': {
          const record = this.resourceRecord()
          if (!record) {
            this.reportInfo(this.locale.gettext('You have to select one record.'), 'info')
          } else {
            this.ports.showLogs?.(record, this)
          }
          break
        }
        case 'attach': {
          const record = this.resourceRecord()
          if (record) this.ports.openAttachments?.(record, this)
          break
        }
        case 'note': {
          const record = this.resourceRecord()
          if (record) this.ports.openNotes?.(record, this)
          break
        }
        case 'revision':
          await this.showRevision()
          break
        case 'close':
          break
        default:
          await this.ports.command?.(id, this)
      }
    } finally {
      this.actionRunning = false
      this.changed()
    }
  }

  async showView(type: ViewType): Promise<void> {
    if (this.actionRunning || this.screen.currentView?.type === type) return
    this.actionRunning = true
    try {
      await this.switchView(type)
    } finally {
      this.actionRunning = false
      this.changed()
    }
  }

  private async switchView(type?: ViewType): Promise<void> {
    await this.modifiedSave()
    await this.screen.switchView(type === undefined ? undefined : { type })
    if (this.#needsListSearch && (this.screen.searchable || this.screen.currentView?.type === 'list-form')) {
      const record = this.screen.currentRecord
      await this.screen.search()
      this.#needsListSearch = false
      const match = record && this.screen.group?.get?.(record.id)
      if (match) await this.screen.selectRecord(match)
    }
  }

  private viewModes(): readonly WorkspaceViewMode[] {
    const ownViews = this.attributes.view_ids?.some(id => id !== null)
    const types = this.attributes.mode ?? (ownViews ? [] : ['tree', 'form'])
    if (types.length < 2 || types.length !== this.screen.numberOfViews || new Set(types).size !== types.length) return []
    const current = this.screen.currentView?.type
    return types.map(type => ({
      type,
      active: type === current,
      disabled: type === 'form' && current !== 'form' && !this.screen.position.position,
    }))
  }

  private recordStatus(): string {
    const { position, size, count } = this.screen.position
    const format = (value: number) => humanize(value, '', this.locale.language)
    const partial = size < count
    const total = partial ? count : size
    let totalText = format(total)
    const limit = this.screen.limit
    if (partial && limit != null && count >= limit * 100 + this.screen.page.offset) totalText += '+'
    const parts = [position
      ? `${position} / ${totalText}`
      : this.locale.ngettext('%1 record', '%1 records', total, totalText)]
    const loaded = size - this.screen.page.offset
    if (loaded < count) parts.push(this.locale.gettext('%1 loaded', format(loaded)))
    const selected = this.screen.selectedRecords.length
    if (position && selected > 1) parts.push(this.locale.gettext('%1 selected', selected))
    return parts.join(' · ')
  }

  override get state(): WorkspaceTabState {
    const position = this.screen.position
    const currentView = this.screen.currentView
    const viewType = currentView?.type ?? 'form'
    const hasViews = this.screen.numberOfViews > 1
    const recordSensitive = position.id !== null && position.id >= 0
    const access = this.access()
    const modified = this.screen.modified
    const revision = Boolean(this.screen.context._datetime)
    const counts = parseResourceCounts(this.#resources)
    return {
      status: this.recordStatus(),
      views: this.viewModes(),
      badges: {
        attach: attachmentBadge(counts, this.locale),
        note: noteBadge(counts, this.locale),
      },
      commands: {
        print: recordSensitive,
        relate: recordSensitive,
        email: recordSensitive,
        attach: recordSensitive,
        chat: recordSensitive,
        action: recordSensitive,
        reload: recordSensitive || viewType !== 'form',
        switch_: Boolean(position.position || viewType === 'form' || this.screen.nextViewType !== 'form') && hasViews,
        delete_: !revision && this.screen.deletable,
        previous: this.screen.hasPrevious,
        next: this.screen.hasNext,
        new_: !revision && Boolean(access?.create) && !modified,
        save: !revision && Boolean(access?.create || access?.write) && modified && !this.screen.readonly,
        copy: !revision && Boolean(access?.create),
        import: !revision && Boolean(access?.create),
      } as Partial<Record<WorkspaceCommandId, boolean>>,
    }
  }
}
