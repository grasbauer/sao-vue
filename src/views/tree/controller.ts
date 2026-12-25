/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/tree.js (Sao.View.Tree and Sao.View.Tree.Row).
import { ref, toRaw } from 'vue'
import { Decimal } from '../../core/values/decimal'
import { Duration, formatDuration } from '../../core/values/duration'
import { Group, Model } from '../../data'
import type { DataRecord, SearchOrder } from '../../data'
import { invertDomain, simplifyDomain, uniqueValue } from '../../domain'
import type { Domain } from '../../domain'
import { Decoder } from '../../domain/pyson'
import type { ScreenButton, ScreenView, ScreenViewState } from '../../screens/view'
import { viewFields } from '../../screens/view'
import type { ViewScreen } from '../registry'
import type { TreeView } from '../schema'
import { treeEditorFor } from './editors'
import {
  ButtonTreeColumn,
  createTreeColumn,
  TreeColumn,
} from './columns'
import type { AnyTreeColumn, TreeColumnPorts } from './columns'

export const SELECTION_NONE = 1
export const SELECTION_SINGLE = 2
export const SELECTION_MULTIPLE = 3
export type TreeSelectionMode = typeof SELECTION_NONE | typeof SELECTION_SINGLE | typeof SELECTION_MULTIPLE

type IdPath = readonly number[]
type IndexPath = readonly number[]

interface TreeSortScreen extends ViewScreen {
  readonly group?: Group
  readonly order?: SearchOrder | null
  readonly defaultOrder?: SearchOrder | null
  readonly searchCount?: number
  readonly searchText?: string
  readonly context?: Readonly<Record<string, unknown>>
  readonly attributes?: { readonly domain?: Domain; readonly selection_mode?: unknown; readonly pre_validate?: unknown }
  readonly modelName?: string
  readonly model_name?: string
  readonly newPosition?: number
  readonly new_position?: number
  readonly sizeLimit?: number | null
  readonly size_limit?: number | null
  readonly creatable?: boolean
  selectRecord?(record: DataRecord | null): void | boolean | Promise<void | boolean>
  searchFilter?(text: string, idsOnly?: boolean): Promise<readonly number[]>
  display?(setCursor?: boolean, resetView?: boolean): void | Promise<void>
  activateRow?(): void | Promise<void>
  newRecord?(): Promise<DataRecord | undefined> | DataRecord | undefined
  new_?(): Promise<DataRecord | undefined> | DataRecord | undefined
}

function samePath(left: IdPath, right: IdPath): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function hasPath(paths: readonly IdPath[], path: IdPath): boolean {
  return paths.some(candidate => samePath(candidate, path))
}

function asRecord(record: unknown): DataRecord {
  return record as DataRecord
}

function compareValues(left: unknown, right: unknown): number {
  if (left === right) return 0
  if (left === null || left === undefined) return -1
  if (right === null || right === undefined) return 1
  if (left instanceof Decimal) left = Number(left.toString())
  if (right instanceof Decimal) right = Number(right.toString())
  if (left instanceof Duration) left = left.asSeconds()
  if (right instanceof Duration) right = right.asSeconds()
  if (typeof left === 'number' && typeof right === 'number') return left - right
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right)
  return String(left).localeCompare(String(right))
}

function numericValue(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (value instanceof Decimal) return Number(value.toString())
  if (value instanceof Duration) return value.asSeconds()
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export interface TreeSummary {
  readonly column: TreeColumn
  readonly name: string
  readonly label: string
  readonly loaded: boolean
  readonly total: number | Duration | null
  readonly selected: number | Duration | null
  readonly formattedSelected: string
  readonly formattedTotal: string
  readonly text: string
}

export type TreeColumnState = Record<string, Array<number | boolean | null>>
export const treeColumnWidthState: Record<string, Record<string, Array<number | null>>> = {}
export const treeColumnOptionalState: Record<string | number, Record<string, boolean[]>> = {}

export interface TreeRowMove {
  readonly record: DataRecord
  readonly from: {
    readonly parent: TreeRow | null
    readonly position: number
    readonly group: Group
  }
  readonly to: {
    readonly parent: TreeRow | null
    readonly position: number
    readonly group: Group
  }
}

function attributeNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function columnOccurrence(columns: readonly AnyTreeColumn[], column: AnyTreeColumn): number {
  let occurrence = 0
  let found = false
  for (const candidate of columns) {
    if (candidate.name === column.name) occurrence += 1
    if (candidate === column) {
      found = true
      break
    }
  }
  return found ? occurrence : occurrence + 1
}

export class TreeRow {
  readonly rows: TreeRow[] = []
  selected = false
  expanded = false
  editedColumn: number | null = null

  constructor(
    readonly tree: TreeViewController,
    readonly record: DataRecord,
    public parent: TreeRow | null = null,
  ) {}

  get groupPosition(): number {
    return this.record.group.indexOf(this.record)
  }

  get indexPath(): number[] {
    return [...(this.parent?.indexPath ?? []), this.groupPosition]
  }

  get path(): string {
    return this.indexPath.join('.')
  }

  get idPath(): number[] {
    return [...(this.parent?.idPath ?? []), this.record.id]
  }

  get hasChildren(): boolean {
    const field = this.tree.childrenField
    if (!field) return false
    return this.tree.childrenOf(this.record).length > 0
  }

  async loadChildren(): Promise<void> {
    const field = this.tree.childrenField
    if (!field || this.rows.length) return
    await this.record.load(field)
    for (const record of this.tree.childrenOf(this.record)) {
      this.rows.push(new TreeRow(this.tree, record, this))
    }
  }

  async expand(selected: readonly IdPath[] = [], expanded: readonly IdPath[] = []): Promise<void> {
    const field = this.tree.childrenField
    if (!field) return
    await this.loadChildren()
    if (!this.rows.length) return
    this.expanded = true
    await this.tree.hydrateRows(this.rows, selected, expanded)
    this.tree.touch()
  }

  collapse(): void {
    this.expanded = false
    this.rows.splice(0, this.rows.length)
    this.tree.touch()
  }

  async toggle(): Promise<void> {
    if (this.expanded) this.collapse()
    else await this.expand()
  }

  async expandToPath(path: IndexPath, selected: readonly IdPath[] = []): Promise<void> {
    if (!path.length) return
    await this.expand(selected, this.tree.expandedPaths)
    const [index, ...rest] = path
    const row = this.rows[index]
    if (row) await row.expandToPath(rest, selected)
  }

  nextColumn(path: number | null, editable = false, sign = 1): number | null {
    let start = path
    if (start === null) start = sign > 0 ? -1 : 0
    const count = this.tree.columns.length
    for (let step = 0; step < count; step += 1) {
      let index = (start + sign * (step + 1)) % count
      if (index < 0) index += count
      const column = this.tree.columns[index]
      if (!(column instanceof TreeColumn) || !column.field || !column.visible) continue
      column.field.setState(this.record)
      const state = column.field.getStateAttrs(this.record)
      if (state.invisible) continue
      if (editable && (
        column.attributes.readonly || state.readonly || !treeEditorFor(column.attributes.widget ?? 'char')
      )) continue
      return index
    }
    return null
  }
}

export class TreeViewController implements ScreenView {
  readonly isTreeViewController = true
  readonly view: TreeView
  readonly columns: AnyTreeColumn[]
  readonly fields: readonly string[]
  readonly multipleButtons: ScreenButton[]
  readonly rows: TreeRow[] = []
  readonly #revision = ref(0)
  readonly #sortDirections = new Map<string, 'ASC' | 'DESC' | null>()
  readonly #runtimeWidths = new Map<TreeColumn, number>()
  displaySize: number | null = null
  editedRow: TreeRow | null = null
  draggedRow: TreeRow | null = null
  #allSelected = false

  constructor(
    view: TreeView,
    readonly screen: TreeSortScreen,
    readonly ports: TreeColumnPorts = {},
  ) {
    this.view = toRaw(view)
    const columns: AnyTreeColumn[] = []
    const multipleButtons: ScreenButton[] = []
    const screenModel = (screen as { model?: Model }).model
    const model = this.group?.model ?? screenModel ?? new Model('', screen.currentRecord?.model.session ?? {
      context: {}, call: async () => null,
    })
    for (const node of this.view.children) {
      if (node.type === 'field') {
        columns.push(createTreeColumn(model, node, ports))
      } else if (!this.screen.screenReadonly) {
        if (Number(node.attributes.multiple ?? 0)) {
          multipleButtons.push({ ...node.attributes, name: String(node.attributes.name ?? '') })
        } else {
          columns.push(new ButtonTreeColumn(node.attributes))
        }
      }
    }
    this.columns = columns
    this.multipleButtons = multipleButtons
    this.fields = [...new Set(viewFields(this.view))]
    this.updateVisibleColumns()
  }

  get revision(): number {
    return this.#revision.value
  }

  touch(): void {
    this.#revision.value += 1
  }

  get group(): Group | undefined {
    return this.screen.group ?? asRecord(this.screen.records[0])?.group
  }

  get rootRecords(): readonly DataRecord[] {
    return (this.group?.records ?? this.screen.records.map(asRecord)) as readonly DataRecord[]
  }

  get childrenField(): string | null {
    return this.view.childrenField
  }

  get selectionMode(): TreeSelectionMode {
    const attributes = this.screen as ViewScreen & {
      attributes?: { selection_mode?: unknown }
    }
    const value = Number(attributes.attributes?.selection_mode ?? SELECTION_MULTIPLE)
    return value === SELECTION_NONE || value === SELECTION_SINGLE ? value : SELECTION_MULTIPLE
  }

  get editable(): boolean {
    return Boolean(Number(this.view.attributes.editable ?? 0)) && !this.screen.readonly
  }

  get buttons(): readonly ScreenButton[] {
    const columnButtons = this.columns.flatMap(column => column.type === 'button'
      ? [{ ...column.attributes, name: column.name }]
      : [])
    return [...columnButtons, ...this.multipleButtons]
  }

  get fieldColumns(): readonly TreeColumn[] {
    return this.columns.filter((column): column is TreeColumn => column.type === 'field')
  }

  get optionalColumns(): readonly TreeColumn[] {
    const excludeField = this.group?.excludeField
    return this.fieldColumns.filter(column => column.optional && column.name !== excludeField)
  }

  get modelName(): string {
    return this.group?.model.name
      ?? this.screen.modelName ?? this.screen.model_name
      ?? (this.screen as { model?: Model }).model?.name ?? ''
  }

  get newPosition(): number {
    if (this.screen.newPosition !== undefined) return this.screen.newPosition
    if (this.screen.new_position !== undefined) return this.screen.new_position
    for (const [field, direction] of this.screen.order ?? this.screen.defaultOrder ?? []) {
      if (field === 'id' && direction) {
        if (direction.startsWith('DESC')) return 0
        if (direction.startsWith('ASC')) return -1
      }
    }
    return this.group?.parent ? -1 : 0
  }

  columnOccurrence(column: AnyTreeColumn): number {
    return columnOccurrence(this.columns, column)
  }

  #storedWidths(column: TreeColumn): Array<number | null> {
    return treeColumnWidthState[this.modelName]?.[column.name] ?? []
  }

  storedWidth(column: TreeColumn): number | null {
    return this.#storedWidths(column)[this.columnOccurrence(column) - 1] ?? null
  }

  defaultWidth(column: TreeColumn): number {
    const widths: Record<string, number> = {
      integer: 8,
      selection: 9,
      reference: 20,
      one2many: 5,
      many2many: 5,
      boolean: 3,
      binary: 20,
    }
    const widget = typeof column.attributes.widget === 'string' ? column.attributes.widget : 'char'
    let width = widths[widget] ?? 10
    if (column.attributes.symbol) width += 2
    return width
  }

  widthStyle(column: TreeColumn): string {
    const runtime = this.#runtimeWidths.get(column)
    const stored = this.storedWidth(column)
    const xmlWidth = attributeNumber(column.attributes.width)
    if (runtime !== undefined) return `${runtime}px`
    if (stored) return `${stored}px`
    if (xmlWidth) return `${xmlWidth}px`
    const factor = 1 + attributeNumber(column.attributes.expand)
    return `${this.defaultWidth(column) * factor}em`
  }

  setColumnWidth(column: TreeColumn, width: number): void {
    this.#runtimeWidths.set(column, Math.max(0, Math.round(width)))
    this.touch()
  }

  saveColumnWidths(): void {
    const fields: Record<string, Array<number | null>> = {}
    for (const column of this.fieldColumns) {
      if (!column.name) continue
      const width = this.#runtimeWidths.get(column)
      const stored = this.storedWidth(column)
      const custom = (stored ?? attributeNumber(column.attributes.width, 0)) || null
      const value = width !== undefined && column.visible && width !== custom ? width : null
      ;(fields[column.name] ??= []).push(value)
    }
    if (!Object.values(fields).some(widths => widths.some(Boolean))) return
    const modelName = this.modelName
    if (!modelName || !this.group) return
    const model = new Model('ir.ui.view_tree_width', this.group.model.session)
    const screenWidth = typeof window === 'undefined' ? 0 : window.screen.width
    void model.execute('set_width', [modelName, fields, screenWidth], {})
    if (treeColumnWidthState[modelName]) Object.assign(treeColumnWidthState[modelName], fields)
    else treeColumnWidthState[modelName] = fields
  }

  resetColumnWidths(): void {
    const modelName = this.modelName
    if (!modelName || !this.group) return
    const model = new Model('ir.ui.view_tree_width', this.group.model.session)
    const screenWidth = typeof window === 'undefined' ? 0 : window.screen.width
    void model.execute('reset_width', [modelName, screenWidth], {})
    this.#runtimeWidths.clear()
    delete treeColumnWidthState[modelName]
    this.ports.invalidateCache?.(`model.${modelName}.fields_view_get`)
    this.touch()
  }

  saveOptional(store = true): void {
    const fields: Record<string, boolean[]> = {}
    for (const column of this.optionalColumns) {
      ;(fields[column.name] ??= []).push(!column.visible)
    }
    const viewId = this.view.id ?? 'null'
    treeColumnOptionalState[viewId] = fields
    if (!store || !this.group) return
    const model = new Model('ir.ui.view_tree_optional', this.group.model.session)
    void model.execute('set_optional', [this.view.id, fields], {})
  }

  toggleOptionalColumn(column: TreeColumn, visible: boolean, store = true): void {
    if (!this.optionalColumns.includes(column)) return
    column.visible = visible
    this.saveOptional(store)
    this.touch()
  }

  updateVisibleColumns(): void {
    const viewId = this.view.id ?? 'null'
    const savedOptional = structuredClone(treeColumnOptionalState[viewId] ?? {}) as Record<string, boolean[]>
    const context = this.screen.context ?? {}
    const domain = this.screen.attributes?.domain ?? []
    const simplified = simplifyDomain(domain)
    const excludeField = this.group?.excludeField
    for (const column of this.columns) {
      if (!(column instanceof TreeColumn)) {
        column.visible = true
        continue
      }
      let optional: boolean
      const occurrence = this.columnOccurrence(column) - 1
      const saved = savedOptional[column.name]
      if (column.attributes.optional && saved && saved.length > occurrence) {
        optional = saved[occurrence]
      } else {
        optional = Boolean(Number(column.attributes.optional ?? 0))
      }
      let invisible = false
      if (column.attributes.tree_invisible) {
        invisible = Boolean(new Decoder(context).decode(String(column.attributes.tree_invisible)))
      }
      let visible = !optional && !invisible && column.name !== excludeField
      const field = column.field
      if (visible && field && !this.childrenField && simplified.length) {
        const inverted = invertDomain(simplified, column.name)
        if (inverted !== true) {
          const invertedDomain = inverted === false ? [] : simplifyDomain(inverted)
          const singleValue = (field as unknown as { singleValue?: boolean }).singleValue ?? true
          const [unique] = uniqueValue(invertedDomain, singleValue)
          if (unique) visible = false
        }
      }
      column.visible = visible
    }
  }

  childrenOf(record: DataRecord): readonly DataRecord[] {
    const field = this.childrenField
    if (!field || !Object.hasOwn(record.model.fields, field)) return []
    const value = record.fieldGetClient(field)
    if (value instanceof Group) return [...value]
    if (Array.isArray(value)) return value.map(asRecord)
    return []
  }

  nChildren(row: TreeRow | null): number {
    if (!row || !this.childrenField) return this.rows.length
    if (!row.record.getLoaded([this.childrenField])) return 0
    return this.childrenOf(row.record).length
  }

  async hydrateRows(rows: readonly TreeRow[], selected: readonly IdPath[], expanded: readonly IdPath[]): Promise<void> {
    for (const row of rows) {
      row.selected = hasPath(selected, row.idPath)
      if (!this.childrenField) continue
      const idPath = row.idPath
      if (!hasPath(expanded, idPath)) continue
      await row.expand(selected, expanded)
    }
  }

  #construct(extend = false): void {
    if (!extend) this.rows.splice(0, this.rows.length)
    const size = Math.min(this.displaySize ?? this.rootRecords.length, this.rootRecords.length)
    for (const record of this.rootRecords.slice(this.rows.length, size)) {
      this.rows.push(new TreeRow(this, record))
    }
  }

  #rowsMatch(rows: readonly TreeRow[], records: readonly DataRecord[]): boolean {
    if (rows.length !== records.length) return false
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]
      if (row.record !== records[index]) return false
      if (this.childrenField && row.expanded && !this.#rowsMatch(row.rows, this.childrenOf(row.record))) {
        return false
      }
    }
    return true
  }

  #constructRows(): void {
    const size = Math.min(this.displaySize ?? this.rootRecords.length, this.rootRecords.length)
    const records = this.rootRecords.slice(0, size)
    if (!this.childrenField && size > this.rows.length && this.#rowsMatch(this.rows, records.slice(0, this.rows.length))) {
      this.#construct(true)
    } else if (!this.#rowsMatch(this.rows, records)) {
      this.#construct()
    }
  }

  async loadSummaryFields(): Promise<void> {
    const columns = this.fieldColumns.filter(column => Number(column.attributes.sum ?? 0))
    if (!columns.length) return
    await Promise.all(this.rows.flatMap(row => columns.map(column =>
      column.load(row.record).catch(() => undefined))))
  }

  async display(state?: ScreenViewState): Promise<void> {
    this.updateVisibleColumns()
    const group = this.group
    if (this.displaySize === null && this.rootRecords.length) {
      this.displaySize = group?.parent ? 0 : group?.config.displaySize ?? this.rootRecords.length
    }
    if (!this.displaySize && (state?.selected.length || state?.expanded.length)) {
      this.displaySize = group?.config.displaySize ?? this.rootRecords.length
    }
    const expanded = state?.expanded ?? this.expandedPaths
    let selected = state?.selected ?? this.selectedPaths
    if (!state?.selected?.length && this.screen.currentRecord) {
      const record = asRecord(this.screen.currentRecord)
      if (group) {
        const currentPath = record.getPath(group).map(([, id]) => id)
        if (!hasPath(selected, currentPath)) selected = [currentPath]
      }
    }
    const editedRecord = this.editedRow?.record
    const editedColumn = this.editedRow?.editedColumn ?? null
    this.#constructRows()
    await this.hydrateRows(this.rows, selected, expanded)
    if (editedRecord) {
      const editedRow = [...this.walkRows()].find(row => row.record === editedRecord) ?? null
      this.editedRow = editedRow
      if (editedRow) editedRow.editedColumn = editedColumn
    }
    await this.loadSummaryFields()
    this.updateSelectionState()
    this.touch()
  }

  reset(): void {
    this.displaySize = null
    this.rows.splice(0, this.rows.length)
    this.editedRow = null
    this.#allSelected = false
    this.touch()
  }

  findRow(path: IndexPath): TreeRow | null {
    let rows: readonly TreeRow[] = this.rows
    let row: TreeRow | undefined
    for (const index of path) {
      row = rows[index]
      if (!row) return null
      rows = row.rows
      if (!this.childrenField) break
    }
    return row ?? null
  }

  *walkRows(rows: readonly TreeRow[] = this.rows): IterableIterator<TreeRow> {
    for (const row of rows) {
      yield row
      yield* this.walkRows(row.rows)
    }
  }

  get selectedRecords(): readonly DataRecord[] {
    if (this.selectionMode === SELECTION_NONE) return []
    const records: DataRecord[] = []
    for (const row of this.walkRows()) {
      if (row.selected) records.push(row.record)
    }
    if (this.#allSelected) {
      for (const record of this.rootRecords.slice(this.rows.length)) records.push(record)
    }
    return records
  }

  get listedRecords(): readonly DataRecord[] {
    if (!this.childrenField) return [...this.rootRecords]
    const records: DataRecord[] = []
    const append = (rows: readonly TreeRow[]) => {
      for (const row of rows) {
        records.push(row.record)
        if (row.expanded) append(row.rows)
      }
    }
    append(this.rows)
    records.push(...this.rootRecords.slice(this.rows.length))
    return records
  }

  get listedPaths(): readonly IdPath[] {
    if (!this.childrenField) return this.rootRecords.map(record => [record.id])
    const paths: number[][] = []
    const append = (rows: readonly TreeRow[]) => {
      for (const row of rows) {
        paths.push(row.idPath)
        if (row.expanded) append(row.rows)
      }
    }
    append(this.rows)
    paths.push(...this.rootRecords.slice(this.rows.length).map(record => [record.id]))
    return paths
  }

  get selectedPaths(): readonly IdPath[] {
    const paths: number[][] = []
    for (const row of this.walkRows()) {
      if (row.selected) paths.push(row.idPath)
    }
    if (this.#allSelected) {
      paths.push(...this.rootRecords.slice(this.rows.length).map(record => [record.id]))
    }
    return paths
  }

  get expandedPaths(): readonly IdPath[] {
    const paths: number[][] = []
    for (const row of this.walkRows()) {
      if (row.expanded) paths.push(row.idPath)
    }
    return paths
  }

  get rowPaths(): readonly string[] {
    return [...this.walkRows()].map(row => row.path)
  }

  get selectionState(): 'none' | 'some' | 'all' {
    if (!this.selectedRecords.length) return 'none'
    const rowList = [...this.walkRows()]
    if (this.rows.length && this.rows.every(row => row.selected) &&
      this.selectedRecords.length >= rowList.length) return 'all'
    return 'some'
  }

  updateSelectionState(): void {
    this.#allSelected = this.selectionState === 'all'
  }

  selectChanged(record: DataRecord | null): void | boolean | Promise<void | boolean> {
    if (this.screen.selectRecord) return this.screen.selectRecord(record)
    const mutable = this.screen as { currentRecord?: DataRecord | null }
    mutable.currentRecord = record
    return true
  }

  selectRecords(from: DataRecord | null, to: DataRecord | null): void {
    if (!from && to) from = asRecord(this.rows[0]?.record)
    const rows = [...this.walkRows()]
    if (!from || !to) {
      for (const row of rows) row.selected = false
    } else {
      const fromIndex = rows.findIndex(row => row.record === from)
      const toIndex = rows.findIndex(row => row.record === to)
      const start = Math.min(fromIndex, toIndex)
      const end = Math.max(fromIndex, toIndex)
      rows.forEach((row, index) => {
        row.selected = start >= 0 && index >= start && index <= end
      })
    }
    this.#allSelected = false
    this.updateSelectionState()
    this.touch()
  }

  selectRow(row: TreeRow, modifiers: {
    shift?: boolean
    ctrl?: boolean
    meta?: boolean
    ensureSelected?: boolean
  } = {}): void {
    if (this.editable && this.editedRow && this.editedRow !== row) {
      if (!this.editedRow.record.validate(this.fields, false)) return
      void this.saveRow()
    }
    if (this.selectionMode === SELECTION_NONE) {
      this.selectChanged(row.record)
      if (!modifiers.ensureSelected) void this.screen.activateRow?.()
      return
    }
    if (modifiers.ensureSelected && row.selected) {
      this.selectChanged(row.record)
      return
    }
    let current: DataRecord | null = null
    if (modifiers.shift && this.selectionMode !== SELECTION_SINGLE) {
      current = asRecord(this.screen.currentRecord)
      this.selectRecords(current, row.record)
    } else {
      const selected = row.selected
      if (!(modifiers.ctrl || modifiers.meta) || this.selectionMode === SELECTION_SINGLE) {
        this.selectRecords(null, null)
      }
      row.selected = !selected
      this.touch()
    }
    if (row.selected) this.selectChanged(row.record)
    else this.selectChanged(this.selectedRecords[0] ?? null)
    if (current) this.selectChanged(current)
    this.updateSelectionState()
  }

  setRowSelection(row: TreeRow, selected: boolean): void | boolean | Promise<void | boolean> {
    if (this.selectionMode === SELECTION_NONE) return false
    if (this.selectionMode === SELECTION_SINGLE) this.selectRecords(null, null)
    row.selected = selected
    const result = selected
      ? this.selectChanged(row.record)
      : this.selectChanged(this.selectedRecords[0] ?? null)
    this.updateSelectionState()
    this.touch()
    return result
  }

  selectAll(checked: boolean): void {
    for (const row of this.walkRows()) row.selected = checked
    this.#allSelected = checked
    this.selectChanged(checked ? this.rows[0]?.record ?? null : null)
    this.touch()
  }

  async activateRow(row: TreeRow): Promise<void> {
    if (this.editable) {
      this.editRow(row)
      return
    }
    const selected = this.selectionMode === SELECTION_NONE
      ? await this.selectChanged(row.record)
      : await this.setRowSelection(row, true)
    if (selected === false || !row.selected && this.selectionMode !== SELECTION_NONE) return
    await this.screen.activateRow?.()
  }

  editRow(row: TreeRow | null, column: number | null = null): void {
    if (!this.editable || this.editedRow === row) return
    if (this.editedRow) this.editedRow.editedColumn = null
    this.editedRow = row
    if (row) {
      row.editedColumn = column ?? row.editedColumn ?? row.nextColumn(null, true)
    }
    this.touch()
  }

  editCell(row: TreeRow, column: number): void {
    if (!this.editable) return
    const editable = row.nextColumn(column - 1, true)
    if (editable !== column) return
    if (this.editedRow && this.editedRow !== row) {
      if (!this.editedRow.record.validate(this.fields, false)) return
      void this.saveRow()
    }
    if (this.editedRow === row) row.editedColumn = column
    else this.editRow(row, column)
    this.touch()
  }

  async saveRow(): Promise<boolean> {
    const row = this.editedRow
    if (!this.editable || !row) return true
    if (!row.record.validate(this.fields, false)) {
      const invalid = row.record.invalidFields()
      const invalidIndex = this.columns.findIndex(candidate =>
        candidate instanceof TreeColumn && Object.hasOwn(invalid, candidate.name))
      if (invalidIndex >= 0) row.editedColumn = invalidIndex
      this.touch()
      return false
    }
    const group = row.record.group
    if (!group.parent) await row.record.save()
    else if (this.screen.attributes?.pre_validate) await row.record.preValidate()
    return true
  }

  #adjacentRow(row: TreeRow, direction: 1 | -1): TreeRow | null {
    const rows = [...this.walkRows()]
    const index = rows.indexOf(row)
    return index < 0 ? null : rows[index + direction] ?? null
  }

  async editKeyPress(row: TreeRow, columnIndex: number, event: KeyboardEvent): Promise<void> {
    if (!this.editable || this.editedRow !== row || row.editedColumn === null) return
    if (!['Tab', 'ArrowUp', 'ArrowDown', 'Escape', 'Enter'].includes(event.key)) return
    if (row.editedColumn !== columnIndex) row.editedColumn = columnIndex
    event.preventDefault()
    const column = this.columns[row.editedColumn]
    if (!(column instanceof TreeColumn) || !column.field) return
    if (!column.field.validate(row.record)) return

    if (event.key === 'Tab') {
      const next = row.nextColumn(row.editedColumn, true, event.shiftKey ? -1 : 1)
      if (next !== null) row.editedColumn = next
      this.touch()
      return
    }
    if (event.key === 'Escape') {
      this.editRow(null)
      return
    }

    let nextColumn = row.editedColumn
    if (!row.record.validate(this.fields, false)) {
      const invalid = row.record.invalidFields()
      const invalidIndex = this.columns.findIndex(candidate =>
        candidate instanceof TreeColumn && Object.hasOwn(invalid, candidate.name))
      if (invalidIndex >= 0) nextColumn = invalidIndex
      row.editedColumn = nextColumn
      this.touch()
      return
    }

    let saved: Promise<unknown> = Promise.resolve()
    if (!row.record.group.parent) saved = row.record.save()
    else if (this.screen.attributes?.pre_validate) saved = row.record.preValidate()

    let nextRow: TreeRow | null
    if (event.key === 'ArrowUp') nextRow = this.#adjacentRow(row, -1)
    else if (event.key === 'ArrowDown') nextRow = this.#adjacentRow(row, 1)
    else nextRow = this.#adjacentRow(row, this.newPosition === -1 ? 1 : -1)

    const createAtBoundary = !nextRow && (
      event.key === 'Enter'
      || (event.key === 'ArrowUp' && this.newPosition === 0)
      || (event.key === 'ArrowDown' && this.newPosition === -1)
    )
    if (createAtBoundary) {
      const limit = this.screen.sizeLimit ?? this.screen.size_limit ?? null
      const atLimit = limit !== null && (this.group?.length ?? 0) >= limit
      const creatable = this.screen.creatable !== false
      if (creatable && !atLimit) {
        const factory = this.screen.newRecord?.bind(this.screen) ?? this.screen.new_?.bind(this.screen)
        if (factory) {
          const created = await saved.then(() => factory())
          const sequence = this.view.attributes.sequence
          if (created && typeof sequence === 'string' && sequence) {
            await created.group.setSequence(sequence, this.newPosition)
          }
          if (created) {
            await this.display()
            const createdRow = [...this.walkRows()].find(candidate => candidate.record === created)
            if (createdRow) this.editRow(createdRow)
          }
          return
        }
      }
    }
    if (!nextRow) return
    await saved
    nextRow.editedColumn = nextColumn
    this.editRow(nextRow, nextColumn)
  }

  async expandRow(row: TreeRow): Promise<void> {
    await row.expand()
  }

  collapseRow(row: TreeRow): void {
    row.collapse()
  }

  async toggleRow(row: TreeRow): Promise<void> {
    await row.toggle()
  }

  expanderAction: 'more' | 'less' = 'more'

  async unfold(expand = this.expanderAction === 'more'): Promise<void> {
    const visit = async (rows: readonly TreeRow[]) => {
      for (const row of rows) {
        if (row.selected) {
          if (expand && !row.expanded) await row.expand()
          else if (!expand && row.expanded) row.collapse()
        }
        await visit(row.rows)
      }
    }
    await visit(this.rows)
    this.expanderAction = expand ? 'less' : 'more'
    this.touch()
  }

  async expandToPath(path: IndexPath, selected: readonly IdPath[] = []): Promise<void> {
    const [index, ...rest] = path
    const row = this.rows[index]
    if (row) await row.expandToPath(rest, selected)
  }

  get draggable(): boolean {
    if (this.screen.readonly) return false
    return Boolean(this.view.attributes.sequence || this.childrenField)
  }

  #rowsOf(parent: TreeRow | null): TreeRow[] {
    return parent ? parent.rows : this.rows
  }

  #containsRow(row: TreeRow, candidate: TreeRow | null): boolean {
    let current = candidate
    while (current) {
      if (current === row) return true
      current = current.parent
    }
    return false
  }

  async #groupFor(parent: TreeRow | null): Promise<Group | undefined> {
    if (!parent) return this.group
    const field = this.childrenField
    if (!field) return undefined
    return parent.record.childrenGroup(field)
  }

  async moveRow(row: TreeRow, parent: TreeRow | null, position: number): Promise<TreeRowMove | null> {
    if (!this.draggable || this.#containsRow(row, parent)) return null
    const originParent = row.parent
    const originRows = this.#rowsOf(originParent)
    const originPosition = originRows.indexOf(row)
    if (originPosition < 0) return null
    const destinationRows = this.#rowsOf(parent)
    const originGroup = row.record.group
    const destinationGroup = await this.#groupFor(parent)
    if (!destinationGroup) return null

    let destination = Math.max(0, Math.min(position, destinationRows.length))
    if (originRows === destinationRows && originPosition < destination) destination -= 1
    originRows.splice(originPosition, 1)
    destinationRows.splice(destination, 0, row)
    row.parent = parent
    originGroup.moveRecord(row.record, destinationGroup, position)

    const sequence = this.view.attributes.sequence
    if (typeof sequence === 'string' && sequence) {
      await destinationGroup.setSequence(sequence, this.newPosition)
    }
    this.touch()
    return {
      record: row.record,
      from: { parent: originParent, position: originPosition, group: originGroup },
      to: { parent, position: destination, group: destinationGroup },
    }
  }

  dragRow(row: TreeRow): void {
    if (this.draggable) this.draggedRow = row
  }

  async dropRow(target: TreeRow, modifiers: { shift?: boolean; ctrl?: boolean; meta?: boolean } = {}): Promise<TreeRowMove | null> {
    const row = this.draggedRow
    this.draggedRow = null
    if (!row || row === target) return null
    if ((modifiers.ctrl || modifiers.meta) && this.childrenField) {
      return this.moveRow(row, target, target.rows.length)
    }
    const parent = target.parent
    const rows = this.#rowsOf(parent)
    const position = rows.indexOf(target) + (modifiers.shift ? 1 : 0)
    return this.moveRow(row, parent, Math.max(0, position))
  }

  async focus(newRecord = false, resetView = false): Promise<void> {
    const group = this.group
    const record = asRecord(this.screen.currentRecord)
    if (!group || !record) return
    const path = record.getIndexPath(group)
    if (!path.length) return
    let rebuild = false
    if (newRecord || this.rows.length <= path[0]) {
      this.displaySize = group.length
      rebuild = true
    }
    if (resetView) {
      await this.display({
        selected: [record.getPath(group).map(([, id]) => id)],
        expanded: this.expandedPaths,
      })
    } else if (rebuild || (this.displaySize !== null && this.displaySize < group.length)) {
      await this.display()
    }
    if (path.length > 1) {
      await this.rows[path[0]]?.expandToPath(path.slice(1), [
        record.getPath(group).map(([, id]) => id),
      ])
    }
    if (newRecord && this.editable) {
      const row = this.findRow(path)
      if (row) {
        this.editRow(row)
        return
      }
    }
    this.touch()
  }

  sortDirection(name: string): 'ASC' | 'DESC' | null {
    return this.#sortDirections.get(name) ?? null
  }

  #nextOrder(name: string): SearchOrder | null {
    const current = this.sortDirection(name)
    const next = current === 'ASC' ? 'DESC' : current === 'DESC' ? null : 'ASC'
    this.#sortDirections.set(name, next)
    for (const key of this.#sortDirections.keys()) {
      if (key !== name) this.#sortDirections.set(key, null)
    }
    const defaultOrder = this.screen.defaultOrder
    return next === null ? defaultOrder ?? null : [[name, next]]
  }

  async sortByColumn(column: TreeColumn): Promise<SearchOrder | null> {
    if (!column.sortable || !column.name) return this.screen.order ?? null
    const currentOrder = this.screen.order
    if (!this.#sortDirections.size && currentOrder?.length === 1) {
      const [field, direction] = currentOrder[0]
      this.#sortDirections.set(field, direction?.startsWith('ASC') ? 'ASC'
        : direction?.startsWith('DESC') ? 'DESC' : null)
    }
    const order = this.#nextOrder(column.name)
    const screen = this.screen as TreeSortScreen
    if ('order' in screen) (screen as { order: SearchOrder | null }).order = order
    const group = this.group
    if (!group) {
      this.touch()
      return order
    }

    if (this.screen.searchFilter) {
      const hasUnsaved = group.records.some(record => record.id < 0)
      const allLoaded = this.screen.searchCount !== undefined && this.screen.searchCount === group.length
      const localOrder = hasUnsaved || allLoaded || Boolean(group.parent)
      const ids = await this.screen.searchFilter(this.screen.searchText ?? '', localOrder)
      if (localOrder) {
        const position = new Map(ids.map((id, index) => [id, index]))
        group.sort((left, right) =>
          (position.get(left.id) ?? ids.length) - (position.get(right.id) ?? ids.length))
      }
    } else {
      const direction = this.sortDirection(column.name)
      if (direction) {
        const sign = direction === 'ASC' ? 1 : -1
        group.sort((left, right) => sign * compareValues(
          column.field?.get(left), column.field?.get(right),
        ))
      } else if (!this.screen.defaultOrder?.length) {
        group.sort((left, right) => left.id - right.id)
      }
    }
    await this.display()
    return order
  }

  #summaryFormat(column: TreeColumn, total: number | Duration | null, digits: number | null, record: DataRecord | undefined): string {
    if (total instanceof Duration) {
      const field = column.field as {
        converter?: (group: Group) => Parameters<typeof formatDuration>[1]
      } | undefined
      const group = this.group ?? record?.group
      return formatDuration(total, group ? field?.converter?.(group) : undefined)
    }
    const language = record?.getContext().language
    const locale = typeof language === 'string' && language ? language.replaceAll('_', '-') : 'en'
    const options: Intl.NumberFormatOptions = digits === null ? {} : {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }
    return (total ?? 0).toLocaleString(locale, options)
  }

  get summaries(): readonly TreeSummary[] {
    const result: TreeSummary[] = []
    const selectedRecords = new Set(this.selectedRecords)
    for (const column of this.fieldColumns) {
      if (!Number(column.attributes.sum ?? 0) || !column.field) continue
      let loaded = true
      let total: number | Duration | null = null
      let selected: number | Duration | null = null
      let digits: number | null = 0
      for (const record of this.rootRecords) {
        if (!record.getLoaded([column.name]) && record.id >= 0) {
          loaded = false
          break
        }
        const raw = column.field.get(record)
        if (raw === null || raw === undefined) continue
        if (raw instanceof Duration) {
          const currentTotal: unknown = total
          total = currentTotal instanceof Duration
            ? new Duration({ seconds: currentTotal.asSeconds() + raw.asSeconds() }) : raw
          if (selectedRecords.has(record)) {
            const currentSelected: unknown = selected
            selected = currentSelected instanceof Duration
              ? new Duration({ seconds: currentSelected.asSeconds() + raw.asSeconds() }) : raw
          }
          digits = null
          continue
        }
        const value = numericValue(raw)
        if (value === null) continue
        total = (typeof total === 'number' ? total : 0) + value
        if (selectedRecords.has(record)) selected = (typeof selected === 'number' ? selected : 0) + value
        const withDigits = column.field as {
          digits?: (record: DataRecord) => readonly [number | null, number | null] | undefined
        }
        const fieldDigits = withDigits.digits?.(record)
        if (digits !== null) digits = fieldDigits?.[1] == null ? null : Math.max(digits, fieldDigits[1])
      }
      const formattedSelected = loaded ? this.#summaryFormat(column, selected, digits, this.rootRecords[0]) : '-'
      const formattedTotal = loaded ? this.#summaryFormat(column, total, digits, this.rootRecords[0]) : '-'
      const text = loaded ? `${formattedSelected}\n${formattedTotal}` : '-'
      result.push({ column, name: column.name, label: column.label, loaded, total, selected, formattedSelected, formattedTotal, text })
    }
    return result
  }

  async clickButton(column: ButtonTreeColumn, record: DataRecord): Promise<void> {
    if (!Object.hasOwn(column.attributes, 'name')) return
    const states = record.exprEval(column.attributes.states ?? {}) as {
      invisible?: boolean
      readonly?: boolean
    }
    if (states.invisible || states.readonly) return
    if (this.screen.currentRecord !== record) {
      const row = [...this.walkRows()].find(candidate => candidate.record === record)
      if (row) this.selectRow(row)
      else this.selectChanged(record)
      return
    }
    await this.screen.executeButton?.({
      ...column.attributes,
      name: column.name,
    })
  }

  async clickMultipleButton(button: ScreenButton): Promise<void> {
    await this.screen.executeButton?.(button)
  }
}
