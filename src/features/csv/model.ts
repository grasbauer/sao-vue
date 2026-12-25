/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// CSV field trees, dialect handling and row conversion ported from sao/src/window.js.
import moment from 'moment'
import Papa from 'papaparse'
import { binaryString } from '../../core/files'
import { unwrapParenthesizedLabel } from '../../core/labels'
import { Decimal } from '../../core/values/decimal'
import { Duration, formatDuration } from '../../core/values/duration'
import { DateOnly, DateTime } from '../../core/values/temporal'
import { momentFormat } from '../../core/values/temporal-format'
import type { FieldDescription } from '../../data'
import type { RpcValue } from '../../protocol/codec'

export const BOM_UTF8 = '\uFEFF'

// Encoding labels accepted by the upstream Sao CSV dialog.
export const CSV_ENCODINGS = [
  '866', 'ansi_x3.4-1968', 'arabic', 'ascii', 'asmo-708', 'big5', 'big5-hkscs', 'chinese',
  'cn-big5', 'cp1250', 'cp1251', 'cp1252', 'cp1253', 'cp1254', 'cp1255', 'cp1256', 'cp1257',
  'cp1258', 'cp819', 'cp866', 'csbig5', 'cseuckr', 'cseucpkdfmtjapanese', 'csgb2312', 'csibm866',
  'csiso2022jp', 'csiso2022kr', 'csiso58gb231280', 'csiso88596e', 'csiso88596i', 'csiso88598e',
  'csiso88598i', 'csisolatin1', 'csisolatin2', 'csisolatin3', 'csisolatin4', 'csisolatin5',
  'csisolatin6', 'csisolatin9', 'csisolatinarabic', 'csisolatincyrillic', 'csisolatingreek',
  'csisolatinhebrew', 'cskoi8r', 'csksc56011987', 'csmacintosh', 'csshiftjis', 'cyrillic', 'dos-874',
  'ecma-114', 'ecma-118', 'elot_928', 'euc-jp', 'euc-kr', 'gb18030', 'gb2312', 'gb_2312',
  'gb_2312-80', 'gbk', 'greek', 'greek8', 'hebrew', 'hz-gb-2312', 'ibm819', 'ibm866', 'iso-2022-cn',
  'iso-2022-cn-ext', 'iso-2022-jp', 'iso-2022-kr', 'iso-8859-1', 'iso-8859-10', 'iso-8859-11',
  'iso-8859-13', 'iso-8859-14', 'iso-8859-15', 'iso-8859-16', 'iso-8859-2', 'iso-8859-3',
  'iso-8859-4', 'iso-8859-5', 'iso-8859-6', 'iso-8859-6-e', 'iso-8859-6-i', 'iso-8859-7',
  'iso-8859-8', 'iso-8859-8-e', 'iso-8859-8-i', 'iso-8859-9', 'iso-ir-100', 'iso-ir-101',
  'iso-ir-109', 'iso-ir-110', 'iso-ir-126', 'iso-ir-127', 'iso-ir-138', 'iso-ir-144', 'iso-ir-148',
  'iso-ir-149', 'iso-ir-157', 'iso-ir-58', 'iso8859-1', 'iso8859-10', 'iso8859-11', 'iso8859-13',
  'iso8859-14', 'iso8859-15', 'iso8859-2', 'iso8859-3', 'iso8859-4', 'iso8859-5', 'iso8859-6',
  'iso8859-7', 'iso8859-8', 'iso8859-9', 'iso88591', 'iso885910', 'iso885911', 'iso885913',
  'iso885914', 'iso885915', 'iso88592', 'iso88593', 'iso88594', 'iso88595', 'iso88596',
  'iso88597', 'iso88598', 'iso88599', 'iso_8859-1', 'iso_8859-15', 'iso_8859-1:1987', 'iso_8859-2',
  'iso_8859-2:1987', 'iso_8859-3', 'iso_8859-3:1988', 'iso_8859-4', 'iso_8859-4:1988', 'iso_8859-5',
  'iso_8859-5:1988', 'iso_8859-6', 'iso_8859-6:1987', 'iso_8859-7', 'iso_8859-7:1987', 'iso_8859-8',
  'iso_8859-8:1988', 'iso_8859-9', 'iso_8859-9:1989', 'koi', 'koi8', 'koi8-r', 'koi8-ru', 'koi8-u',
  'koi8_r', 'korean', 'ks_c_5601-1987', 'ks_c_5601-1989', 'ksc5601', 'ksc_5601', 'l1', 'l2', 'l3',
  'l4', 'l5', 'l6', 'l9', 'latin1', 'latin2', 'latin3', 'latin4', 'latin5', 'latin6', 'logical',
  'mac', 'macintosh', 'ms932', 'ms_kanji', 'shift-jis', 'shift_jis', 'sjis', 'sun_eu_greek',
  'tis-620', 'unicode-1-1-utf-8', 'us-ascii', 'utf-16', 'utf-16be', 'utf-16le', 'utf-8', 'utf8',
  'visual', 'windows-1250', 'windows-1251', 'windows-1252', 'windows-1253', 'windows-1254',
  'windows-1255', 'windows-1256', 'windows-1257', 'windows-1258', 'windows-31j', 'windows-874',
  'windows-949', 'x-cp1250', 'x-cp1251', 'x-cp1252', 'x-cp1253', 'x-cp1254', 'x-cp1255', 'x-cp1256',
  'x-cp1257', 'x-cp1258', 'x-euc-jp', 'x-gbk', 'x-mac-cyrillic', 'x-mac-roman', 'x-mac-ukrainian',
  'x-sjis', 'x-user-defined', 'x-x-big5',
] as const

export interface CsvDialect {
  delimiter: string
  quoteChar: string
  encoding: string
}

export interface CsvLanguage {
  readonly code: string
  readonly name: string
}

export interface ImportFieldNode {
  readonly name: string
  readonly field: string
  readonly relation: string | null
  readonly string: string
  children?: Record<string, ImportFieldNode>
}

export interface ExportFieldNode {
  readonly path: string
  readonly string: string
  readonly longString: string
  readonly relation?: string
  children?: Record<string, ExportFieldNode>
}

function fieldString(field: FieldDescription, fallback: string): string {
  return typeof field.string === 'string' && field.string ? field.string : fallback
}

function upstreamSortedKeys<T>(nodes: Record<string, { readonly string: string }>, typed: Record<string, T>): string[] {
  void typed
  return Object.keys(nodes).sort((left, right) =>
    nodes[right].string < nodes[left].string ? -1 : 1).reverse()
}

export function sortedImportFieldKeys(nodes: Record<string, ImportFieldNode>): string[] {
  return upstreamSortedKeys(nodes, nodes)
}

export function sortedExportFieldKeys(nodes: Record<string, ExportFieldNode>): string[] {
  return upstreamSortedKeys(nodes, nodes)
}

export function populateImportFields(
  descriptions: Readonly<Record<string, FieldDescription>>,
  languages: readonly CsvLanguage[],
  parentNode: Record<string, ImportFieldNode> = {},
  prefixField = '',
  prefixName = '',
  index: Record<string, ImportFieldNode> = {},
  inverted: Record<string, string> = {},
): Record<string, ImportFieldNode> {
  for (const fieldName of Object.keys(descriptions)) {
    const description = descriptions[fieldName]
    if (description.readonly && fieldName !== 'id') continue
    const string = fieldString(description, fieldName)
    const name = prefixName + string
    const relation = description.type === 'one2many' ? description.relation ?? null : null
    const node: ImportFieldNode = {
      name,
      field: prefixField + fieldName,
      relation,
      string,
    }
    parentNode[fieldName] = node
    index[node.field] = node
    inverted[name] = node.field
    if (relation) {
      node.children = {}
    } else if (description.translate) {
      node.children = {}
      for (const language of languages) {
        const translatedFieldName = `${fieldName}:lang=${language.code}`
        const translatedName = `${name} (${unwrapParenthesizedLabel(language.name)})`
        const translated: ImportFieldNode = {
          name: translatedName,
          field: prefixField + translatedFieldName,
          relation: null,
          string: language.name,
        }
        node.children[translatedFieldName] = translated
        index[translated.field] = translated
        inverted[`${name} (${language.name})`] ??= translated.field
        inverted[translatedName] = translated.field
      }
    }
  }
  return parentNode
}

export function populateExportFields(
  descriptions: Readonly<Record<string, FieldDescription>>,
  languages: readonly CsvLanguage[],
  gettext: (message: string, ...values: (string | number)[]) => string,
  parentNode: Record<string, ExportFieldNode> = {},
  prefixField = '',
  prefixName = '',
  index: Record<string, ExportFieldNode> = {},
): Record<string, ExportFieldNode> {
  for (const fieldName of Object.keys(descriptions)) {
    const description = descriptions[fieldName]
    const string = fieldString(description, fieldName)
    const items = [{ name: fieldName, field: description, string }]
    if (description.type === 'selection') {
      items.push({
        name: `${fieldName}.translated`, field: description,
        string: gettext('%1 (string)', string),
      })
    } else if (description.type === 'reference') {
      items.push({
        name: `${fieldName}.translated`, field: description,
        string: gettext('%1 (model name)', string),
      }, {
        name: `${fieldName}/rec_name`, field: description,
        string: gettext('%1/Record Name', string),
      })
    }

    for (const item of items) {
      const path = prefixField + item.name
      const longString = prefixName + item.string
      const node: ExportFieldNode = {
        path,
        string: item.string,
        longString,
        relation: item.field.relation,
      }
      parentNode[item.name] = node
      index[path] = node
      if (!item.name.includes('.')) {
        if (item.field.relation) {
          node.children = {}
        } else if (item.field.translate) {
          node.children = {}
          for (const language of languages) {
            const translatedPath = `${path}:lang=${language.code}`
            const translated: ExportFieldNode = {
              path: translatedPath,
              string: language.name,
              longString: `${longString} (${unwrapParenthesizedLabel(language.name)})`,
              relation: undefined,
            }
            node.children[language.code] = translated
            index[translatedPath] = translated
          }
        }
      }
    }
  }
  return parentNode
}

export async function expandImportPath(
  root: Record<string, ImportFieldNode>,
  path: string,
  loadFields: (relation: string) => Promise<Readonly<Record<string, FieldDescription>>>,
  languages: readonly CsvLanguage[],
  index: Record<string, ImportFieldNode>,
  inverted: Record<string, string>,
): Promise<ImportFieldNode | undefined> {
  const indexed = (): ImportFieldNode | undefined => index[path] ?? (inverted[path] ? index[inverted[path]] : undefined)
  const existing = indexed()
  if (existing) return existing
  let nodes = root
  let node: ImportFieldNode | undefined
  let prefixField = ''
  let prefixName = ''
  for (const segment of path.split('/')) {
    const expanded = indexed()
    if (expanded) return expanded
    node = Object.values(nodes).find(candidate =>
      candidate.field === prefixField + segment || candidate.name === prefixName + segment)
    if (!node) return undefined
    if (node.children && !Object.keys(node.children).length && node.relation) {
      populateImportFields(await loadFields(node.relation), languages, node.children,
        `${node.field}/`, `${node.name}/`, index, inverted)
    }
    nodes = node.children ?? {}
    prefixField = `${node.field}/`
    prefixName = `${node.name}/`
  }
  return indexed() ?? node
}

export async function expandExportPath(
  root: Record<string, ExportFieldNode>,
  path: string,
  loadFields: (relation: string) => Promise<Readonly<Record<string, FieldDescription>>>,
  languages: readonly CsvLanguage[],
  gettext: (message: string, ...values: (string | number)[]) => string,
  index: Record<string, ExportFieldNode>,
): Promise<ExportFieldNode | undefined> {
  if (index[path]) return index[path]
  let nodes = root
  let node: ExportFieldNode | undefined
  let prefix = ''
  for (const segment of path.split('/')) {
    if (index[path]) return index[path]
    node = Object.values(nodes).find(candidate => candidate.path === prefix + segment)
    if (!node) return undefined
    if (node.children && !Object.keys(node.children).length && node.relation) {
      populateExportFields(await loadFields(node.relation), languages, gettext, node.children,
        `${node.path}/`, `${node.longString}/`, index)
    }
    nodes = node.children ?? {}
    prefix = `${node.path}/`
  }
  return index[path] ?? node
}

export function defaultCsvDialect(platform = globalThis.navigator?.platform ?? ''): CsvDialect {
  const windows = platform.slice(0, 3) === 'Win'
  return {
    delimiter: windows ? ';' : ',',
    quoteChar: '"',
    encoding: windows ? 'cp1252' : 'utf-8',
  }
}

export function validateCsvDialect(dialect: CsvDialect): void {
  if (dialect.delimiter.length !== 1) throw new RangeError('CSV delimiter must be one character')
  if (dialect.quoteChar.length !== 1) throw new RangeError('CSV quote character must be one character')
  try {
    void new TextDecoder(dialect.encoding)
  } catch (cause) {
    throw new RangeError(`Unsupported CSV encoding: ${dialect.encoding}`, { cause })
  }
}

export type CsvInput = string | File

function parseWithPapa(input: CsvInput, dialect: CsvDialect, preview?: number): Promise<Papa.ParseResult<unknown>> {
  validateCsvDialect(dialect)
  return new Promise((resolve, reject) => {
    Papa.parse(input, {
      delimiter: dialect.delimiter,
      quoteChar: dialect.quoteChar,
      encoding: dialect.encoding,
      preview,
      skipEmptyLines: false,
      complete: resolve,
      error: error => reject(error instanceof Error ? error : new Error(String(error))),
    })
  })
}

export async function parseCsv(input: CsvInput, dialect: CsvDialect, preview?: number): Promise<unknown[][]> {
  const result = await parseWithPapa(input, dialect, preview)
  if (result.errors.length) {
    const [error] = result.errors
    throw new Error(error.message || `Invalid CSV input at row ${error.row ?? 'unknown'}`)
  }
  return (result.data as unknown[][]).filter(Array.isArray)
}

export function blankCsvRow(row: readonly unknown[]): boolean {
  return row.length <= 1 && row.every(value => value === null || value === undefined || value === '')
}

export function trimTrailingBlankRows(rows: readonly unknown[][]): unknown[][] {
  const copy = [...rows]
  while (copy.length && blankCsvRow(copy.at(-1)!)) copy.pop()
  return copy
}

export function importRows(rows: readonly unknown[][], skip: number, columnCount: number): unknown[][] {
  if (!Number.isSafeInteger(skip) || skip < 0) throw new RangeError('Lines to skip must be a non-negative integer')
  const trimmed = trimTrailingBlankRows(rows).slice(skip)
  const invalid = trimmed.findIndex(row => row.length !== columnCount)
  if (invalid >= 0) {
    throw new Error(`CSV row ${skip + invalid + 1} has ${trimmed[invalid].length} columns; expected ${columnCount}`)
  }
  return trimmed
}

export function unparseCsv(rows: readonly (readonly unknown[])[], dialect: Pick<CsvDialect, 'delimiter' | 'quoteChar'>, platform = globalThis.navigator?.platform ?? ''): string {
  validateCsvDialect({ ...dialect, encoding: 'utf-8' })
  const csv = Papa.unparse(rows as unknown[][], {
    quoteChar: dialect.quoteChar,
    delimiter: dialect.delimiter,
  })
  return platform.slice(0, 3) === 'Win' ? BOM_UTF8 + csv : csv
}

export interface ExportFormatOptions {
  readonly localeFormat?: boolean
  readonly language?: string
  readonly dateFormat?: string
  readonly timeFormat?: string
}

function utcDateTimeText(value: DateTime): string {
  return moment.utc(value.valueOf()).format('YYYY-MM-DD HH:mm:ss')
}

export function formatExportRow(
  line: readonly RpcValue[],
  indent = 0,
  options: ExportFormatOptions = {},
): unknown[] {
  const localeFormat = options.localeFormat ?? true
  const language = options.language ?? 'en'
  const datePattern = options.dateFormat ?? '%x'
  const timePattern = options.timeFormat ?? '%X'
  return line.map((input, index) => {
    let value: unknown = input
    if (localeFormat) {
      if (input instanceof DateTime) {
        value = input.format(momentFormat(`${datePattern} ${timePattern}`), language)
      } else if (input instanceof DateOnly) {
        value = input.format(momentFormat(datePattern), language)
      } else if (input instanceof Duration) {
        value = formatDuration(input, { s: 1, m: 60, h: 60 * 60 })
      } else if (input instanceof Decimal) {
        value = input.format(language, { minimumFractionDigits: 0, maximumFractionDigits: 20 })
      } else if (!Number.isNaN(Number(value))) {
        value = typeof value === 'number'
          ? value.toLocaleString(language, { minimumFractionDigits: 0, maximumFractionDigits: 20 })
          : value
      }
    } else if (input instanceof DateTime) {
      value = utcDateTimeText(input)
    } else if (input instanceof Duration) {
      value = input.asSeconds()
    } else if (typeof input === 'boolean') {
      value = Number(input)
    }
    if (index === 0 && indent && typeof value === 'string') {
      value = '  '.repeat(indent) + value
    }
    if (value instanceof Uint8Array) {
      value = btoa(binaryString(value))
    }
    return value ?? ''
  })
}

export function serializeExportRows(
  rows: readonly (readonly RpcValue[])[],
  paths: readonly (readonly unknown[])[] | undefined,
  dialect: Pick<CsvDialect, 'delimiter' | 'quoteChar'>,
  options: ExportFormatOptions = {},
  platform?: string,
): string {
  const formatted = rows.map((row, index) => {
    const path = paths?.[index]
    return formatExportRow(row, path && path.length ? path.length - 1 : 0, options)
  })
  return unparseCsv(formatted, dialect, platform)
}
