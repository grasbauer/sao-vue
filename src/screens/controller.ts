/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/screen.js (Sao.Screen).
import { Group } from '@sao-vue/sdk'
import type { DataRecord, FieldDescription, SearchOrder } from '@sao-vue/sdk'
import { compareArrays } from '@sao-vue/sdk'
import type { Domain, SearchFields } from '@sao-vue/sdk'
import type { RpcObject, RpcValue } from '@sao-vue/sdk'
import { SearchController } from '../search/controller'
import type { SearchControllerOptions, SearchInput, SearchPage } from '../search/controller'
import { parseView } from '../views/parser'
import type { ViewScreen } from '../views/registry'
import type { ViewDescriptor, ViewId, ViewType } from '../views/schema'
import { encodeModelPath, rotateViewIds } from '../workspace/route'
import { ScreenTreeState } from './state'
import type { ScreenStatePorts } from './state'
import { isSearchable, treeSearchFields, viewFields } from './view'
import type { ScreenButton, ScreenView, ScreenViewDefinition } from './view'

export interface ScreenActionData {
  readonly model: string
  readonly id: number
  readonly ids: readonly number[]
}

export interface ScreenCommandPorts {
  openKeyword?(keyword: 'tree_open' | 'graph_open', data: ScreenActionData, context: RpcObject, warning?: boolean): void | Promise<void>
  executeAction?(action: RpcValue, data: ScreenActionData, context: RpcObject): void | Promise<void>
  confirm?(message: string): boolean | Promise<boolean>
  preValidationFailed?(record: DataRecord): void | Promise<void>
  recordSaved?(): void
  close?(): void | Promise<void>
  reloadContext?(): void | Promise<void>
  reloadMenu?(): void | Promise<void>
}

export interface ScreenOptions {
  readonly mode?: readonly ViewType[]
  readonly preValidate?: unknown
  readonly selectionMode?: unknown
  readonly viewIds?: readonly ViewId[]
  readonly viewsPreload?: Readonly<Partial<Record<string, ScreenViewDefinition>>>
  readonly domain?: Domain
  readonly readonly?: boolean
  readonly excludeField?: string
  readonly order?: SearchOrder | null
  readonly search?: SearchControllerOptions
  readonly tabDomain?: RpcValue
  readonly searchValue?: RpcValue
  readonly viewport?: () => readonly [width: number, height: number] | undefined
  readonly createView?: (view: ViewDescriptor, screen: ScreenController) => ScreenView
  readonly rowActivate?: (screen: ScreenController) => void | Promise<void>
  readonly recordNotify?: (notifications: RpcValue) => void
  readonly recordModified?: () => void
  readonly commands?: ScreenCommandPorts
  readonly state?: ScreenStatePorts
}

export interface SwitchViewOptions {
  readonly type?: ViewType
  readonly id?: ViewId
  readonly creatable?: boolean
  readonly searchable?: boolean
  readonly display?: boolean
}

interface LoadedView {
  readonly descriptor: ViewDescriptor
  readonly view: ScreenView
  readonly hasActive: boolean
}

export interface ScreenPosition {
  readonly position: number | readonly number[]
  readonly size: number
  readonly count: number
  readonly id: number | null
}

export class ScreenController implements ViewScreen {
  readonly #search: SearchController
  readonly attributes: { domain?: Domain; pre_validate?: unknown; selection_mode?: unknown }
  readonly #pending: { readonly type: ViewType; readonly id: ViewId }[]
  readonly #views: LoadedView[] = []
  readonly #listeners = new Set<() => void>()
  readonly #treeState: ScreenTreeState
  readonly #treeDefinitions = new Map<ViewId, ScreenViewDefinition>()
  readonly #searchFields = new Map<ViewId, SearchFields>()
  readonly #searchFieldsPending = new Map<ViewId, Promise<void>>()
  #record: DataRecord | null = null
  #active: LoadedView | undefined
  #switching: Promise<ViewDescriptor | null> = Promise.resolve(null)

  constructor(public group: Group, private readonly options: ScreenOptions = {}) {
    const domain = options.domain ?? options.search?.domain
    this.attributes = { domain }
    if (options.preValidate !== undefined) this.attributes.pre_validate = options.preValidate
    if (options.selectionMode !== undefined) this.attributes.selection_mode = options.selectionMode
    this.#treeState = new ScreenTreeState(group, domain ?? [], options.state)
    const configuredViewDomain = options.search?.viewDomain
    this.#search = new SearchController(group, {
      ...options.search, domain,
      initialDomain: options.search?.initialDomain ?? options.searchValue as Domain | undefined,
      order: options.order !== undefined ? options.order : options.search?.order,
      fields: options.search?.fields ?? (() => this.#searchFields.get(this.currentView?.id ?? null) ?? {}),
      canShowInactive: () => this.canShowInactive,
      viewDomain: () => {
        const configured = configuredViewDomain?.() ?? []
        const current = this.#active?.descriptor.type === 'calendar'
          ? this.#active.view.currentDomain?.() ?? []
          : []
        if (configured.length && current.length) return ['AND', configured, current]
        return current.length ? current : configured
      },
    })
    this.#pending = (options.mode ?? ['tree', 'form']).map((type, index) => ({
      type, id: options.viewIds?.[index] ?? null,
    }))
    if (options.excludeField !== undefined) group.excludeField = options.excludeField
    if (options.readonly) group.readonly = true
    group.screens.push(this)
  }

  get model() { return this.group.model }
  get context() { return this.#search.context }
  get localContext(): RpcObject {
    const model = this.options.search?.contextModel
    return { ...this.group.localContext, ...(model ? { context_model: model } : {}) }
  }
  get parser() { return this.#search.parser }
  get page() { return this.#search.page }
  get order(): SearchOrder | null { return this.#search.order }
  set order(value: SearchOrder | null) { this.#search.order = value }
  get defaultOrder(): SearchOrder | null {
    return this.options.order ?? this.options.search?.order ?? null
  }
  get searchCount() { return this.page.count }
  get limit(): number | null { return this.#search.limit }
  get searchText() { return this.page.text }
  get tabs() { return this.#search.tabs }

  async searchFilter(text: string, idsOnly = false): Promise<readonly number[]> {
    if (idsOnly) return this.#search.findIds(text)
    return (await this.search({ text }))?.ids ?? []
  }

  searchDomain(text?: string, withTab = true): Domain {
    return this.#search.searchDomain(text ?? this.page.text, withTab)
  }
  get currentView() { return this.#active?.descriptor ?? null }
  get currentViewController() { return this.#active?.view ?? null }
  get viewIds(): readonly ViewId[] {
    return [...this.#views.map(({ descriptor }) => descriptor.id), ...this.#pending.map(({ id }) => id)]
  }
  get numberOfViews() { return this.#views.length + this.#pending.length }
  get viewIndex() { return this.#active ? this.#views.indexOf(this.#active) : -1 }
  get nextViewType(): ViewType | undefined {
    const index = (this.viewIndex + 1) % this.numberOfViews
    return this.#views[index]?.descriptor.type ?? this.#pending[index - this.#views.length]?.type
  }
  get searchable() { return Boolean(this.#active && isSearchable(this.#active.descriptor.type)) }
  get canShowInactive() { return this.#active?.descriptor.type === 'tree' && this.#active.hasActive }
  get records() { return this.group.records }
  get currentRecord() { return this.#contains(this.#record) ? this.#record : null }
  get currentReference() {
    const record = this.currentRecord
    return record && record.id > 0 ? `${this.model.name},${record.id}` : null
  }
  get position(): ScreenPosition {
    const { offset, count } = this.page
    const record = this.currentRecord
    return {
      position: record ? record.group === this.group ? this.group.indexOf(record) + offset + 1
        : record.getIndexPath(this.group) : 0,
      size: this.group.length + offset,
      count,
      id: record?.id ?? null,
    }
  }

  getUrl(name?: string): string {
    const current = this.currentView
    const record = this.currentRecord
    let viewIds = this.viewIds
    if (current && (current.type !== 'form' || (record?.id ?? -1) >= 0)) {
      viewIds = rotateViewIds(viewIds, current.id)
    }
    return encodeModelPath({
      model: this.model.name,
      domain: this.attributes.domain,
      contextDomain: this.options.search?.contextDomain,
      context: this.localContext,
      contextModel: this.options.search?.contextModel,
      name,
      viewIds,
      viewType: current?.type,
      recordId: record?.id ?? null,
      tabDomain: this.options.tabDomain,
      searchValue: current && current.type !== 'form'
        ? ((this.#search.initialDomain as RpcValue | undefined) ?? this.parser.parse(this.page.text) as RpcValue) : undefined,
    })
  }

  get screenReadonly() { return Boolean(this.options.readonly) }
  set screenReadonly(value: boolean) {
    if (this.screenReadonly === value) return
    ;(this.options as { readonly?: boolean }).readonly = value
    this.#changed()
  }
  get creatable() { return Boolean(this.#active && this.#creatable(this.#active)) }
  get newPosition() { return this.#newPosition }
  get readonly() {
    return this.screenReadonly || this.group.readonly || this.selectedRecords.some(record => record.readonly)
  }
  get deletable() { return this.selectedRecords.every(record => record.deletable) }
  get selectedRecords(): readonly DataRecord[] {
    const { currentRecord, currentView } = this
    if (!currentView || currentView.type === 'graph') return []
    if (currentView.type === 'form' || !this.#active?.view.selectedRecords) {
      return currentRecord ? [currentRecord] : []
    }
    return this.#active.view.selectedRecords.filter(record => this.#contains(record))
  }
  get listedRecords(): readonly DataRecord[] {
    const type = this.currentView?.type
    if (type === 'tree' || type === 'list-form' || type === 'calendar') {
      return this.#active?.view.listedRecords ?? this.records
    }
    return this.currentRecord ? [this.currentRecord] : []
  }
  get selectedPaths() {
    return this.currentView?.type === 'tree' ? this.#active?.view.selectedPaths ?? [] : []
  }
  get listedPaths() {
    return this.currentView?.type === 'tree' ? this.#active?.view.listedPaths ?? [] : []
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  dispose(): void {
    const index = this.group.screens.indexOf(this)
    if (index >= 0) this.group.screens.splice(index, 1)
    this.#listeners.clear()
  }

  #changed(): void {
    for (const notify of this.#listeners) notify()
  }

  recordModified(): void {
    this.options.recordModified?.()
    this.#changed()
  }

  recordNotify(notifications: RpcValue): void {
    this.options.recordNotify?.(notifications)
  }

  #contains(record: DataRecord | null): boolean {
    for (let current = record; current; current = current.group.parent) {
      if (current.destroyed || !current.group.includes(current)) return false
      if (current.group === this.group) return true
    }
    return false
  }

  #setRecord(record: DataRecord | null): void {
    this.#record = record
    this.#changed()
  }

  async selectRecord(record: DataRecord | null): Promise<boolean> {
    if (record && !this.#contains(record)) return false
    if (record !== this.currentRecord && !await this.#commitAndValidate()) return false
    if (record && !this.#contains(record)) return false
    this.#setRecord(record)
    return true
  }

  get modified(): boolean {
    const dirty = (record: DataRecord) => record.modified || record.id < 0
    return Boolean(this.#active?.view.modified) ||
      (this.currentView && this.currentView.type !== 'tree'
        ? Boolean(this.currentRecord && dirty(this.currentRecord))
        : this.records.some(dirty))
  }

  get #activeFields(): readonly string[] | undefined {
    return this.#active && (this.#active.view.fields ?? viewFields(this.#active.descriptor))
  }

  #editable(view: LoadedView): boolean {
    const { type, attributes } = view.descriptor
    return type === 'form' || type === 'list-form' ||
      (type === 'tree' && !this.options.readonly && Boolean(Number(attributes.editable)))
  }

  #creatable(view: LoadedView): boolean {
    const value = view.descriptor.attributes.creatable
    return this.#editable(view) && (value === undefined || value === '' || Boolean(Number(value)))
  }

  async #commitAndValidate(commit = true): Promise<boolean> {
    const active = this.#active
    if (!active) return true
    if (commit) await active.view.commit?.()
    const record = this.currentRecord
    if (!record || !this.#editable(active) || record.validate(this.#activeFields)) return true
    await active.view.display?.()
    await this.focus()
    return false
  }

  async #loadView(id: ViewId, type?: ViewType): Promise<LoadedView> {
    const preloadKey = id !== null ? String(id) : type
    let definition = preloadKey && Object.hasOwn(this.options.viewsPreload ?? {}, preloadKey)
      ? this.options.viewsPreload?.[preloadKey] : undefined
    definition ??= await this.#fetchView(id, type ?? null)
    const loading = definition.type === 'form' || definition.type === 'list-form' ? 'lazy' : 'eager'
    const fields: Record<string, FieldDescription> = Object.fromEntries(
      Object.entries(definition.fields ?? {}).map(([name, field]) => [name, {
        ...field,
        loading: loading === 'lazy' && Object.hasOwn(this.model.fields, name)
          ? this.model.fields[name].description.loading : loading,
      }]),
    )
    const descriptor = parseView({
      ...definition, fields: { ...Object.fromEntries(Object.entries(this.model.fields)
        .map(([name, field]) => [name, field.description])), ...fields },
    }, { excludeField: this.group.excludeField || undefined })
    await this.group.addFields(fields, false)
    for (const name of Object.keys(fields)) this.model.fields[name].views.add(descriptor.id)
    if (descriptor.onWrite && !this.group.onWrite.includes(descriptor.onWrite)) {
      this.group.onWrite.push(descriptor.onWrite)
    }
    const view = this.options.createView?.(descriptor, this) ?? {}
    const loaded = { descriptor, view, hasActive: Object.hasOwn(fields, 'active') }
    if (descriptor.type === 'tree') this.#treeDefinitions.set(descriptor.id, definition)
    this.#views.push(loaded)
    return loaded
  }

  #fetchView(id: ViewId | false, type: ViewType | null, processException = true): Promise<ScreenViewDefinition> {
    const visualViewport = globalThis.window?.visualViewport
    const size = this.options.viewport ? this.options.viewport()
      : visualViewport && [visualViewport.width, visualViewport.height]
    return this.model.execute('fields_view_get', [id, type], {
      ...this.context,
      ...size && { screen_size: size },
      view_tree_width: true,
    }, processException)
  }

  async #prepareSearchFields(id: ViewId): Promise<void> {
    if (this.options.search?.fields || this.group.parent || this.#searchFields.has(id)) return
    const pending = this.#searchFieldsPending.get(id)
    if (pending) return pending
    const load = (async () => {
      let definition = this.#treeDefinitions.get(id)
      if (!definition) {
        definition = await this.#fetchView(false, 'tree', false)
        this.#treeDefinitions.set(id, definition)
      }
      const descriptor = parseView(definition)
      if (descriptor.type !== 'tree') throw new TypeError('Expected a tree view for search fields')
      const locale = this.options.search?.parserOptions?.locale
      this.#searchFields.set(id, await treeSearchFields(
        this.model, descriptor, definition.fields, locale?.gettext.bind(locale),
      ))
    })().finally(() => { this.#searchFieldsPending.delete(id) })
    this.#searchFieldsPending.set(id, load)
    return load
  }

  switchView(options: SwitchViewOptions = {}): Promise<ViewDescriptor | null> {
    const pending = this.#switching.then(() => this.#switchView(options))
    this.#switching = pending.catch(() => null)
    return pending
  }

  async #switchView(options: SwitchViewOptions, commit = true): Promise<ViewDescriptor | null> {
    if (!await this.#commitAndValidate(commit)) return this.currentView
    const { type, id, searchable, creatable, display = true } = options
    const matches = (view: LoadedView) => (type === undefined || type === view.descriptor.type)
      && (id == null || id === view.descriptor.id)
      && (searchable === undefined || searchable === isSearchable(view.descriptor.type))
      && (creatable === undefined || creatable === this.#creatable(view))
    let target: LoadedView | undefined
    while (this.#pending.length && !target) {
      const next = this.#pending[0]
      const loaded = await this.#loadView(next.id, next.type)
      this.#pending.shift()
      if (matches(loaded)) target = loaded
    }
    if (!target && id != null && !this.#views.some(view => view.descriptor.id === id)) {
      const loaded = await this.#loadView(id, type)
      if (matches(loaded)) target = loaded
    }
    const start = this.viewIndex + 1
    for (let offset = 0; !target && offset < this.#views.length; offset++) {
      const next = this.#views[(start + offset) % this.#views.length]
      if (matches(next)) target = next
    }
    if (!target) return this.currentView
    if (isSearchable(target.descriptor.type)) await this.#prepareSearchFields(target.descriptor.id)
    this.#active = target
    this.#changed()
    if (display) await this.display(true, true)
    return target.descriptor
  }


  async validateCurrent(commit = true): Promise<boolean> {
    if (!await this.#commitAndValidate(commit)) return false
    const record = this.currentRecord
    if (record && this.attributes.pre_validate) return record.preValidate()
    return true
  }

  setDomain(domain: Domain | undefined): void {
    const next = domain ?? []
    const current = this.attributes.domain ?? []
    if (compareArrays(next as readonly unknown[], current as readonly unknown[])) return
    this.attributes.domain = domain
    this.#treeState.setDomain(next)
    this.#changed()
  }

  setGroup(group: Group): void {
    if (this.group === group) return
    const fields: Record<string, FieldDescription> = {}
    const fieldViews: Record<string, Set<unknown>> = {}
    if (this.group) {
      for (const [name, field] of Object.entries(this.group.model.fields)) {
        fields[name] = field.description
        fieldViews[name] = field.views
      }
      const index = this.group.screens.indexOf(this)
      if (index >= 0) this.group.screens.splice(index, 1)
      for (const onWrite of this.group.onWrite) {
        if (!group.onWrite.includes(onWrite)) group.onWrite.push(onWrite)
      }
      if (this.group.parent && !group.parent) group.setParent(this.group.parent)
    }
    group.screens.push(this)
    this.#treeState.setGroup(group)
    this.#search.group = group
    for (const { view } of this.#views) view.reset?.()
    this.group = group
    if (group.parent) this.order = null
    this.#setRecord(null)
    void group.addFields(fields, false)
    for (const [name, views] of Object.entries(fieldViews)) {
      const field = group.model.fields[name]
      if (!field) continue
      for (const view of views) field.views.add(view)
    }
    group.excludeField = this.options.excludeField ?? null
    group.readonly = Boolean(this.options.readonly)
    this.#changed()
  }

  newGroup(context?: RpcObject): Group {
    const group = new Group(this.model, { context: context ?? this.context })
    group.readonly = Boolean(this.options.readonly)
    this.setGroup(group)
    return group
  }

  async display(setCursor = false, resetView = false): Promise<void> {
    const active = this.#active
    if (active) {
      await active.view.display?.()
      const state = await this.#treeState.restore(active.descriptor)
      if (state && this.#active === active) {
        const { descriptor, view } = active
        if (descriptor.type === 'tree' || descriptor.type === 'list-form') {
          await view.display?.(state)
        } else if (descriptor.type === 'form' && !this.currentRecord && state.selected[0]) {
          const record = await this.#treeState.resolve(state.selected[0], null)
          if (record && this.#active === active && !this.currentRecord && this.#contains(record)) {
            this.#setRecord(record)
            await view.display?.()
          }
        }
      }
    }
    this.#changed()
    if (setCursor) await this.focus(false, resetView)
  }

  async focus(newRecord = false, resetView = false): Promise<void> {
    const active = this.#active
    if (active && ['tree', 'form', 'list-form'].includes(active.descriptor.type)) {
      await active.view.focus?.(newRecord, resetView)
    }
  }

  #resetViews(): void {
    this.#treeState.reset()
    for (const { view } of this.#views) view.reset?.()
    this.#setRecord(null)
  }

  clear(): void {
    this.group.clear()
    this.#resetViews()
  }

  async load(ids: readonly number[], setCursor = true, modified = false, position = -1): Promise<void> {
    this.group.load(ids, modified, position)
    if (this.#active) this.#treeState.reset(this.#active.descriptor)
    this.#active?.view.reset?.()
    this.#setRecord(null)
    await this.display(setCursor)
  }

  async search(input?: SearchInput): Promise<SearchPage | undefined> {
    let viewId: ViewId
    do {
      viewId = this.currentView?.id ?? null
      await this.#prepareSearchFields(viewId)
    } while (viewId !== (this.currentView?.id ?? null))
    const result = await this.#search.search(input)
    if (result) {
      this.#resetViews()
      if (input?.containingRecordId !== undefined) {
        this.#setRecord(this.group.get(input.containingRecordId) ?? null)
      }
      await this.display(true)
    }
    return result
  }

  async reload(ids: readonly number[], written = false): Promise<void> {
    this.group.reload(ids)
    await Promise.all([
      written && this.group.written(ids),
      this.group.parent?.rootParent.reload(),
    ])
    await this.display(true)
  }

  #adjacent(direction: 1 | -1): DataRecord | null {
    const current = this.currentRecord
    if (!current || !this.currentView || !['tree', 'form', 'list-form'].includes(this.currentView.type)) {
      return this.group.at(0) ?? null
    }
    let record = current
    for (;;) {
      const group = record.group
      const index = group.indexOf(record) + direction
      if (index >= 0 && index < group.length) return group.at(index) ?? null
      if (group === this.group || !group.parent || group.parent.model.name !== group.model.name) return record
      record = group.parent
    }
  }

  get hasNext() { return this.#adjacent(1) !== this.currentRecord }
  get hasPrevious() { return this.#adjacent(-1) !== this.currentRecord }

  async navigate(direction: 'next' | 'previous'): Promise<void> {
    await this.#active?.view.commit?.()
    await this.focus()
    this.#setRecord(this.#adjacent(direction === 'next' ? 1 : -1))
    await this.display(true)
  }

  async saveTreeState(store = true): Promise<void> {
    const tasks: Promise<void>[] = []
    for (const { descriptor, view } of this.#views) {
      const active = this.currentView === descriptor
      if (descriptor.type === 'form') {
        if (view.saveNestedState) tasks.push(Promise.resolve(view.saveNestedState(store)))
        if (active && this.currentRecord) {
          this.#treeState.remember(descriptor, { expanded: [], selected: [[this.currentRecord.id]] })
        }
      } else if (descriptor.type === 'tree' || descriptor.type === 'list-form') {
        if (descriptor.type === 'tree') view.saveColumnWidths?.()
        const state = {
          expanded: descriptor.type === 'tree' ? view.expandedPaths ?? [] : [],
          selected: view.selectedPaths ?? (active
            ? this.selectedRecords.map(record => record.getPath(this.group).map(([, id]) => id)) : []),
        }
        if (active) this.#treeState.remember(descriptor, state)
        if (store) tasks.push(this.#treeState.save(descriptor, state))
      }
    }
    await Promise.all(tasks)
  }

  #actionData(record: DataRecord, ids: readonly number[]): ScreenActionData {
    return { model: this.model.name, id: record.id, ids }
  }

  openKeyword(
    keyword: 'tree_open' | 'graph_open',
    data: ScreenActionData,
    context: RpcObject,
    warning?: boolean,
  ): void | Promise<void> {
    return this.options.commands?.openKeyword?.(keyword, data, context, warning)
  }

  async activateRow(): Promise<void> {
    if (this.options.rowActivate) {
      await this.options.rowActivate(this)
      return
    }
    const record = this.currentRecord
    if (this.currentView?.type === 'tree' && Number(this.currentView.attributes.keyword_open) === 1) {
      if (record?.id) {
        await this.options.commands?.openKeyword?.('tree_open', this.#actionData(record, [record.id]), this.localContext)
      }
      return
    }
    const pending = this.#switching.then(async () => {
      await this.#active?.view.commit?.()
      return !this.modified ? this.#switchView({ type: 'form' }, false) : this.currentView
    })
    this.#switching = pending.catch(() => null)
    await pending
  }

  get #newPosition(): number {
    for (const [field, direction] of this.order ?? this.defaultOrder ?? []) {
      if (field === 'id' && direction) {
        if (direction.startsWith('DESC')) return 0
        if (direction.startsWith('ASC')) return -1
      }
    }
    return this.group.parent ? -1 : 0
  }

  async newRecord(defaults: RpcObject | null | false = null, display = true): Promise<DataRecord | undefined> {
    const previous = this.#active
    const applyDefaults = previous?.descriptor.type === 'calendar' ? previous.view.newRecordDefaults?.() : undefined
    if (!previous || !this.#creatable(previous)) {
      await this.switchView({ type: 'form', creatable: true, searchable: false })
    }
    if (!this.#active || !this.#creatable(this.#active) || this.group.readonly) return
    const group = this.currentRecord?.group ?? this.group
    const record = group.newRecord()
    if (defaults !== false) await record.defaultGet(defaults)
    group.add(record, this.#newPosition)
    await record.settleEdits()
    this.#setRecord(record)
    await applyDefaults?.(record)
    if (display) {
      await this.display()
      await this.focus(true, true)
    }
    return record
  }

  async cancelCurrent(initial?: Readonly<Record<string, unknown>>): Promise<void> {
    const record = this.currentRecord
    if (!record) return
    record.cancel()
    if (record.id < 0) {
      if (initial) await record.reset(initial)
      else {
        await this.remove(false, false, false, [record])
        return
      }
    }
    await this.display()
  }

  async saveCurrent(): Promise<boolean> {
    const tree = this.currentView?.type === 'tree'
    const record = this.currentRecord ?? (tree ? this.group.at(0) : null)
    if (!record) return true
    if (record !== this.currentRecord) this.#setRecord(record)
    await this.#active?.view.commit?.()
    if (!tree && !record.validate(this.#activeFields)) {
      await this.display(true)
      return false
    }
    const path = record.getPath(this.group)
    try {
      if (tree) await this.group.save()
      else await record.save()
      const [childName] = path[path.length - 1]
      path[path.length - 1] = [childName, record.id]
      this.#setRecord(await this.group.getByPath(path))
    } catch (error) {
      await this.display().catch(() => undefined)
      this.options.commands?.recordSaved?.()
      throw error
    }
    try {
      await this.display()
    } finally {
      this.options.commands?.recordSaved?.()
    }
    return true
  }

  async remove(
    destroy = false, unlink = false, force = false, records = this.selectedRecords,
  ): Promise<void> {
    if (!records.length) return
    const current = this.currentRecord
    const snapshot = records.map(record => ({ record, persisted: record.id >= 0 }))
    if (destroy) await this.group.deleteRecords(records)
    for (const { record, persisted } of snapshot) {
      const group = record.group
      if (destroy && persisted) {
        group.remove(record, unlink, true, false)
        group.recordRemoved = group.recordRemoved.filter(item => item !== record)
        group.recordDeleted = group.recordDeleted.filter(item => item !== record)
      } else {
        group.remove(record, unlink, force, false)
      }
    }
    await records[0].group.recordModified()
    if (destroy) {
      const parents = new Set(records.flatMap(record => record.group.parent ?? []))
      await Promise.all([...parents].map(parent => parent.save(false)))
    }
    this.#setRecord(this.#contains(current) ? current : null)
    await this.display(true)
  }

  unremove(): void {
    for (const record of this.selectedRecords) record.group.unremove(record)
  }

  async copy(): Promise<void> {
    const ids = await this.model.copy(this.selectedRecords, this.context)
    this.group.load(ids, false, this.#newPosition)
    if (ids.length) this.#setRecord(this.group.get(ids[0]) ?? null)
    await this.display(true)
  }

  async getValues(): Promise<Record<string, unknown> | null> {
    await this.#active?.view.commit?.()
    return this.currentRecord?.get() ?? null
  }

  async getOnChangeValue(): Promise<Record<string, unknown> | null> {
    await this.#active?.view.commit?.()
    return this.currentRecord?.getOnChangeValue() ?? null
  }

  get buttons(): readonly ScreenButton[] {
    const records = this.selectedRecords
    if (!records.length || this.options.readonly) return []
    return (this.#active?.view.buttons ?? []).filter(button => button.type !== 'instance' &&
      records.every(record => {
        const states = record.exprEval(button.states || {}) as { invisible?: boolean; readonly?: boolean }
        return !states?.invisible && !states?.readonly
      }))
  }

  async executeButton(button: ScreenButton): Promise<void> {
    const record = this.currentRecord
    if (!record) return
    const selected = [...this.selectedRecords]
    await this.#active?.view.commit?.()
    const fields = this.#activeFields
    const ports = this.options.commands
    for (const item of selected) {
      const states = item.exprEval(button.states || {}) as { pre_validate?: Domain }
      if (!item.validate(fields, false, states?.pre_validate ?? [])) {
        await ports?.preValidationFailed?.(item)
        try {
          await this.display(true)
        } finally {
          item.validate(fields)
        }
        return
      }
    }
    if (button.confirm && !await ports?.confirm?.(button.confirm)) {
      await this.display()
      return
    }
    if (button.type === 'instance') {
      const args = record.exprEval(button.change || []) as readonly string[]
      const values = { ...record.getOnChangeArgs(args), id: record.id }
      const changes = await record.model.execute<RpcObject>(button.name, [values], this.context)
      await record.setOnChange(changes)
      await record.setModified()
      return
    }
    await record.save(false)
    const ids = selected.map(item => item.id)
    const timestamps = Object.assign({}, ...selected.map(item => item.getTimestamp())) as RpcObject
    let action: RpcValue
    try {
      action = await record.model.execute(button.name, [ids], { ...this.context, _timestamp: timestamps })
    } catch (error) {
      await this.reload(ids, true).catch(() => undefined)
      throw error
    }
    if (typeof action === 'string') {
      await this.reload(ids, true)
      await this.clientAction(action)
      return
    }
    try {
      if (action) await ports?.executeAction?.(action, this.#actionData(record, ids), this.context)
    } finally {
      try {
        await this.reload(ids, true)
      } finally {
        ports?.recordSaved?.()
      }
    }
  }

  async clientAction(action: string): Promise<void> {
    const access = this.group.modelAccess?.get(this.model.name)
    const ports = this.options.commands
    switch (action) {
      case 'new':
        if (access?.create ?? !this.group.readonly) await this.newRecord()
        break
      case 'delete':
        if ((access?.delete ?? !this.group.readonly) && (this.currentRecord?.deletable ?? true)) {
          await this.remove(!this.group.parent, false, !this.group.parent)
        }
        break
      case 'remove':
        if ((access ? access.write && access.read : !this.group.readonly) && this.group.parent) {
          await this.remove(false, true)
        }
        break
      case 'copy':
        if (access?.create ?? !this.group.readonly) await this.copy()
        break
      case 'next':
      case 'previous':
        await this.navigate(action)
        break
      case 'close':
        await ports?.close?.()
        break
      case 'reload':
        if (this.searchable && !this.group.parent) await this.search()
        break
      case 'reload menu':
        await ports?.reloadContext?.()
        await ports?.reloadMenu?.()
        break
      case 'reload context':
        await ports?.reloadContext?.()
        break
      default: {
        const [command, type, viewId] = action.split(' ', 3)
        if (command === 'switch' && (type === undefined || ['tree', 'form', 'graph', 'calendar', 'list-form'].includes(type))) {
          const id = viewId === undefined ? undefined : Number(viewId)
          if (id === undefined || Number.isInteger(id)) await this.switchView({ type: type as ViewType | undefined, id })
        }
      }
    }
  }
}
