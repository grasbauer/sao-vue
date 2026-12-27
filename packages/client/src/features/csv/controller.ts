/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Framework-free CSV import/export controllers ported from sao/src/window.js and tab.js.
import { downloadFile } from '@sao-vue/sdk'
import { localeDateFormat } from '@sao-vue/sdk'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import type { DataSession, FieldDescription } from '@sao-vue/sdk'
import type { Domain } from '@sao-vue/sdk'
import { stringifyRpc } from '@sao-vue/sdk'
import type { RpcObject, RpcValue } from '@sao-vue/sdk'
import type { ScreenController } from '../../screens/controller'
import { viewFields } from '../../screens/view'
import { InfoBar } from '../../window/InfoBar'
import {
  CSV_ENCODINGS,
  defaultCsvDialect,
  expandExportPath,
  expandImportPath,
  importRows,
  parseCsv,
  populateExportFields,
  populateImportFields,
  serializeExportRows,
  validateCsvDialect,
} from './model'
import type {
  CsvDialect,
  CsvLanguage,
  ExportFieldNode,
  ImportFieldNode,
} from './model'

export { CSV_ENCODINGS }

export interface CsvControllerOptions {
  readonly locale?: Locale
  readonly platform?: string
  readonly database?: string
  readonly searchText?: string
  readonly warning?: (message: string, title: string) => void | Promise<void>
  readonly message?: (message: string) => void | Promise<void>
  readonly ask?: (question: string, name: string) => Promise<string | undefined>
  readonly confirm?: (message: string) => Promise<boolean>
  readonly download?: (csv: string, filename: string) => void
  readonly clearToolbarCache?: (model: string) => void
  readonly onClose?: () => void
}

export interface SelectedCsvField {
  readonly path: string
  readonly label: string
}

function asRecords(value: RpcValue): readonly Record<string, RpcValue>[] {
  return Array.isArray(value) ? value.filter((entry): entry is Record<string, RpcValue> =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry)) : []
}

function asLanguages(value: RpcValue): CsvLanguage[] {
  return asRecords(value).flatMap(entry =>
    typeof entry.code === 'string' && typeof entry.name === 'string'
      ? [{ code: entry.code, name: entry.name }]
      : [])
}

function isEmptyObject(value: RpcObject): boolean {
  return Object.keys(value).length === 0
}

let nextCsvControllerId = 0

abstract class CsvBaseController<Node extends ImportFieldNode | ExportFieldNode> {
  readonly id = ++nextCsvControllerId
  readonly infoBar = new InfoBar()
  readonly locale: Locale
  readonly encodings = CSV_ENCODINGS
  readonly dialect: CsvDialect
  readonly fieldsIndex: Record<string, Node> = {}
  readonly rootFields: Record<string, Node> = {}
  readonly selectedFields: SelectedCsvField[] = []
  languages: readonly CsvLanguage[] = []
  opened = false
  closed = false
  busy = false
  readonly #listeners = new Set<() => void>()
  readonly #fieldsData = new Map<string, Readonly<Record<string, FieldDescription>>>()

  constructor(
    readonly screen: ScreenController,
    readonly title: string,
    readonly options: CsvControllerOptions = {},
  ) {
    this.locale = options.locale ?? english
    this.dialect = defaultCsvDialect(options.platform)
  }

  get session(): DataSession {
    return this.screen.model.session
  }

  get context(): RpcObject {
    return this.screen.context
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  protected changed(): void {
    for (const listener of this.#listeners) listener()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.changed()
    this.options.onClose?.()
  }

  protected clearToolbarCache(): void {
    this.session.clearCache?.(`model.${this.screen.model.name}.view_toolbar_get`)
    this.options.clearToolbarCache?.(this.screen.model.name)
  }

  async open(): Promise<void> {
    if (this.opened) return
    this.opened = true
    this.languages = asLanguages(await this.session.call({
      method: 'model.ir.lang.search_read',
      params: [[['translatable', '=', true]], 0, null, null, ['code', 'name']],
      context: {},
    }))
    this.populateRoot(await this.loadFields(this.screen.model.name))
    this.changed()
  }

  protected abstract populateRoot(fields: Readonly<Record<string, FieldDescription>>): void

  async loadFields(model: string): Promise<Readonly<Record<string, FieldDescription>>> {
    const cached = this.#fieldsData.get(model)
    if (cached) return cached
    const result = await this.session.call({
      method: `model.${model}.fields_get`,
      params: [],
      context: this.context,
    })
    const fields = result && typeof result === 'object' && !Array.isArray(result)
      ? result as Record<string, FieldDescription>
      : {}
    this.#fieldsData.set(model, fields)
    return fields
  }

  setDialect(part: Partial<CsvDialect>): void {
    Object.assign(this.dialect, part)
    validateCsvDialect(this.dialect)
    this.changed()
  }

  addSelected(path: string, label: string): void {
    if (!path || this.selectedFields.some(field => field.path === path)) return
    this.selectedFields.push({ path, label })
    this.changed()
  }

  removeSelected(paths: readonly string[]): void {
    const remove = new Set(paths)
    for (let index = this.selectedFields.length - 1; index >= 0; index--) {
      if (remove.has(this.selectedFields[index].path)) this.selectedFields.splice(index, 1)
    }
    this.changed()
  }

  clearSelected(): void {
    this.selectedFields.length = 0
    this.changed()
  }

  moveSelected(source: number, target: number): void {
    if (source === target || source < 0 || target < 0
      || source >= this.selectedFields.length || target >= this.selectedFields.length) return
    this.selectedFields.splice(target, 0, ...this.selectedFields.splice(source, 1))
    this.changed()
  }

  protected async warn(message: string, title: string): Promise<void> {
    this.infoBar.add(message, 'warning')
    await this.options.warning?.(message, title)
  }

  protected async notice(message: string): Promise<void> {
    this.infoBar.add(message, 'info')
    try {
      await this.options.message?.(message)
    } catch {
      // The operation already succeeded; dismissing its notice is not a failure.
    }
  }
}

export class CsvImportController extends CsvBaseController<ImportFieldNode> {
  readonly invertedIndex: Record<string, string> = {}
  linesToSkip = 0

  constructor(
    screen: ScreenController,
    title: string,
    options: CsvControllerOptions = {},
  ) {
    super(screen, (options.locale ?? english).gettext('CSV Import: %1', title), options)
  }

  protected populateRoot(fields: Readonly<Record<string, FieldDescription>>): void {
    populateImportFields(fields, this.languages, this.rootFields, '', '', this.fieldsIndex, this.invertedIndex)
  }

  setLinesToSkip(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError('Lines to skip must be a non-negative integer')
    }
    this.linesToSkip = value
    this.changed()
  }

  async expand(node: ImportFieldNode): Promise<void> {
    if (!node.children || Object.keys(node.children).length || !node.relation) return
    populateImportFields(await this.loadFields(node.relation), this.languages, node.children,
      `${node.field}/`, `${node.name}/`, this.fieldsIndex, this.invertedIndex)
    this.changed()
  }

  async autoSelect(word: string): Promise<boolean> {
    let path: string | undefined
    let label: string | undefined
    if (this.invertedIndex[word]) {
      path = this.invertedIndex[word]
      label = this.fieldsIndex[path]?.name ?? word
    } else if (this.fieldsIndex[word]) {
      path = word
      label = this.fieldsIndex[word].name
    } else {
      const node = await expandImportPath(this.rootFields, word,
        relation => this.loadFields(relation), this.languages, this.fieldsIndex, this.invertedIndex)
      if (node) {
        path = node.field
        label = node.name
      }
    }
    if (!path || !label) {
      await this.warn(
        this.locale.gettext('Unknown column header "%1"', word),
        this.locale.gettext('Error'),
      )
      return false
    }
    this.addSelected(path, label)
    return true
  }

  async autodetect(file: File | undefined): Promise<boolean> {
    if (!file) {
      await this.notice(this.locale.gettext('You must select an import file first.'))
      return false
    }
    this.infoBar.clear()
    try {
      validateCsvDialect(this.dialect)
      const rows = await parseCsv(file, this.dialect, 1)
      const header = rows[0] ?? []
      this.clearSelected()
      this.setLinesToSkip(1)
      for (const word of header.map(String)) {
        if (!await this.autoSelect(word)) return false
      }
      return true
    } catch (error) {
      await this.warn(error instanceof Error ? error.message : String(error), this.locale.gettext('Detection failed'))
      return false
    }
  }

  async importData(rows: readonly unknown[][]): Promise<number | undefined> {
    if (!this.selectedFields.length) {
      await this.warn(this.locale.gettext('You must select fields to import.'), this.locale.gettext('Import failed'))
      return undefined
    }
    this.busy = true
    this.infoBar.clear()
    this.changed()
    try {
      const data = importRows(rows, this.linesToSkip, this.selectedFields.length)
      const count = await this.screen.model.execute<number>('import_data', [
        this.selectedFields.map(field => field.path),
        data as RpcValue,
      ], this.context)
      await this.notice(this.locale.ngettext('%1 record imported', '%1 records imported', count, count))
      return count
    } catch (error) {
      await this.warn(error instanceof Error ? error.message : String(error), this.locale.gettext('Import failed'))
      return undefined
    } finally {
      this.busy = false
      this.changed()
    }
  }

  async importFile(file: File | undefined): Promise<number | undefined> {
    if (!file) {
      await this.notice(this.locale.gettext('You must select an import file first.'))
      return undefined
    }
    if (this.busy) return undefined
    this.busy = true
    this.changed()
    try {
      validateCsvDialect(this.dialect)
      return await this.importData(await parseCsv(file, this.dialect))
    } catch (error) {
      await this.warn(error instanceof Error ? error.message : String(error), this.locale.gettext('Import failed'))
      return undefined
    } finally {
      this.busy = false
      this.changed()
    }
  }
}

export interface PredefinedExport {
  readonly id: number
  readonly name: string
  readonly fields: readonly string[]
  readonly header: boolean
  readonly records: 'selected' | 'listed'
  readonly ignoreSearchLimit: boolean
}

function asPredefinedExports(value: RpcValue): PredefinedExport[] {
  return asRecords(value).flatMap(entry => {
    const exportFields = entry['export_fields.']
    const fields = Array.isArray(exportFields)
      ? exportFields.flatMap(field => field !== null && typeof field === 'object' && !Array.isArray(field)
        && typeof (field as Record<string, RpcValue>).name === 'string'
        ? [(field as Record<string, RpcValue>).name as string]
        : [])
      : []
    return typeof entry.id === 'number' && typeof entry.name === 'string'
      ? [{
        id: entry.id,
        name: entry.name,
        fields,
        header: entry.header !== false,
        records: entry.records === 'selected' ? 'selected' as const : 'listed' as const,
        ignoreSearchLimit: entry.ignore_search_limit === true,
      }]
      : []
  })
}

export interface CsvExportResult {
  readonly csv: string
  readonly data: readonly (readonly RpcValue[])[]
  readonly size: number
  readonly filename: string
}

export class CsvExportController extends CsvBaseController<ExportFieldNode> {
  readonly name: string
  useLocaleFormat = true
  addFieldNames = true
  recordsScope: 'selected' | 'listed'
  ignoreSearchLimit = false
  predefinedExports: PredefinedExport[] = []
  selectedTemplate: number | null = null

  constructor(
    screen: ScreenController,
    title: string,
    private readonly initialNames: readonly string[] = [],
    options: CsvControllerOptions = {},
  ) {
    super(screen, (options.locale ?? english).gettext('CSV Export: %1', title), options)
    this.name = title
    this.recordsScope = !this.screenIsTree && this.screenHasSelected ? 'selected' : 'listed'
  }

  get screenIsTree(): boolean {
    const view = this.screen.currentView
    return view?.type === 'tree' && Boolean(view.childrenField)
  }

  get screenHasSelected(): boolean {
    return this.screen.selectedRecords.length > 0
  }

  protected populateRoot(fields: Readonly<Record<string, FieldDescription>>): void {
    populateExportFields(fields, this.languages, this.locale.gettext.bind(this.locale),
      this.rootFields, '', '', this.fieldsIndex)
  }

  override async open(): Promise<void> {
    await super.open()
    const modelFields = this.screen.model.fields
    for (const name of this.initialNames) {
      const type = modelFields[name]?.description.type
      if (type === 'selection' || type === 'reference') {
        this.selectField(`${name}.translated`)
        if (type === 'reference') this.selectField(`${name}/rec_name`)
      } else {
        this.selectField(name)
      }
    }
    await this.loadPredefinedExports()
    this.changed()
  }

  async expand(node: ExportFieldNode): Promise<void> {
    if (!node.children || Object.keys(node.children).length || !node.relation) return
    populateExportFields(await this.loadFields(node.relation), this.languages,
      this.locale.gettext.bind(this.locale), node.children,
      `${node.path}/`, `${node.longString}/`, this.fieldsIndex)
    this.changed()
  }

  selectField(path: string): boolean {
    const node = this.fieldsIndex[path]
    if (!node) return false
    this.addSelected(path, node.longString)
    return true
  }

  async ensureSelected(path: string): Promise<boolean> {
    if (this.selectField(path)) return true
    const node = await expandExportPath(this.rootFields, path,
      relation => this.loadFields(relation), this.languages,
      this.locale.gettext.bind(this.locale), this.fieldsIndex)
    return node ? this.selectField(node.path) : false
  }

  setRecordsScope(scope: 'selected' | 'listed'): void {
    this.recordsScope = scope
    this.changed()
  }

  setIgnoreSearchLimit(value: boolean): void {
    this.ignoreSearchLimit = value
    this.changed()
  }

  setLocaleFormat(value: boolean): void {
    this.useLocaleFormat = value
    this.changed()
  }

  setAddFieldNames(value: boolean): void {
    this.addFieldNames = value
    this.changed()
  }

  async loadPredefinedExports(): Promise<void> {
    const result = await this.session.call({
      method: 'model.ir.export.get',
      params: [
        this.screen.model.name,
        ['name', 'header', 'records', 'ignore_search_limit', 'export_fields.name'],
      ],
      context: this.context,
    })
    this.predefinedExports = asPredefinedExports(result)
    this.changed()
  }

  async selectTemplate(id: number | null): Promise<void> {
    this.selectedTemplate = id
    if (id === null) {
      this.changed()
      return
    }
    const template = this.predefinedExports.find(entry => entry.id === id)
    if (!template) return
    this.clearSelected()
    for (const path of template.fields) {
      if (!await this.ensureSelected(path)) {
        this.changed()
        return
      }
    }
    this.addFieldNames = template.header
    this.recordsScope = template.records
    this.ignoreSearchLimit = template.ignoreSearchLimit
    this.changed()
  }

  async saveTemplate(): Promise<number | undefined> {
    const fields = this.selectedFields.map(field => field.path)
    if (!fields.length) return undefined
    const selected = this.selectedTemplate === null ? undefined
      : this.predefinedExports.find(entry => entry.id === this.selectedTemplate)
    let name: string | undefined
    if (!selected) {
      name = await this.options.ask?.(
        this.locale.gettext('What is the name of this export?'), 'export')
      if (!name) return undefined
    } else if (!await this.options.confirm?.(
      this.locale.gettext('Override %1 definition?', selected.name))) {
      return undefined
    }
    const values: RpcObject = {
      header: this.addFieldNames,
      records: this.recordsScope,
      ignore_search_limit: this.ignoreSearchLimit,
    }
    let id: number
    if (!selected) {
      const result = await this.session.call({
        method: 'model.ir.export.set',
        params: [{
          ...values,
          name: name ?? '',
          resource: this.screen.model.name,
          export_fields: fields.map(field => ({ name: field })),
        }],
        context: this.context,
      })
      if (typeof result !== 'number') throw new TypeError('Export template did not return an id')
      id = result
    } else {
      await this.session.call({
        method: 'model.ir.export.update',
        params: [selected.id, values, fields],
        context: this.context,
      })
      id = selected.id
      name = selected.name
    }
    const template: PredefinedExport = {
      id,
      name: name ?? '',
      fields,
      header: this.addFieldNames,
      records: this.recordsScope,
      ignoreSearchLimit: this.ignoreSearchLimit,
    }
    const index = this.predefinedExports.findIndex(entry => entry.id === id)
    if (index >= 0) this.predefinedExports.splice(index, 1, template)
    else this.predefinedExports.push(template)
    this.selectedTemplate = id
    this.clearToolbarCache()
    this.changed()
    return id
  }

  async deleteTemplate(): Promise<void> {
    const id = this.selectedTemplate
    if (id === null) return
    await this.session.call({
      method: 'model.ir.export.unset',
      params: [id],
      context: this.context,
    })
    this.predefinedExports = this.predefinedExports.filter(entry => entry.id !== id)
    this.selectedTemplate = null
    this.clearToolbarCache()
    this.changed()
  }

  #listedParameters(): readonly [RpcValue, readonly string[], boolean] | readonly [Domain, readonly string[], number, number | null, RpcValue, boolean] {
    const fields = this.selectedFields.map(field => field.path)
    const header = this.addFieldNames
    if (this.recordsScope === 'selected') {
      return [this.screen.selectedRecords.map(record => record.id), fields, header]
    }
    if (this.screenIsTree) {
      return [this.screen.listedRecords.map(record => record.id), fields, header]
    }
    const screenWithDomain = this.screen as ScreenController & {
      searchDomain?(text?: string, withTab?: boolean): Domain
    }
    const domain = screenWithDomain.searchDomain
      ? screenWithDomain.searchDomain(this.options.searchText ?? this.screen.searchText)
      : this.screen.attributes.domain ?? []
    const ignore = this.ignoreSearchLimit
    return [
      domain,
      fields,
      ignore ? 0 : this.screen.page.offset,
      ignore ? null : this.screen.limit,
      this.screen.order as RpcValue,
      header,
    ]
  }

  async exportCsv(): Promise<CsvExportResult | undefined> {
    if (!this.selectedFields.length) {
      await this.warn(this.locale.gettext('You must select fields to export.'), this.locale.gettext('Export failed'))
      return undefined
    }
    this.busy = true
    this.infoBar.clear()
    this.changed()
    try {
      const parameters = this.#listedParameters()
      const listed = parameters.length === 3
      const method = listed ? 'export_data' : 'export_data_domain'
      const data = await this.screen.model.execute<readonly (readonly RpcValue[])[]>(
        method, parameters as unknown as RpcValue[], this.context)
      const paths = this.recordsScope === 'selected'
        ? this.screen.selectedPaths
        : this.screenIsTree ? this.screen.listedPaths : undefined
      const rows = Array.isArray(data) ? data : []
      const context = this.context
      const csv = serializeExportRows(rows, paths, this.dialect, {
        localeFormat: this.useLocaleFormat,
        language: this.locale.language,
        dateFormat: typeof context.date_format === 'string'
          ? context.date_format
          : localeDateFormat(this.screen.model.session.locale) ?? '%x',
        timeFormat: '%X',
      }, this.options.platform)
      const filename = `${this.name}.csv`
      if (this.options.download) this.options.download(csv, filename)
      else if (typeof window !== 'undefined') downloadFile(csv, filename, { type: 'text/csv;charset=utf-8' })
      const size = rows.length - (this.addFieldNames ? 1 : 0)
      await this.notice(this.locale.ngettext('%1 record saved', '%1 records saved', size, size))
      return { csv, data: rows, size, filename }
    } catch (error) {
      await this.warn(error instanceof Error ? error.message : String(error), this.locale.gettext('Export failed'))
      return undefined
    } finally {
      this.busy = false
      this.changed()
    }
  }

  exportUrl(): string | undefined {
    if (!this.options.database) return undefined
    const path = [
      this.options.database, 'r', 'base', 'data', this.screen.model.name,
    ]
    const query: [string, string][] = []
    let domain: RpcValue
    if (this.recordsScope === 'selected') {
      domain = (this.screen.currentViewController?.selectedRecords ?? []).map(record => record.id)
    } else {
      const screenWithDomain = this.screen as ScreenController & {
        searchDomain?(text?: string, withTab?: boolean): Domain
      }
      domain = (screenWithDomain.searchDomain
        ? screenWithDomain.searchDomain(this.options.searchText ?? this.screen.searchText)
        : this.screen.attributes.domain ?? []) as unknown as RpcValue
      if (!this.ignoreSearchLimit && this.screen.limit !== null) {
        query.push(['s', String(this.screen.limit)])
        query.push(['p', String(Math.floor(this.screen.page.offset / this.screen.limit))])
      }
      if (this.screen.order) {
        for (const expression of this.screen.order) {
          query.push(['o', expression.join(',')])
        }
      }
    }
    query.unshift(['d', stringifyRpc(domain)])
    if (!isEmptyObject(this.screen.localContext)) {
      query.push(['c', stringifyRpc(this.screen.localContext)])
    }
    for (const field of this.selectedFields) query.push(['f', field.path])
    query.push(['dl', this.dialect.delimiter], ['qc', this.dialect.quoteChar])
    if (!this.addFieldNames) query.push(['h', '0'])
    if (this.useLocaleFormat) query.push(['loc', '1'])
    const text = query.map(pair => pair.map(encodeURIComponent).join('=')).join('&')
    return `${path.map(encodeURIComponent).join('/')}?${text}`
  }
}

export function csvFieldNamesForScreen(screen: ScreenController): readonly string[] {
  const controllerFields = screen.currentViewController?.fields
  if (controllerFields?.length) return controllerFields
  return screen.currentView ? viewFields(screen.currentView) : []
}

export interface CsvToolbarExport {
  readonly name: string
  readonly header: boolean
  readonly records: 'selected' | 'listed'
  readonly export_fields?: readonly { readonly name: string }[]
  readonly 'export_fields.'?: readonly { readonly name: string }[]
}

// Direct predefined export used by toolbar entries in sao/src/tab.js.
export async function exportPredefinedCsv(
  screen: ScreenController,
  template: CsvToolbarExport,
  options: Pick<CsvControllerOptions, 'platform' | 'download'> = {},
): Promise<CsvExportResult> {
  const source = template.records === 'selected' ? screen.selectedRecords : screen.listedRecords
  const ids = source.map(record => record.id)
  const fields = (template['export_fields.'] ?? template.export_fields ?? []).map(field => field.name)
  const data = await screen.model.execute<readonly (readonly RpcValue[])[]>(
    'export_data', [ids, fields, template.header], screen.context)
  const rows = Array.isArray(data) ? data : []
  const platform = options.platform ?? globalThis.navigator?.platform ?? ''
  const csv = serializeExportRows(rows, undefined, {
    delimiter: defaultCsvDialect(platform).delimiter,
    quoteChar: '"',
  }, { localeFormat: false }, platform)
  const result: CsvExportResult = {
    csv,
    data: rows,
    size: rows.length - (template.header ? 1 : 0),
    filename: `${template.name}.csv`,
  }
  if (options.download) options.download(csv, result.filename)
  else if (typeof window !== 'undefined') downloadFile(csv, result.filename, { type: 'text/csv;charset=utf-8' })
  return result
}
