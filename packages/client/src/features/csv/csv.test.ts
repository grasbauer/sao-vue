// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { Decimal } from '@sao-vue/sdk'
import { Duration } from '@sao-vue/sdk'
import { DateOnly, DateTime } from '@sao-vue/sdk'
import { Model } from '@sao-vue/sdk'
import type { DataSession, FieldDescription } from '@sao-vue/sdk'
import type { RpcValue } from '@sao-vue/sdk'
import type { RpcRequest } from '@sao-vue/sdk'
import type { ScreenController } from '../../screens/controller'
import { CsvExportController, CsvImportController, exportPredefinedCsv } from './controller'
import { CsvDialogs, workspaceCsvPorts } from './dialogs'
import {
  BOM_UTF8,
  defaultCsvDialect,
  formatExportRow,
  importRows,
  parseCsv,
  populateExportFields,
  populateImportFields,
  serializeExportRows,
  unparseCsv,
} from './model'

const rootFields: Record<string, FieldDescription> = {
  id: { name: 'id', type: 'integer', string: 'ID', readonly: true },
  name: { name: 'name', type: 'char', string: 'Name', translate: true },
  state: { name: 'state', type: 'selection', string: 'State' },
  parent: { name: 'parent', type: 'reference', string: 'Parent', relation: 'test.record' },
  lines: { name: 'lines', type: 'one2many', string: 'Lines', relation: 'test.line' },
  readonly_note: { name: 'readonly_note', type: 'char', string: 'Readonly', readonly: true },
}

const lineFields: Record<string, FieldDescription> = {
  name: { name: 'name', type: 'char', string: 'Line Name', translate: true },
  amount: { name: 'amount', type: 'float', string: 'Amount' },
}

const languages = [{ code: 'en', name: 'English' }, { code: 'de', name: 'German' }]

function csvFile(text: string | Uint8Array, name = 'input.csv'): File {
  return new File([text as BlobPart], name, { type: 'text/csv' })
}

describe('CSV dialects and row conversion', () => {
  it('parses and serializes custom delimiters and quote characters', async () => {
    const rows = [['Name', 'Note'], ['Alpha; one', 'uses "quotes"']]
    const csv = unparseCsv(rows, { delimiter: ';', quoteChar: "'" }, 'Linux')
    expect(csv).toBe("Name;Note\r\n'Alpha; one';'uses \"quotes\"'")
    await expect(parseCsv(csv, { delimiter: ';', quoteChar: "'", encoding: 'utf-8' })).resolves.toEqual(rows)
  })

  it('decodes legacy Windows encoding and writes the UTF-8 BOM on Windows', async () => {
    const bytes = Uint8Array.of(0x4e, 0xe4, 0x6d, 0x65, 0x0d, 0x0a, 0x41)
    const rows = await parseCsv(csvFile(bytes), { delimiter: ',', quoteChar: '"', encoding: 'cp1252' })
    expect(rows).toEqual([['Näme'], ['A']])
    expect(unparseCsv([['A']], { delimiter: ';', quoteChar: '"' }, 'Windows_NT')).toBe(`${BOM_UTF8}A`)
    expect(defaultCsvDialect('Windows_NT')).toMatchObject({ delimiter: ';', encoding: 'cp1252' })
  })

  it('rejects malformed input, inconsistent rows and unsupported encodings', async () => {
    await expect(parseCsv('name\n"unterminated', { delimiter: ',', quoteChar: '"', encoding: 'utf-8' }))
      .rejects.toThrow()
    expect(() => importRows([['a', 'b'], ['1']], 1, 2)).toThrow('expected 2')
    expect(() => importRows([['a']], -1, 1)).toThrow('non-negative')
    await expect(parseCsv('a', { delimiter: ',', quoteChar: '"', encoding: 'not-an-encoding' }))
      .rejects.toThrow('Unsupported CSV encoding')
  })

  it('keeps round-trip rows when the final line has no newline', () => {
    const rows = [['Name'], ['Alpha'], ['Beta']]
    expect(importRows(rows, 1, 1)).toEqual([['Alpha'], ['Beta']])
    expect(importRows([...rows, ['']], 1, 1)).toEqual([['Alpha'], ['Beta']])
  })

  it('formats temporal, numeric, boolean, binary and indented values like upstream', () => {
    const datetime = DateTime.fromUTC({ year: 2020, month: 0, day: 2, hour: 3, minute: 4, second: 5, millisecond: 123 })
    const date = new DateOnly({ year: 2020, month: 0, day: 2 })
    const duration = new Duration({ hours: 1, minutes: 30 })
    const decimal = new Decimal('12345.50')
    const bytes = Uint8Array.of(65, 66)
    expect(formatExportRow([datetime, date, duration, decimal, true, bytes], 0, {
      localeFormat: false,
    })).toEqual(['2020-01-02 03:04:05', date, 5400, decimal, 1, 'QUI='])
    const localized = formatExportRow(['root', 12345.5, duration], 2, {
      localeFormat: true,
      language: 'en-US',
      dateFormat: '%x',
      timeFormat: '%X',
    })
    expect(localized[0]).toBe('    root')
    expect(localized[1]).toBe('12,345.5')
    expect(localized[2]).toBe('01:30')
  })

  it('keeps trailing empty records that contain all import columns', () => {
    const rows = importRows([['', ''], ['']], 0, 2)
    expect(rows).toEqual([['', '']])
  })

  it('serializes export rows as a parseable round-trip file', async () => {
    const csv = serializeExportRows([
      ['Name', 'Amount'],
      ['Alpha', 1.5],
      ['Beta', 2],
    ], undefined, { delimiter: ',', quoteChar: '"' }, { localeFormat: false }, 'Linux')
    expect(csv).toBe('Name,Amount\r\nAlpha,1.5\r\nBeta,2')
    const parsed = importRows(await parseCsv(csv, { delimiter: ',', quoteChar: '"', encoding: 'utf-8' }), 1, 2)
    expect(parsed).toEqual([['Alpha', '1.5'], ['Beta', '2']])
  })
})

describe('CSV field trees', () => {
  it('builds import fields with writable, translatable and one2many children', () => {
    const nodes = populateImportFields(rootFields, languages)
    expect(Object.keys(nodes)).not.toContain('readonly_note')
    expect(nodes.id).toBeDefined()
    expect(nodes.name.children?.['name:lang=de'].field).toBe('name:lang=de')
    expect(nodes.lines.children).toEqual({})
    expect(nodes.state.children).toBeUndefined()
    const wrapped = populateImportFields(rootFields, [{ code: 'de', name: '(German)' }])
    expect(wrapped.name.children?.['name:lang=de'].name).toBe('Name (German)')
  })

  it('builds export variants for selection, reference and translated fields', () => {
    const nodes = populateExportFields(rootFields, languages, message => message)
    expect(nodes['state.translated'].path).toBe('state.translated')
    expect(nodes['parent.translated'].path).toBe('parent.translated')
    expect(nodes['parent/rec_name'].path).toBe('parent/rec_name')
    expect(nodes.name.children?.en.path).toBe('name:lang=en')
    expect(nodes.lines.children).toEqual({})
    const wrapped = populateExportFields(rootFields, [{ code: 'de', name: '(German)' }], message => message)
    expect(wrapped.name.children?.de.longString).toBe('Name (German)')
  })
})

interface Harness {
  screen: ScreenController
  calls: RpcRequest[]
  model: Model
  session: DataSession
}

function harness(options: {
  exportData?: RpcValue
  templateData?: RpcValue
  importCount?: number
  searchDomain?: RpcValue
  languages?: typeof languages
} = {}): Harness {
  const calls: RpcRequest[] = []
  const call = vi.fn<(request: RpcRequest) => Promise<RpcValue>>(async request => {
    calls.push(request)
    const { method } = request
    if (method === 'model.ir.lang.search_read') return options.languages ?? languages
    if (method === 'model.test.record.fields_get') return rootFields as unknown as RpcValue
    if (method === 'model.test.line.fields_get') return lineFields as unknown as RpcValue
    if (method.endsWith('.import_data')) return options.importCount ?? 2
    if (method === 'model.ir.export.get') return options.templateData ?? []
    if (method.endsWith('.export_data') || method.endsWith('.export_data_domain')) return options.exportData ?? []
    if (method === 'model.ir.export.set') return 91
    if (method === 'model.ir.export.update' || method === 'model.ir.export.unset') return null
    throw new Error(`Unexpected RPC ${method}`)
  })
  const session: DataSession = { context: { language: 'en' }, call }
  const model = new Model('test.record', session)
  model.addFields(rootFields)
  const screen = {
    model,
    context: { language: 'en', date_format: '%x' },
    localContext: {},
    currentView: null,
    selectedRecords: [{ id: 1 }, { id: 2 }],
    listedRecords: [{ id: 1 }, { id: 2 }],
    selectedPaths: [],
    listedPaths: [],
    page: { text: '', offset: 20 },
    limit: 10,
    order: [['name', 'ASC']],
    searchText: '',
    attributes: { domain: [] },
    searchDomain: () => options.searchDomain ?? [['active', '=', true]],
  } as unknown as ScreenController
  return { screen, calls, model, session }
}

function methods(calls: RpcRequest[]): string[] {
  return calls.map(call => call.method)
}

describe('CSV import controller', () => {
  it('auto-detects headers, expands nested fields and imports without dropping the final row', async () => {
    const { screen, calls } = harness()
    const controller = new CsvImportController(screen, 'Record')
    await controller.open()
    expect(await controller.autodetect(csvFile('Name\nAlpha\nBeta'))) .toBe(true)
    expect(controller.linesToSkip).toBe(1)
    expect(controller.selectedFields).toEqual([{ path: 'name', label: 'Name' }])
    expect(await controller.importFile(csvFile('Name\nAlpha\nBeta'))).toBe(2)
    const importCall = calls.find(call => call.method.endsWith('.import_data'))
    expect(importCall?.params?.[0]).toEqual(['name'])
    expect(importCall?.params?.[1]).toEqual([['Alpha'], ['Beta']])
  })

  it('auto-detects nested one2many paths and localized labels', async () => {
    const { screen, calls } = harness({ languages: [{ code: 'de', name: '(German)' }] })
    const controller = new CsvImportController(screen, 'Record')
    await controller.open()
    expect(await controller.autoSelect('lines/name')).toBe(true)
    expect(methods(calls)).toContain('model.test.line.fields_get')
    expect(controller.selectedFields[0]).toEqual({ path: 'lines/name', label: 'Lines/Line Name' })
    expect(await controller.autoSelect('Name (German)')).toBe(true)
    expect(controller.selectedFields[1]).toEqual({ path: 'name:lang=de', label: 'Name (German)' })
    expect(await controller.autoSelect('Lines/Line Name (German)')).toBe(true)
    expect(controller.selectedFields[2]).toEqual({ path: 'lines/name:lang=de', label: 'Lines/Line Name (German)' })
    controller.removeSelected(['name:lang=de'])
    expect(await controller.autoSelect('Name ((German))')).toBe(true)
    expect(controller.selectedFields.at(-1)).toEqual({ path: 'name:lang=de', label: 'Name (German)' })
  })

  it('reorders selected fields before import', async () => {
    const { screen, calls } = harness()
    const controller = new CsvImportController(screen, 'Record')
    await controller.open()
    controller.addSelected('name', 'Name')
    controller.addSelected('id', 'ID')
    controller.moveSelected(1, 0)
    expect(controller.selectedFields.map(field => field.path)).toEqual(['id', 'name'])
    await controller.importFile(csvFile('1,Alpha'))
    const importCall = calls.find(call => call.method.endsWith('.import_data'))
    expect(importCall?.params?.[0]).toEqual(['id', 'name'])
  })

  it('keeps a successful import successful when its notice is dismissed', async () => {
    const warning = vi.fn(async () => undefined)
    const message = vi.fn(async () => { throw new Error('dismissed') })
    const { screen, calls } = harness({ importCount: 1 })
    const controller = new CsvImportController(screen, 'Record', { message, warning })
    await controller.open()
    controller.addSelected('name', 'Name')
    controller.setLinesToSkip(0)
    expect(await controller.importFile(csvFile('Alpha'))).toBe(1)
    expect(message).toHaveBeenCalledWith('1 record imported')
    expect(warning).not.toHaveBeenCalled()
    expect(calls.some(call => call.method.endsWith('.import_data'))).toBe(true)
  })

  it('ignores a second import started while the file is still being read', async () => {
    const { screen, calls } = harness()
    const controller = new CsvImportController(screen, 'Record')
    await controller.open()
    controller.addSelected('name', 'Name')
    controller.setLinesToSkip(0)
    const first = controller.importFile(csvFile('Alpha\nBeta'))
    const second = controller.importFile(csvFile('Alpha\nBeta'))
    expect(await first).toBe(2)
    expect(await second).toBeUndefined()
    expect(calls.filter(call => call.method.endsWith('.import_data'))).toHaveLength(1)
  })

  it('reports unknown headers, missing files and invalid row shapes without importing', async () => {
    const { screen, calls } = harness()
    const controller = new CsvImportController(screen, 'Record')
    await controller.open()
    expect(await controller.autodetect(csvFile('Missing\nvalue'))).toBe(false)
    expect(controller.infoBar.messages.map(entry => entry.message)).toContain('Unknown column header "Missing"')
    expect(await controller.autodetect(csvFile('Name\nAlpha'))).toBe(true)
    expect(controller.infoBar.messages.map(entry => entry.message)).not.toContain('Unknown column header "Missing"')
    expect(await controller.importFile(undefined)).toBeUndefined()
    controller.addSelected('name', 'Name')
    controller.setLinesToSkip(0)
    expect(await controller.importFile(csvFile('Name,Extra\nAlpha'))).toBeUndefined()
    expect(methods(calls)).not.toContain('model.test.record.import_data')
  })

  it('parses cp1252 input through the selected encoding before import', async () => {
    const { screen, calls } = harness()
    const controller = new CsvImportController(screen, 'Record')
    await controller.open()
    controller.setDialect({ encoding: 'cp1252' })
    controller.addSelected('name', 'Name')
    controller.setLinesToSkip(1)
    const bytes = Uint8Array.of(0x4e, 0xe4, 0x6d, 0x65, 0x0d, 0x0a, 0x42, 0xe4, 0x72)
    expect(await controller.importFile(csvFile(bytes))).toBe(2)
    const importCall = calls.find(call => call.method.endsWith('.import_data'))
    expect(importCall?.params?.[1]).toEqual([['Bär']])
  })
})

describe('CSV export controller', () => {
  it('preselects typed fields and exports selected records to a CSV file', async () => {
    const exportData = [
      ['Name', 'State'],
      ['Alpha', 'Draft'],
    ]
    const downloads: [string, string][] = []
    const { screen, calls } = harness({ exportData })
    const controller = new CsvExportController(screen, 'Record', ['name', 'state', 'parent'], {
      download: (csv, filename) => downloads.push([csv, filename]),
    })
    await controller.open()
    expect(controller.selectedFields.map(field => field.path)).toEqual([
      'name', 'state.translated', 'parent.translated', 'parent/rec_name',
    ])
    controller.setRecordsScope('selected')
    controller.setLocaleFormat(false)
    const result = await controller.exportCsv()
    const exportCall = calls.find(call => call.method.endsWith('.export_data'))
    expect(exportCall?.params?.[0]).toEqual([1, 2])
    expect(exportCall?.params?.[1]).toEqual(['name', 'state.translated', 'parent.translated', 'parent/rec_name'])
    expect(result?.csv).toBe('Name,State\r\nAlpha,Draft')
    expect(result?.size).toBe(1)
    expect(downloads).toEqual([[result!.csv, 'Record.csv']])
  })

  it('uses listed ids instead of a search domain for hierarchical trees', async () => {
    const { screen, calls } = harness({ exportData: [['Name'], ['Alpha']] })
    const mutable = screen as unknown as { currentView: unknown }
    mutable.currentView = { type: 'tree', childrenField: 'parent' }
    const controller = new CsvExportController(screen, 'Record', [])
    await controller.open()
    controller.addSelected('name', 'Name')
    controller.setRecordsScope('listed')
    await controller.exportCsv()
    const exportCall = calls.find(call => call.method.endsWith('.export_data'))
    expect(exportCall?.params?.[0]).toEqual([1, 2])
    expect(calls.some(call => call.method.endsWith('.export_data_domain'))).toBe(false)
  })

  it('exports listed domains with offset, limit, order and locale settings', async () => {
    const { screen, calls } = harness({ exportData: [['Name'], ['Alpha']] })
    const controller = new CsvExportController(screen, 'Record', [], { download: vi.fn() })
    await controller.open()
    controller.addSelected('name', 'Name')
    controller.setRecordsScope('listed')
    controller.setIgnoreSearchLimit(false)
    await controller.exportCsv()
    const exportCall = calls.find(call => call.method.endsWith('.export_data_domain'))
    expect(exportCall?.params).toEqual([
      [['active', '=', true]], ['name'], 20, 10, [['name', 'ASC']], true,
    ])
  })

  it('loads, selects, saves, updates and deletes predefined export templates', async () => {
    const templateData = [{
      id: 7,
      name: 'Lines export',
      header: false,
      records: 'listed',
      ignore_search_limit: true,
      'export_fields.': [{ name: 'lines/name' }],
    }]
    const ask = vi.fn(async () => 'New export')
    const confirm = vi.fn(async () => true)
    const clearToolbarCache = vi.fn()
    const clearCache = vi.fn()
    const { screen, calls, session } = harness({ templateData })
    session.clearCache = clearCache
    const controller = new CsvExportController(screen, 'Record', [], { ask, confirm, clearToolbarCache })
    await controller.open()
    expect(controller.predefinedExports).toHaveLength(1)
    await controller.selectTemplate(7)
    expect(controller.selectedFields).toEqual([{ path: 'lines/name', label: 'Lines/Line Name' }])
    expect(methods(calls)).toContain('model.test.line.fields_get')
    expect(controller.addFieldNames).toBe(false)
    expect(controller.recordsScope).toBe('listed')
    expect(controller.ignoreSearchLimit).toBe(true)

    controller.selectedTemplate = null
    expect(await controller.saveTemplate()).toBe(91)
    const createCall = calls.find(call => call.method === 'model.ir.export.set')
    expect(createCall?.params?.[0]).toMatchObject({
      name: 'New export',
      resource: 'test.record',
      header: false,
      records: 'listed',
      ignore_search_limit: true,
    })
    expect(clearToolbarCache).toHaveBeenCalledExactlyOnceWith('test.record')
    expect(clearCache).toHaveBeenCalledExactlyOnceWith('model.test.record.view_toolbar_get')

    controller.selectedTemplate = 91
    controller.addSelected('name', 'Name')
    expect(await controller.saveTemplate()).toBe(91)
    const updateCall = calls.find(call => call.method === 'model.ir.export.update')
    expect(updateCall?.params?.[0]).toBe(91)
    expect(updateCall?.params?.[2]).toEqual(['lines/name', 'name'])
    expect(clearToolbarCache).toHaveBeenCalledTimes(2)
    expect(clearCache).toHaveBeenCalledTimes(2)

    await controller.deleteTemplate()
    expect(methods(calls)).toContain('model.ir.export.unset')
    expect(controller.predefinedExports.find(entry => entry.id === 91)).toBeUndefined()
    expect(clearToolbarCache).toHaveBeenCalledTimes(3)
    expect(clearCache).toHaveBeenCalledTimes(3)
  })

  it('runs direct toolbar exports without locale formatting or dialog dialect', async () => {
    const downloads: [string, string][] = []
    const { screen, calls } = harness({ exportData: [['Name', 'Login'], ['Alpha', 'alpha'], ['Beta', 'beta']] })
    const result = await exportPredefinedCsv(screen, {
      name: 'Toolbar export',
      header: true,
      records: 'listed',
      'export_fields.': [{ name: 'name' }, { name: 'login' }],
    }, {
      platform: 'Windows_NT',
      download: (csv, filename) => downloads.push([csv, filename]),
    })
    const exportCall = calls.find(call => call.method.endsWith('.export_data'))
    expect(exportCall?.params?.[0]).toEqual([1, 2])
    expect(exportCall?.params?.[1]).toEqual(['name', 'login'])
    expect(exportCall?.params?.[2]).toBe(true)
    expect(result.csv).toBe(`${BOM_UTF8}Name;Login\r\nAlpha;alpha\r\nBeta;beta`)
    expect(result.size).toBe(2)
    expect(downloads).toEqual([[result.csv, 'Toolbar export.csv']])
  })

  it('serializes nullish URL export order directions like upstream', () => {
    for (const direction of [null, undefined]) {
      const { screen } = harness()
      ;(screen as unknown as { order: unknown }).order = [['name', direction]]
      const controller = new CsvExportController(screen, 'Record', [], { database: 'demo' })
      controller.addSelected('name', 'Name')
      controller.setRecordsScope('listed')
      const url = new URL(controller.exportUrl()!, 'https://example.test/')
      expect(url.searchParams.get('o')).toBe('name,')
    }
  })

  it('builds URL exports with domain, paging, fields, dialect and formatting flags', () => {
    const { screen } = harness()
    const controller = new CsvExportController(screen, 'Record', [], { database: 'demo' })
    controller.addSelected('name', 'Name')
    controller.setRecordsScope('listed')
    controller.setDialect({ delimiter: ';', quoteChar: "'" })
    controller.setLocaleFormat(true)
    controller.setAddFieldNames(false)
    const url = new URL(controller.exportUrl()!, 'https://example.test/')
    expect(url.pathname).toBe('/demo/r/base/data/test.record')
    expect(url.searchParams.getAll('f')).toEqual(['name'])
    expect(url.searchParams.get('dl')).toBe(';')
    expect(url.searchParams.get('qc')).toBe("'")
    expect(url.searchParams.get('h')).toBe('0')
    expect(url.searchParams.get('loc')).toBe('1')
    expect(url.searchParams.get('s')).toBe('10')
    expect(url.searchParams.get('p')).toBe('2')
    expect(url.searchParams.get('o')).toBe('name,ASC')
    expect(url.searchParams.get('d')).toBeTruthy()
  })
})

describe('CSV workspace integration', () => {
  it('opens import and export dialogs through workspace commands', async () => {
    const { screen } = harness()
    const dialogs = new CsvDialogs()
    const modifiedSave = vi.fn(async () => 'clean' as const)
    const tab = {
      screen,
      nameShort: 'Record',
      state: { commands: { import: true } },
      modifiedSave,
    }
    const ports = workspaceCsvPorts(dialogs)
    await ports.command?.('import', tab as never)
    expect(dialogs.active).toBeInstanceOf(CsvImportController)
    expect(dialogs.active?.title).toBe('CSV Import: Record')
    await ports.command?.('export', tab as never)
    expect(modifiedSave).toHaveBeenCalledOnce()
    expect(dialogs.active).toBeInstanceOf(CsvExportController)
    expect(dialogs.active?.title).toBe('CSV Export: Record')
  })
})
