// Ported from Tryton's sao/src/common.js; see COPYRIGHT and LICENSE.
import { systemClock } from '../core/values/clock'
import type { Clock } from '../core/values/clock'
import { Decimal } from '../core/values/decimal'
import { Duration, formatDuration, parseDuration } from '../core/values/duration'
import type { DurationConverter, DurationLabels } from '../core/values/duration'
import { DateOnly, DateTime, Time } from '../core/values/temporal'
import { dateFormat, formatDate, formatDateTime, formatTime, parseDate, parseDateTime, parseTime } from '../core/values/temporal-format'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { isLeaf } from './index'
import type { BooleanOperator, Domain, DomainContext, DomainGroup, DomainLeaf } from './index'
import { DomainLexer } from './lexer'
import { Decoder } from './pyson/codec'

type SelectionKey = string | number | boolean | null

export interface SearchField {
  readonly type?: string
  readonly format?: string
  readonly selection?: readonly (readonly [SelectionKey, string])[]
  readonly factor?: string | number
  readonly converter?: string
}

export interface SearchFieldDefinition extends SearchField {
  readonly string: string
  readonly name?: string
  readonly searchable?: boolean
  readonly relation?: string
  readonly relation_fields?: SearchFields
  readonly sort?: boolean
}

export type SearchFields = Readonly<Record<string, SearchFieldDefinition>>
type NamedField = SearchFieldDefinition & { name: string }

export interface DomainParserOptions {
  locale?: Pick<Locale, 'language' | 'gettext'>
  localeDateFormat?: string | (() => string | undefined)
  clock?: Clock
}

type NestedToken = string | NestedToken[]
type ClauseParts = [string | null] | [string, string | null, string | null | string[]]
type Clause = ClauseParts & { clause: true }
type GroupToken = string | Clause | GroupToken[]
type DefaultOperator = 'ilike' | 'in' | '='

const operators = ['!=', '<=', '>=', '=', '!', '<', '>']
const relational = ['many2one', 'one2one', 'one2many', 'many2many']
const rangeTypes = ['integer', 'float', 'numeric', 'datetime', 'timestamp', 'date', 'time']

function markClause<T extends ClauseParts>(parts: T): T & { clause: true } {
  return Object.defineProperty(parts, 'clause', { value: true }) as T & { clause: true }
}

function isGroup(token: GroupToken | undefined): token is GroupToken[] {
  return Array.isArray(token) && !('clause' in token)
}

function isBooleanOperator(value: unknown): value is BooleanOperator {
  return value === 'AND' || value === 'OR'
}

function withoutEscapedWildcards(value: string, escape: string) {
  return value.replace(escape + '%', '').replace(escape + '_', '')
}

export class DomainParser {
  readonly fields: Record<string, NamedField> = Object.create(null)
  readonly strings: Record<string, NamedField> = Object.create(null)
  private readonly locale: Pick<Locale, 'language' | 'gettext'>
  private readonly localeDateFormat?: string | (() => string | undefined)
  private readonly clock: Clock

  constructor(fields: SearchFields = {}, readonly context: DomainContext = {}, {
    locale = english, localeDateFormat, clock = systemClock,
  }: DomainParserOptions = {}) {
    this.locale = locale
    this.localeDateFormat = localeDateFormat
    this.clock = clock
    this.update_fields(fields)
  }

  update_fields(fields: SearchFields, prefix = '', stringPrefix = ''): void {
    for (const [key, definition] of Object.entries(fields)) {
      if (definition.searchable === false) continue
      const name = prefix ? prefix + '.' + key : key
      const string = stringPrefix ? stringPrefix + '.' + definition.string : definition.string
      const field = { ...definition, name, string }
      this.fields[name] = field
      this.strings[string.toLowerCase()] = field
      if (field.relation_fields) this.update_fields(field.relation_fields, name, string)
    }
  }

  parse(input: string): DomainGroup {
    let tokens: string[]
    try {
      tokens = [...new DomainLexer(input)]
    } catch (error) {
      if (error instanceof SyntaxError && error.message === 'no closing quotation') {
        return this.parse(input + '"')
      }
      throw error
    }
    const grouped = this.group(this.parenthesize(this.group_operator(tokens)))
    return this.simplify(this.parse_clause(this.operatorize(this.operatorize(grouped, 'or'), 'and')))
  }

  group_operator(tokens: readonly string[]): string[] {
    const result: string[] = []
    let current: string | undefined = tokens[0]
    for (const next of tokens.slice(1)) {
      if (next === '=' && current && operators.includes(current + next)) {
        result.push(current + next)
        current = undefined
      } else {
        if (current !== undefined) result.push(current)
        current = next
      }
    }
    if (current !== undefined) result.push(current)
    return result
  }

  parenthesize(tokens: readonly string[]): NestedToken[] {
    const result: NestedToken[] = []
    const parents: NestedToken[][] = []
    let current: NestedToken[] | undefined = result
    for (const token of tokens) {
      if (!current) break
      if (token === '(') {
        parents.push(current)
        const group: NestedToken[] = []
        current.push(group)
        current = group
      } else if (token === ')') {
        current = parents.pop()
      } else {
        current.push(token)
      }
    }
    return result
  }

  group(tokens: readonly NestedToken[]): GroupToken[] {
    const groupParts = (parts: string[]): Clause[] => {
      const result: Clause[] = []
      let i = parts.indexOf(':')
      if (i < 0) return parts.map(part => markClause([part]))

      for (let j = 0; j < i; j++) {
        const name = parts.slice(j, i).join(' ')
        if (!(name.toLowerCase() in this.strings)) continue
        const leading = parts.slice(0, j)
        result.push(...(leading.length ? leading : [null]).map(part => markClause([part])))
        let operator: string | null = parts[i + 1]
        if (operator === '' || operators.includes(operator)) i++
        else operator = null
        const list: string[] = []
        while (parts[i + 2] === ';') {
          list.push(parts[i + 1])
          i += 2
        }
        const tail = groupParts(parts.slice(i + 1))
        const first = tail.shift()?.[0] ?? null
        if (list.length && first !== null) list.push(first)
        result.push(markClause([name, operator, list.length ? list : first]))
        result.push(...tail)
        break
      }
      return result
    }

    const result: GroupToken[] = []
    let parts: string[] = []
    const flush = () => result.push(...groupParts(parts).filter(clause => clause[0] !== null))
    for (const token of tokens) {
      if (Array.isArray(token)) {
        flush()
        parts = []
        result.push(this.group(token))
      } else {
        parts.push(token)
      }
    }
    flush()
    return result
  }

  operatorize(input: readonly GroupToken[], operator: 'or' | 'and' = 'or'): GroupToken[] {
    const tokens = [...input]
    const notation = operator === 'or' ? '|' : '&'
    const marker = operator === 'or' ? 'OR' : 'AND'
    const matches = (token: GroupToken | undefined) =>
      Array.isArray(token) ? token.length === 1 && token[0] === notation : token === notation
    const operand = () => {
      let token = tokens.shift()
      while (matches(token)) token = tokens.shift()
      return isGroup(token) ? this.operatorize(token, operator) : token
    }

    const result: GroupToken[] = []
    let current = operand()
    while (current !== undefined && tokens.length) {
      const next = tokens.shift()
      if (matches(next)) {
        const right = operand()
        current = right === undefined ? [marker, current] : [marker, current, right]
      } else {
        result.push(current)
        current = isGroup(next) ? this.operatorize(next, operator) : next
      }
    }
    if (current !== undefined) result.push(current)
    return result
  }

  parse_clause(tokens: readonly GroupToken[]): DomainGroup {
    const result: DomainGroup = []
    for (const clause of tokens) {
      if (isGroup(clause)) {
        result.push(this.parse_clause(clause))
      } else if (isBooleanOperator(clause)) {
        result.push(clause)
      } else if (clause.length === 1) {
        result.push(['rec_name', 'ilike', this.likify(clause[0])])
      } else if (Array.isArray(clause) && clause.length === 3) {
        const field = this.strings[clause[0].toLowerCase()]
        if (!field) continue
        const type = field.type ?? ''
        let [ , operator, value] = clause
        let name = field.name
        let target: string | null = null
        if (type === 'reference') {
          const split = this.split_target_value(field, value)
          target = split[0]
          value = split[1]
          if (target) name += '.rec_name'
        } else if (type === 'multiselection' && value !== null && !Array.isArray(value)) {
          value = [value]
        }
        const defaultOperator = this.default_operator(field)
        operator ||= defaultOperator
        if (Array.isArray(value) && type !== 'multiselection') operator = operator === '!' ? 'not in' : 'in'
        if (operator === '!') operator = this.negate_operator(defaultOperator)
        if (value === null && operator.endsWith('in')) operator = operator.startsWith('not') ? '!=' : '='

        if (typeof value === 'string' && rangeTypes.includes(type)) {
          if (value.includes('..')) {
            const [lower, upper] = value.split('..', 2)
            result.push([[name, '>=', this.convert_value(field, lower, this.context)],
              [name, '<=', this.convert_value(field, upper, this.context)]])
            continue
          }
          if ((type === 'datetime' || type === 'timestamp') && operator === '=') {
            const pattern = this.datePattern(this.context)
            const date = parseDate(pattern, value, this.temporalOptions)
            if (date && formatDate(pattern, date, this.locale.language) === value) {
              const { year, month, day } = date.toParts()
              const next = new Date(0)
              next.setUTCFullYear(year, month, day + 1)
              result.push([[name, '>=', DateTime.combine(date, new Time())],
                [name, '<', DateTime.fromLocal({
                  year: next.getUTCFullYear(), month: next.getUTCMonth(), day: next.getUTCDate(),
                })]])
              continue
            }
          }
        }
        if (relational.includes(type) && value) name += '.rec_name'
        let converted = Array.isArray(value) ? value.map(item => this.convert_value(field, item, this.context))
          : this.convert_value(field, value, this.context)
        if (operator.includes('like')) converted = this.likify(converted as string | null)
        result.push(target ? [name, operator, converted, target] : [name, operator, converted])
      }
    }
    return result
  }

  private simplify(group: DomainGroup): DomainGroup {
    const [first, second, third] = group
    if (group.length === 1 && Array.isArray(first) && !isLeaf(first)) return this.simplify(first)
    if (isBooleanOperator(first) && Array.isArray(second) && !isLeaf(second)) {
      if (group.length === 2) return this.simplify(second)
      if (group.length === 3 && second[0] === first) {
        return [...this.simplify(second), third].map(part =>
          Array.isArray(part) && !isLeaf(part) ? this.simplify(part) : part)
      }
    }
    return group.map(part => Array.isArray(part) && !isLeaf(part) ? this.simplify(part) : part)
  }

  likify(value: string | null | undefined, escape = '\\'): string {
    if (!value) return '%'
    return this.is_like(value, escape) ? value : '%' + value + '%'
  }

  is_full_text(value: string, escape = '\\'): boolean {
    return value.startsWith('%') && value.endsWith('%') && !this.is_like(value.slice(1, -1), escape)
  }

  is_like(value: string, escape = '\\'): boolean {
    const escaped = withoutEscapedWildcards(value, escape)
    return escaped.includes('%') || escaped.includes('_')
  }

  unescape(value: string, escape = '\\'): string {
    return value.replace(escape + '%', '%').replace(escape + '_', '_')
  }

  quote<T>(value: T, empty = false): T | string {
    if (typeof value !== 'string') return value
    if (empty && value === '') return '""'
    const escaped = value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
    return [':', ' ', '(', ')', ...operators].some(test => escaped.includes(test)) ? '"' + escaped + '"' : escaped
  }

  default_operator(field: SearchField): DefaultOperator {
    if (['char', 'text', 'reference', ...relational].includes(field.type ?? '')) return 'ilike'
    return field.type === 'multiselection' ? 'in' : '='
  }

  negate_operator(operator: DefaultOperator): string {
    return { ilike: 'not ilike', '=': '!=', in: 'not in' }[operator]
  }

  split_target_value<T>(field: SearchField, value: T): [string | null, T | string] {
    if (typeof value === 'string') {
      for (const [key, label] of field.selection ?? []) {
        if (typeof key === 'string' && value.toLowerCase().startsWith(label.toLowerCase() + ',')) {
          return [key, value.slice(label.length + 1)]
        }
      }
    }
    return [null, value]
  }

  private timePattern(field: SearchField): string {
    const decoded = field.format === undefined ? undefined : new Decoder({}, false, this.clock).decode(field.format)
    return typeof decoded === 'string' ? decoded : '%X'
  }

  private datePattern(context: DomainContext): string {
    const localeFormat = typeof this.localeDateFormat === 'function' ? this.localeDateFormat() : this.localeDateFormat
    return dateFormat(typeof context.date_format === 'string' ? context.date_format : undefined, localeFormat)
  }

  private get temporalOptions() {
    return { clock: this.clock, locale: this.locale.language }
  }

  private durationConverter(field: SearchField): DurationConverter | undefined {
    const converter = field.converter && this.context[field.converter]
    return converter && typeof converter === 'object' ? converter as DurationConverter : undefined
  }

  private get durationLabels(): DurationLabels {
    const t = (message: string) => this.locale.gettext(message)
    return { Y: t('Y'), M: t('M'), w: t('w'), d: t('d'), h: t('h'), m: t('m'), s: t('s') }
  }

  convert_value(field: SearchField, value: unknown, context: DomainContext = {}): unknown {
    switch (field.type) {
      case 'boolean':
        return typeof value === 'string'
          ? [...['y', 'Yes', 'True', 't'].map(message => this.locale.gettext(message)), '1']
              .some(test => test.toLowerCase().startsWith(value.toLowerCase()))
          : null
      case 'float':
      case 'integer':
      case 'numeric': {
        if (typeof value !== 'string' || !value) return null
        const parts = new Intl.NumberFormat(this.locale.language).formatToParts(10000.1)
        const group = parts.find(part => part.type === 'group')?.value
        const decimal = parts.find(part => part.type === 'decimal')?.value
        let normalized = value.replaceAll(' ', '')
        if (group) normalized = normalized.replaceAll(group, '')
        if (decimal) normalized = normalized.replace(decimal, '.')
        const number = Number(normalized) / Number(field.factor || 1)
        if (Number.isNaN(number)) return null
        if (field.type === 'integer') return parseInt(String(number), 10)
        return field.type === 'numeric' ? Number.isFinite(number) ? new Decimal(String(number)) : null : number
      }
      case 'reference':
        if (value === '') return null
        return this.convertSelection(field, value)
      case 'selection':
      case 'multiselection':
        return this.convertSelection(field, value)
      case 'datetime':
      case 'timestamp':
        return typeof value === 'string'
          ? parseDateTime(this.datePattern(context) + ' ' + this.timePattern(field), value, this.temporalOptions)
          : null
      case 'date':
        return typeof value === 'string' ? parseDate(this.datePattern(context), value, this.temporalOptions) : null
      case 'time':
        try {
          return typeof value === 'string' ? parseTime(this.timePattern(field), value, this.temporalOptions) : null
        } catch {
          return null
        }
      case 'timedelta':
        return typeof value === 'string' ? parseDuration(value, this.durationConverter(field), this.durationLabels) : null
      case 'many2one':
        return value === '' ? null : value
      default:
        return value
    }
  }

  private convertSelection(field: SearchField, value: unknown): unknown {
    if (typeof value === 'string') {
      const match = field.selection?.find(([, text]) => text.toLowerCase() === value.toLowerCase())
      if (match) return match[0]
    }
    return value
  }

  format_value(field: SearchField, value: unknown, target: string | null = null,
    context: DomainContext = {}, quoteEmpty = false): unknown {
    if (Array.isArray(value)) {
      return value.map(item => this.format_value(field, item, null, context, true)).join(';')
    }
    switch (field.type) {
      case 'boolean':
        return this.quote(value === false ? this.locale.gettext('False') : value ? this.locale.gettext('True') : '')
      case 'integer':
        return value || value === 0
          ? String(parseInt(String(parseInt(String(value), 10) * Number(field.factor || 1)), 10)) : ''
      case 'float':
      case 'numeric': {
        if (!value && value !== 0) return ''
        const [mantissa, exponent] = String(value).split('e')
        const decimals = mantissa.replace(/0+$/, '').split('.')[1]?.length ?? 0
        const factor = Number(field.factor || 1)
        const digits = Math.max(decimals - (exponent ? parseInt(exponent, 10) : 0) - Math.round(Math.log10(factor)), 0)
        return this.quote((Number(value) * factor).toLocaleString(this.locale.language, {
          useGrouping: true, minimumFractionDigits: digits, maximumFractionDigits: digits,
        }))
      }
      case 'reference':
        if (target) {
          const label = field.selection?.find(([key]) => key === target)?.[1] ?? target
          return this.quote(label + ',' + (value || ''))
        }
        return this.quote(this.formatSelection(field, value))
      case 'selection':
      case 'multiselection':
        return this.quote(this.formatSelection(field, value))
      case 'datetime':
      case 'timestamp': {
        const pattern = this.datePattern(context)
        if (value instanceof DateOnly) return this.quote(formatDate(pattern, value, this.locale.language))
        if (!(value instanceof DateTime)) return ''
        const { hour, minute, second } = value.toLocalParts()
        return this.quote(hour || minute || second
          ? formatDateTime(pattern + ' ' + this.timePattern(field), value, this.locale.language)
          : formatDate(pattern, value.toDate(), this.locale.language))
      }
      case 'date':
        return value instanceof DateOnly ? this.quote(formatDate(this.datePattern(context), value, this.locale.language)) : ''
      case 'time': {
        const time = value instanceof DateTime ? value.toTime() : value
        return time instanceof Time ? this.quote(formatTime(this.timePattern(field), time, this.locale.language)) : ''
      }
      case 'timedelta':
        return value instanceof Duration && value.asSeconds()
          ? this.quote(formatDuration(value, this.durationConverter(field), this.durationLabels)) : ''
      case 'many2one':
        return value === null ? '' : this.quote(value)
      default:
        return value === null ? '' : this.quote(value, quoteEmpty)
    }
  }

  private formatSelection(field: SearchField, value: unknown): unknown {
    const match = field.selection?.find(([key]) => key == value)
    return match ? match[1] : value || ''
  }

  stringable(domain: Domain | null | undefined): boolean {
    if (!domain) return true
    if (!isLeaf(domain)) {
      const terms = isBooleanOperator(domain[0]) ? domain.slice(1) : domain
      return terms.every(term => Array.isArray(term) && this.stringable(term))
    }
    let name = domain[0]
    const value = domain[2]
    if (name.endsWith('.rec_name') && value) name = name.slice(0, -9)
    const field = this.fields[name]
    if (!field) return name === 'rec_name'
    if (relational.includes(field.type ?? '')) {
      const valid = (item: unknown) => typeof item === 'string' || item === null
      return Array.isArray(value) ? value.every(valid) : valid(value)
    }
    if (field.type === 'multiselection') {
      return !value || Array.isArray(value) || Object.keys(Object(value)).length === 0
    }
    return true
  }

  string(domain: Domain): string {
    if (isLeaf(domain)) return this.stringClause(domain)
    const marker = domain[0]
    const terms = isBooleanOperator(marker) ? domain.slice(1) : domain
    return terms.map(term => {
      if (!Array.isArray(term) || !term.length) return ''
      return isLeaf(term) ? this.stringClause(term) : '(' + this.string(term) + ')'
    }).join(marker === 'OR' ? ' | ' : ' ')
  }

  private stringClause(clause: DomainLeaf): string {
    let [name, operator, value] = clause
    const target = clause[3]
    if (name.endsWith('.rec_name') && (value || clause.length > 3)) name = name.slice(0, -9)
    const field = this.fields[name]
    if (!field) {
      if (typeof value === 'string' && this.is_full_text(value)) value = value.slice(1, -1)
      return value == null ? '' : String(this.quote(value))
    }
    if (operator.includes('ilike') && typeof value === 'string') {
      if (this.is_full_text(value)) {
        value = value.slice(1, -1)
      } else if (!this.is_like(value)) {
        operator = operator === 'ilike' ? '=' : '!'
        value = this.unescape(value)
      }
    }
    const defaultOperator = this.default_operator(field)
    if (defaultOperator === operator.trim()) {
      operator = typeof value === 'string' && operators.includes(value) ? '"" ' : ''
    } else if (operator.includes(defaultOperator) && (operator.includes('not') || operator.includes('!'))) {
      operator = operator.replace(defaultOperator, '').replace('not', '!').trim()
    }
    if (operator.endsWith('in')) {
      if (Array.isArray(value) && value.length === 1) operator = operator === 'not in' ? '!=' : '='
      else operator = operator === 'not in' ? '!' : ''
    }
    const formatted = operators.includes(operator) && ['char', 'text', 'selection'].includes(field.type ?? '') && value === ''
      ? '""' : this.format_value(field, value, target, this.context)
    return this.quote(field.string) + ': ' + operator + String(formatted)
  }

  contains_without_diacritics(main: string, sub: string): boolean {
    const normalize = (value: string) => value.normalize('NFD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    return normalize(main).includes(normalize(sub))
  }

  complete_value(field: SearchField, value: unknown): unknown[] {
    switch (field.type) {
      case 'boolean':
        return value == null ? [true, false] : [!value]
      case 'selection':
      case 'multiselection':
      case 'reference': {
        const list = Array.isArray(value) ? value : undefined
        const query = list ? list.at(-1) : value
        const needle = String(query ?? '').replace(/^%*|%*$/g, '')
        return (field.selection ?? [])
          .filter(([, label]) => this.contains_without_diacritics(label, needle))
          .map(([key]) => list ? [...list.slice(0, -1), key]
            : field.type === 'reference' ? this.likify(key as string | null) : key)
      }
      case 'datetime':
      case 'timestamp':
        return [DateOnly.today(this.clock), DateTime.now(this.clock)]
      case 'date':
        return [DateOnly.today(this.clock)]
      case 'time':
        return [new Time()]
      default:
        return []
    }
  }

  private emptyClause(field: NamedField): DomainLeaf {
    const operator = this.default_operator(field)
    return [field.name, operator, operator === 'ilike' ? this.likify('') : '']
  }

  private complete(clause: DomainLeaf): DomainLeaf[] {
    let [name, operator, value] = clause
    if (clause.length > 3 && name.endsWith('.rec_name') && value) name = name.slice(0, -9)
    if (name === 'rec_name') {
      if (operator === 'ilike' && typeof value === 'string') {
        const escaped = value.replace(/%%/g, '__')
        if (escaped.startsWith('%') || escaped.endsWith('%')) value = escaped.substring(1, escaped.length - 1)
        else if (escaped.includes('%')) value = value.replace(/%%/g, '%')
        operator = ''
      }
      name = typeof value === 'string' ? value : ''
      value = ''
    }
    const key = name.toLowerCase()
    const field = this.fields[name] ?? this.strings[key]
    if (!field) {
      return Object.values(this.strings).filter(candidate => candidate.string.toLowerCase().startsWith(key))
        .map(candidate => this.emptyClause(candidate))
    }
    if (!operator) return [this.emptyClause(field)]
    return this.complete_value(field, value).map(item => [field.name, operator, item])
  }

  private endingClause(domain: DomainGroup, depth = 0): [DomainLeaf | null, number] {
    const last = domain.at(-1)
    if (!Array.isArray(last)) return [null, depth]
    return isLeaf(last) ? [last, depth] : this.endingClause(last, depth + 1)
  }

  private replaceEndingClause(domain: DomainGroup, clause: DomainLeaf): DomainGroup {
    const last = domain.at(-1)
    return [...domain.slice(0, -1),
      Array.isArray(last) && !isLeaf(last) ? this.replaceEndingClause(last, clause) : clause]
  }

  private appendEndingClause(domain: DomainGroup, clause: DomainLeaf, depth: number): DomainGroup {
    if (!domain.length) return [clause]
    const last = domain[domain.length - 1]
    if (Array.isArray(last) && !isLeaf(last)) {
      return [...domain.slice(0, -1), this.appendEndingClause(last, clause, depth - 1)]
    }
    return depth === 0 ? [...domain, clause] : domain
  }

  completion(input: string): string[] {
    const domain = this.parse(input)
    const [ending, depth] = this.endingClause(domain)
    const slice = (text: string) => depth > 0 ? text.substring(0, text.length - depth) : text
    const results: string[] = []
    const formatted = slice(this.string(domain))
    if (formatted !== input) results.push(formatted)
    if (ending) {
      for (const clause of this.complete(ending)) {
        results.push(slice(this.string(this.replaceEndingClause(domain, clause))))
      }
    }
    if (input && input !== ' ') return results
    for (const field of Object.values(this.strings)) {
      results.push(slice(this.string(this.appendEndingClause(domain, this.emptyClause(field), depth))))
    }
    return results
  }
}
