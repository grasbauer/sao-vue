/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/list_form.js (Sao.View.ListForm and Sao.View.ListGroupViewForm).
import { ref, shallowReactive, toRaw } from 'vue'
import type { DataRecord, Group } from '@sao-vue/sdk'
import type { ScreenButton, ScreenView, ScreenViewState } from '../../screens/view'
import { viewFields } from '../../screens/view'
import { FormViewController } from '../form/controller'
import type { FormActionPorts } from '../form/state'
import type { ViewScreen } from '../registry'
import type { ListFormView } from '../schema'

interface ListFormScreen extends ViewScreen {
  readonly group?: Group
  selectRecord?(record: DataRecord | null): void | boolean | Promise<void | boolean>
}

export interface ListFormSelection {
  readonly shift?: boolean
  readonly ctrl?: boolean
  readonly meta?: boolean
}

export interface ListFormEntry {
  record: DataRecord | null
  readonly screen: ListGroupViewScreen
  readonly controller: FormViewController
}

function sameSingleSelection(records: readonly DataRecord[], record: DataRecord): boolean {
  return records.length === 1 && records[0] === record
}

export class ListGroupViewScreen implements ViewScreen {
  constructor(
    private readonly listForm: ListFormViewController,
    private readonly entry: ListFormEntry,
  ) {}

  get currentRecord(): DataRecord | null {
    return this.entry.record
  }

  get records(): readonly DataRecord[] {
    return this.listForm.records
  }

  get readonly(): boolean {
    return this.listForm.screen.readonly
  }

  get screenReadonly(): boolean | undefined {
    return this.listForm.screen.screenReadonly
  }

  subscribe(listener: () => void): () => void {
    return this.listForm.screen.subscribe?.(listener) ?? (() => undefined)
  }

  executeButton(button: Parameters<NonNullable<ViewScreen['executeButton']>>[0]): void | Promise<void> {
    const record = this.entry.record
    if (!record || !sameSingleSelection(this.listForm.selectedRecords, record)) {
      queueMicrotask(() => this.entry.controller.recomputeVisibility())
      return
    }
    const result = this.listForm.screen.executeButton?.(button)
    if (result instanceof Promise) {
      return result.finally(() => this.entry.controller.recomputeVisibility())
    }
    queueMicrotask(() => this.entry.controller.recomputeVisibility())
    return result
  }
}

export class ListFormViewController implements ScreenView {
  readonly view: ListFormView
  readonly fields: readonly string[]
  readonly entries: ListFormEntry[] = shallowReactive([])
  readonly #selection = new Set<DataRecord>()
  readonly #revision = ref(0)
  #rootElement: Element | null = null
  #changingCurrent = false

  constructor(
    view: ListFormView,
    readonly screen: ListFormScreen,
    readonly ports: FormActionPorts = {},
  ) {
    this.view = toRaw(view)
    this.fields = [...new Set(viewFields(this.view))]
  }

  get revision(): number {
    return this.#revision.value
  }

  touch(): void {
    this.#revision.value += 1
  }

  get group(): Group | undefined {
    return this.screen.group ?? (this.screen.records[0] as DataRecord | undefined)?.group
  }

  get records(): readonly DataRecord[] {
    return (this.group?.records ?? this.screen.records) as readonly DataRecord[]
  }

  get modified(): boolean {
    return this.entries.some(entry => entry.controller.modified)
  }

  get buttons(): readonly ScreenButton[] {
    return this.entries[0]?.controller.buttons ?? []
  }

  get selectedRecords(): readonly DataRecord[] {
    return this.entries.flatMap(entry => entry.record && this.isSelected(entry.record) ? [entry.record] : [])
  }

  get listedRecords(): readonly DataRecord[] {
    return [...this.records]
  }

  get selectedPaths(): readonly (readonly number[])[] {
    return this.selectedRecords.map(record => [record.id])
  }

  isSelected(record: DataRecord): boolean {
    return this.#selection.has(record) || this.screen.currentRecord === record
  }

  isDisabled(record: DataRecord): boolean {
    const group = this.group
    return Boolean(group && (group.recordDeleted.includes(record) || group.recordRemoved.includes(record)))
  }

  setRootElement(element: Element | null): void {
    this.#rootElement = element
  }

  #createEntry(record: DataRecord): ListFormEntry {
    const entry = {} as ListFormEntry
    const screen = new ListGroupViewScreen(this, entry)
    Object.assign(entry, {
      record,
      screen,
      controller: new FormViewController(this.view, screen, this.ports),
    })
    return entry
  }

  #syncEntries(): void {
    const records = this.records
    while (this.entries.length < records.length) {
      this.entries.push(this.#createEntry(records[this.entries.length]))
    }
    for (let index = 0; index < records.length; index += 1) {
      this.entries[index].record = records[index]
    }
    if (this.entries.length > records.length) this.entries.splice(records.length)
    const present = new Set(records)
    for (const record of [...this.#selection]) {
      if (!present.has(record)) this.#selection.delete(record)
    }
  }

  async display(state?: ScreenViewState): Promise<void> {
    this.#syncEntries()
    if (state?.selected) {
      this.#selection.clear()
      const selectedIds = new Set(state.selected.map(path => path[0]))
      for (const record of this.records) {
        if (selectedIds.has(record.id)) this.#selection.add(record)
      }
    }
    const current = this.screen.currentRecord as DataRecord | null
    if (!this.#changingCurrent && current && this.#selection.size > 0 && !this.#selection.has(current)) {
      this.#selection.clear()
    }
    this.#normalizeSimpleSelection()
    this.touch()
    await Promise.all(this.entries.map(entry => entry.controller.display()))
  }

  async commit(): Promise<void> {
    await Promise.all(this.entries.map(entry => entry.controller.commit()))
  }

  reset(): void {
    this.#selection.clear()
    for (const entry of this.entries) entry.controller.reset()
    this.touch()
  }

  async focus(newRecord = false, resetView = false): Promise<void> {
    const current = this.screen.currentRecord as DataRecord | null
    if (resetView && current && this.selectedRecords.length <= 1) {
      await this.display({ selected: [[current.id]], expanded: [] })
    }
    if (newRecord && this.#rootElement) {
      this.#rootElement.scrollTop = this.#rootElement.scrollHeight
    }
  }

  #normalizeSimpleSelection(): void {
    const current = this.screen.currentRecord as DataRecord | null
    if (current && this.#selection.size === 1 && this.#selection.has(current)) {
      this.#selection.clear()
    }
  }

  selectRecords(from: number | null, to: number | null): void {
    this.#selection.clear()
    if (from !== null || to !== null) {
      let start = from ?? 0
      let end = to ?? 0
      if (end < start) [start, end] = [end, start]
      for (const entry of this.entries.slice(start, end + 1)) {
        if (entry.record) this.#selection.add(entry.record)
      }
    }
    this.#normalizeSimpleSelection()
    this.touch()
  }

  async #setCurrentRecord(record: DataRecord | null): Promise<boolean> {
    if (!this.screen.selectRecord) return false
    this.#changingCurrent = true
    try {
      const result = await this.screen.selectRecord(record)
      return result !== false
    } finally {
      this.#changingCurrent = false
    }
  }

  async #commitRecord(record: DataRecord): Promise<void> {
    const entry = this.entries.find(candidate => candidate.record === record)
    await entry?.controller.commit()
  }

  async #prepareRecordSwitch(record: DataRecord): Promise<boolean> {
    await this.#commitRecord(record)
    const group = this.group
    if (!group?.parent) {
      if (!record.validate(this.fields, false)) return false
      await record.save()
      return true
    }
    const attributes = (this.screen as { attributes?: { pre_validate?: unknown } }).attributes
    if (attributes?.pre_validate) return record.preValidate()
    return true
  }

  async selectRow(index: number, modifiers: ListFormSelection = {}): Promise<boolean> {
    this.#syncEntries()
    const entry = this.entries[index]
    const record = entry?.record
    if (!entry || !record) return false

    const current = this.screen.currentRecord as DataRecord | null
    if (current && current !== record && !await this.#prepareRecordSwitch(current)) {
      return false
    }

    if (modifiers.shift) {
      let currentIndex = 0
      const found = this.entries.findIndex(candidate => candidate.record === current)
      if (found >= 0) currentIndex = found
      this.selectRecords(currentIndex, index)
      return true
    }

    const multiSelect = Boolean(modifiers.ctrl || modifiers.meta)
    const wasSelected = this.isSelected(record)
    const previousSelection = [...this.#selection]
    if (!multiSelect) {
      this.#selection.clear()
    } else if (current && this.#selection.size === 0) {
      this.#selection.add(current)
    }
    if (wasSelected) {
      this.#selection.delete(record)
      if (!await this.#setCurrentRecord(null)) {
        this.#selection.clear()
        for (const selected of previousSelection) this.#selection.add(selected)
        this.touch()
        return false
      }
    } else {
      if (multiSelect) this.#selection.add(record)
      if (!await this.#setCurrentRecord(record)) {
        this.#selection.clear()
        for (const selected of previousSelection) this.#selection.add(selected)
        this.touch()
        return false
      }
    }
    this.#normalizeSimpleSelection()
    this.touch()
    return true
  }

  shouldIgnoreRowClick(target: Element | null, record: DataRecord): boolean {
    return Boolean(
      target?.closest('.form-button')
      && sameSingleSelection(this.selectedRecords, record),
    )
  }
}
