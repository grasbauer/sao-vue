/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/model.js (Sao.field); see COPYRIGHT and LICENSE.
import { Decimal } from '../core/values/decimal'
import { Duration, formatDuration, parseDuration } from '../core/values/duration'
import type { DurationConverter } from '../core/values/duration'
import { DateOnly, DateTime, Time } from '../core/values/temporal'
import { dateFormat, localeDateFormat } from '../core/values/temporal-format'
import {
  compareArrays, concatDomains, evaluateDomain, extractReferenceModels, filterLeaf,
  invertDomain, localizeDomain, mergeDomain, prepareReferenceDomain, simplifyDomain, uniqueValue,
} from '../domain'
import type { Domain } from '../domain'
import { Decoder } from '../domain/pyson'
import { encodeValue } from '../protocol/codec'
import type { JsonValue, RpcObject, RpcValue } from '../protocol/codec'
import { createEvalEnvironment } from './eval-environment'
import { Group } from './group'
import { Model } from './model'
import type { DataRecord } from './record'
import { DEFAULT_DATA_CONFIG } from './types'
import type { DataRecordLike, FieldAdapter, FieldDescription, RecordReadRow, SearchOrder } from './types'

function canonicalDecimal(value: string): string {
  const negative = value.startsWith('-')
  const unsigned = value.replace(/^[+-]/, '').toLowerCase()
  const [mantissa, exponentText = '0'] = unsigned.split('e')
  const [integer = '', fraction = ''] = mantissa.split('.')
  let digits = `${integer}${fraction}`.replace(/^0+/, '')
  if (!digits) return '0'
  let scale = fraction.length - Number(exponentText)
  const trailingZeros = digits.match(/0+$/)?.[0].length ?? 0
  if (trailingZeros) {
    digits = digits.slice(0, -trailingZeros)
    scale -= trailingZeros
  }
  return `${negative ? '-' : ''}${digits}e${-scale}`
}

function normalizeDecimalEncoding(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(normalizeDecimalEncoding)
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, JsonValue>
    if (object.__class__ === 'Decimal' && typeof object.decimal === 'string') {
      return { ...object, decimal: canonicalDecimal(object.decimal) }
    }
    return Object.fromEntries(Object.entries(object).map(([key, item]) => [key, normalizeDecimalEncoding(item)]))
  }
  return value
}

function serializeComparable(value: unknown): string {
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(normalizeDecimalEncoding(encodeValue(value as RpcValue)))
  } catch {
    return JSON.stringify(value)
  }
}

function asRpcObject(value: unknown): RpcObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as RpcObject
    : {}
}

function asDomain(value: unknown): Domain {
  return Array.isArray(value) ? value as Domain : []
}

function stateFlag(value: unknown): boolean {
  return value === true || value === 1 || value === '1'
}

export class BaseField implements FieldAdapter {
  readonly name: string
  readonly description: FieldDescription
  readonly views = new Set<unknown>()
  protected readonly defaultValue: unknown = null
  protected readonly singleValue: boolean = true

  constructor(description: FieldDescription) {
    this.description = { ...description }
    this.name = description.name
  }

  get isOne2Many(): boolean {
    return this.description.type === 'one2many' || this.description.type === 'many2many'
  }

  get isMany2Many(): boolean {
    return this.description.type === 'many2many'
  }

  get isMany2One(): boolean {
    return this.description.type === 'many2one' || this.description.type === 'one2one'
  }

  get isReference(): boolean {
    return this.description.type === 'reference'
  }

  get isSelection(): boolean {
    return this.description.type === 'selection' || this.description.type === 'multiselection'
  }

  get isBinary(): boolean {
    return this.description.type === 'binary'
  }

  set(record: DataRecordLike, value: unknown): void | Promise<void> {
    record.values[this.name] = value
  }

  get(record: DataRecordLike): unknown {
    const value = record.values[this.name]
    return value === undefined ? this.defaultValue : value
  }

  protected hasChanged(previous: unknown, value: unknown): boolean {
    return serializeComparable(previous) !== serializeComparable(value)
  }

  setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    const previous = this.get(record)
    const pending = this.set(record, value)
    const changed = this.finishClientChange(record, this.hasChanged(previous, this.get(record)), forceChange)
    return pending && changed ? Promise.all([pending, changed]).then(() => undefined) : pending ?? changed
  }

  protected finishClientChange(record: DataRecordLike, modified: boolean, forceChange: boolean): void | Promise<void> {
    if (!modified && !forceChange) return
    if (modified) record.modifiedFields[this.name] = true
    return this.changed(record, () => {
      record.validate(null, true)
      return record.setModified()
    })
  }

  getClient(record: DataRecordLike): unknown {
    return this.get(record)
  }

  setDefault(record: DataRecordLike, value: unknown): void | Promise<void> {
    const pending = this.set(record, value)
    record.modifiedFields[this.name] = true
    return pending
  }

  setOnChange(record: DataRecordLike, value: unknown): void | Promise<void> {
    return this.setDefault(record, value)
  }

  changed(record: DataRecordLike, after?: () => void | Promise<void>): void | Promise<void> {
    return record.fieldChanged(this.name, after)
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  getTimestamp(_record: DataRecordLike): Record<string, string | null> {
    return {}
  }

  getContext(record: DataRecordLike, recordContext?: RpcObject, local = false): RpcObject {
    const base = recordContext ? { ...recordContext } : { ...record.getContext(local) }
    const fieldContext = asRpcObject(record.exprEval(this.description.context ?? {}))
    return { ...base, ...fieldContext }
  }

  getSearchContext(record: DataRecordLike): RpcObject {
    const base = this.getContext(record)
    const searchContext = asRpcObject(record.exprEval(this.description.search_context ?? {}))
    return { ...base, ...searchContext }
  }

  getSearchOrder(record: DataRecordLike): SearchOrder | null {
    const evaluated = record.exprEval(this.description.search_order ?? null)
    return Array.isArray(evaluated) ? evaluated as SearchOrder : null
  }

  protected getScreenDomain(record: DataRecordLike, preValidate?: Domain): Domain {
    const screenInversion = invertDomain(
      [record.group.domain4Inversion(), preValidate ?? []],
      this.name,
      createEvalEnvironment(record),
    )
    if (typeof screenInversion === 'boolean') {
      return screenInversion ? [] : [['id', '=', null]]
    }
    return screenInversion
  }

  getDomains(record: DataRecordLike, preValidate?: Domain): [Domain, Domain] {
    return [this.getScreenDomain(record, preValidate), asDomain(record.exprEval(this.description.domain ?? []))]
  }

  getDomain(record: DataRecordLike): Domain {
    const [screenDomain, attrDomain] = this.getDomains(record)
    return concatDomains([localizeDomain(screenDomain), attrDomain])
  }

  validationDomains(record: DataRecordLike, preValidate?: Domain): Domain {
    const [screenDomain, attrDomain] = this.getDomains(record, preValidate)
    return this.isMany2One ? screenDomain : concatDomains([screenDomain, attrDomain])
  }

  getEval(record: DataRecordLike): unknown {
    return this.get(record)
  }

  getOnChangeValue(record: DataRecordLike): unknown {
    return this.getEval(record)
  }

  setState(
    record: DataRecordLike,
    states: readonly string[] = ['readonly', 'required', 'invisible'],
  ): void {
    const stateChanges = asRpcObject(record.exprEval(this.description.states ?? {}))
    const attrs = this.getStateAttrs(record)
    for (const state of states) {
      if (state === 'readonly' && this.description.readonly) continue
      if (stateChanges[state] !== undefined) {
        attrs[state] = stateChanges[state]
      } else if (this.description[state] !== undefined) {
        attrs[state] = this.description[state]
      }
      if (state === 'readonly' && !(Object.hasOwn(stateChanges, 'editable') ? stateChanges.editable : true)) {
        attrs.readonly = true
      }
    }
    if (record.group.readonly || record.readonly || attrs.domain_readonly ||
      record.group.parentName === this.name) {
      attrs.readonly = true
    }
  }

  getStateAttrs(record: DataRecordLike): Record<string, unknown> {
    if (!Object.hasOwn(record.stateAttrs, this.name)) {
      record.stateAttrs[this.name] = { ...this.description }
    }
    if (record.group.readonly || record.readonly) {
      record.stateAttrs[this.name].readonly = true
    }
    return record.stateAttrs[this.name]
  }

  protected isEmpty(record: DataRecordLike): boolean {
    return !this.getEval(record)
  }

  protected isMissingRequired(record: DataRecordLike): boolean {
    return this.isEmpty(record)
  }

  checkRequired(record: DataRecordLike): boolean {
    const attrs = this.getStateAttrs(record)
    return !stateFlag(attrs.required) || stateFlag(attrs.readonly) || !this.isMissingRequired(record)
  }

  validate(record: DataRecordLike, softvalidation = false, preValidate?: Domain): boolean {
    if (this.description.readonly) return true
    const attrs = this.getStateAttrs(record)
    attrs.domain_readonly = false
    const domain = simplifyDomain(this.validationDomains(record, preValidate))
    let invalid: false | 'required' | 'domain' | Domain =
      !softvalidation && !this.checkRequired(record) ? 'required' : false

    if (compareArrays(domain, [['id', '=', null]])) {
      invalid = 'domain'
    } else {
      const [screenDomain] = this.getDomains(record, preValidate)
      const [unique, field, value] = uniqueValue(domain, this.singleValue)
      const [uniqueFromScreen] = uniqueValue(screenDomain, this.singleValue)
      const optionalEmpty = this.isEmpty(record) && !stateFlag(attrs.required) &&
        !stateFlag(attrs.invisible) && !uniqueFromScreen
      if (!optionalEmpty && unique && !preValidate?.length) {
        const [, ...path] = field.split('.')
        if (!path.length || path.join('.') === 'id') {
          const originalDomain = mergeDomain(record.group.domain.length ? record.group.domain : domain)
          this.setClient(record, value === false ? null : value)
          attrs.domain_readonly = originalDomain[0] === 'AND'
        }
      }
      if (!evaluateDomain(domain, createEvalEnvironment(record))) invalid = domain
    }
    attrs.invalid = invalid
    return !invalid
  }
}

export class CharField extends BaseField {
  protected override readonly defaultValue = ''

  override set(record: DataRecordLike, value: unknown): void {
    if (typeof value === 'string' && this.description.strip) {
      switch (this.description.strip) {
        case 'leading': value = value.trimStart(); break
        case 'trailing': value = value.trimEnd(); break
        default: value = value.trim()
      }
    }
    super.set(record, value)
  }

  override get(record: DataRecordLike): unknown {
    return super.get(record) || this.defaultValue
  }
}

export class SelectionField extends BaseField {
  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    delete record.values[`${this.name}:string`]
    return super.setClient(record, value, forceChange)
  }
}

export class MultiSelectionField extends SelectionField {
  protected override readonly singleValue = false

  override get(record: DataRecordLike): unknown[] | null {
    const value = super.get(record)
    return Array.isArray(value) && value.length ? value.slice().sort() : null
  }

  override getEval(record: DataRecordLike): unknown[] {
    return this.get(record) ?? []
  }

  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    if (value === null) value = []
    if (typeof value === 'string') value = [value]
    if (Array.isArray(value)) value = value.slice().sort()
    return super.setClient(record, value, forceChange)
  }
}

class DateFormattedField extends BaseField {
  dateFormat(record: DataRecordLike): string {
    const context = this.getContext(record)
    return dateFormat(
      typeof context.date_format === 'string' ? context.date_format : undefined,
      localeDateFormat(record.model.session.locale),
    )
  }

}

export class DateField extends DateFormattedField {
  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    return super.setClient(record, value instanceof DateTime ? value.toDate() : value, forceChange)
  }
}

export class DateTimeField extends DateFormattedField {
  timeFormat(record: DataRecordLike): unknown {
    return record.exprEval(this.description.format)
  }

  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    const current = this.get(record)
    if (value instanceof Time) {
      value = current instanceof DateTime ? DateTime.combine(current.toDate(), value)
        : current instanceof DateOnly ? DateTime.combine(current, value) : null
    } else if (value instanceof DateOnly) {
      value = DateTime.combine(value, current instanceof DateTime ? current.toTime() : new Time())
    }
    return super.setClient(record, value, forceChange)
  }
}

export class TimeField extends BaseField {
  timeFormat(record: DataRecordLike): unknown {
    return record.exprEval(this.description.format)
  }

  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    if (value instanceof DateTime) value = value.toTime()
    else if (value instanceof DateOnly) value = new Time()
    return super.setClient(record, value, forceChange)
  }
}

export class TimeDeltaField extends BaseField {
  converter(group: DataRecordLike['group']): DurationConverter | undefined {
    const key = this.description.converter
    if (typeof key !== 'string') return undefined
    const value = group.context[key]
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as DurationConverter : undefined
  }

  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    if (typeof value === 'string') value = parseDuration(value, this.converter(record.group))
    return super.setClient(record, value, forceChange)
  }

  override getClient(record: DataRecordLike): string {
    const value = this.get(record)
    return formatDuration(value instanceof Duration ? value : null, this.converter(record.group))
  }
}

export class BooleanField extends BaseField {
  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    return super.setClient(record, Boolean(value), forceChange)
  }

  override get(record: DataRecordLike): boolean {
    return Boolean(super.get(record))
  }
}

type Digits = [integer: number | null, fraction: number | null]
type FieldSymbol = [symbol: string, position: number]

function asDigits(value: unknown): Digits | undefined {
  if (!Array.isArray(value) || value.length !== 2) return undefined
  const [integer, fraction] = value
  if ((integer === null || typeof integer === 'number') &&
      (fraction === null || typeof fraction === 'number')) {
    return [integer, fraction]
  }
}

function relationKey(record: DataRecordLike, name: string) {
  if (!Object.hasOwn(record.model.fields, name)) return
  const field = record.model.fields[name]
  const relation = field.description.relation
  const id = field.get(record)
  if (relation && typeof id === 'number' && id >= 0) return { relation, id, key: `${relation},${id}` }
}

function fractionDigits(value: string): number {
  const [mantissa, exponent = '0'] = value.toLowerCase().split('e')
  return (mantissa.split('.')[1]?.length ?? 0) - Number(exponent)
}

function scaledInteger(value: string): bigint {
  return BigInt(value.toLowerCase().split('e')[0].replace('.', ''))
}

function decimalQuotient(value: Decimal, factor: number, precision: number): Decimal {
  const text = value.toString()
  const divisor = factor.toString()
  const shift = precision + fractionDigits(divisor) - fractionDigits(text)
  const numerator = scaledInteger(text) * 10n ** BigInt(Math.max(shift, 0))
  const denominator = scaledInteger(divisor) * 10n ** BigInt(Math.max(-shift, 0))
  const quotient = numerator / denominator
  const remainder = numerator % denominator
  const negative = (numerator < 0n) !== (denominator < 0n)
  const abs = (integer: bigint) => integer < 0n ? -integer : integer
  const rounded = abs(remainder) * 2n >= abs(denominator)
    ? quotient + (negative ? -1n : 1n) : quotient
  return new Decimal(`${rounded}e${-precision}`)
}

export class FloatField extends BaseField {
  readonly #digits = new Map<string, Digits>()
  readonly #symbols = new Map<string, FieldSymbol>()
  readonly #pendingDigits = new Map<string, Promise<unknown>>()

  digits(record: DataRecordLike, factor = 1): Digits | undefined {
    const value = record.exprEval(this.description.digits)
    const related = typeof value === 'string' ? relationKey(record, value) : undefined
    const digits = related ? this.#digits.get(related.key) : asDigits(value)
    if (!digits) return
    const [integer, fraction] = digits
    const shift = Math.round(Math.log10(Math.abs(factor)))
    return [integer === null ? null : integer + shift, fraction === null ? null : fraction - shift]
  }

  async loadDigits(record: DataRecordLike, factor = 1): Promise<Digits | undefined> {
    const value = record.exprEval(this.description.digits)
    const related = typeof value === 'string' ? relationKey(record, value) : undefined
    if (related && !this.#digits.has(related.key)) {
      let pending = this.#pendingDigits.get(related.key)
      if (!pending) {
        pending = record.model.session.call({
          method: `model.${related.relation}.get_digits`, params: [related.id], context: {},
        }).finally(() => this.#pendingDigits.delete(related.key))
        this.#pendingDigits.set(related.key, pending)
      }
      try {
        const digits = asDigits(await pending)
        if (digits) this.#digits.set(related.key, digits)
      } catch {
        return undefined
      }
    }
    return this.digits(record, factor)
  }

  async getSymbol(record: DataRecordLike, symbol: string): Promise<FieldSymbol> {
    const related = relationKey(record, symbol)
    if (related) {
      const cached = this.#symbols.get(related.key)
      if (cached) return cached
      try {
        const result = await record.model.session.call({
          method: `model.${related.relation}.get_symbol`,
          params: [related.id, Math.sign(Number(this.get(record) || 0))],
          context: record.getContext(),
        })
        const value: FieldSymbol = Array.isArray(result) && typeof result[0] === 'string' &&
          typeof result[1] === 'number' ? [result[0], result[1]] : ['', 1]
        this.#symbols.set(related.key, value)
        return value
      } catch {
        return ['', 1]
      }
    }
    return ['', 1]
  }

  protected override isMissingRequired(record: DataRecordLike): boolean {
    return this.get(record) === null
  }

  protected convert(value: unknown): number | Decimal | null {
    if (!value && value !== 0) return null
    const number = Number(value)
    return Number.isNaN(number) ? null : number
  }

  protected applyFactor(record: DataRecordLike, value: number | Decimal, factor: number): number | Decimal | null {
    const fraction = this.digits(record)?.[1]
    if (factor === 1 && fraction == null) return value
    const precision = fraction ?? Math.max(0, fractionDigits(String(value)) + Math.ceil(Math.log10(Math.abs(factor))))
    return this.convert((Number(value) / factor).toFixed(Math.max(0, Math.min(100, precision))))
  }

  override setClient(record: DataRecordLike, value: unknown, forceChange = false, factor = 1): void | Promise<void> {
    const converted = this.convert(value)
    return super.setClient(record,
      converted === null || !Number.isFinite(factor) || factor === 0
        ? null : this.applyFactor(record, converted, factor),
      forceChange)
  }

  override getClient(record: DataRecordLike, factor = 1, grouping = true): string {
    const value = this.get(record)
    if (value === null) return ''
    const options: Intl.NumberFormatOptions = { useGrouping: grouping }
    const fraction = this.digits(record, factor)?.[1]
    if (fraction != null) {
      options.minimumFractionDigits = options.maximumFractionDigits = Math.max(0, Math.min(100, fraction))
    }
    const language = record.getContext().language
    const locale = typeof language === 'string' && language ? language.replaceAll('_', '-') : 'en'
    if (value instanceof Decimal && Number.isFinite(factor)) {
      if (factor === 1) return value.format(locale, options)
      const text = value.toString()
      const multiplier = factor.toString()
      const product = scaledInteger(text) * scaledInteger(multiplier)
      return new Decimal(`${product}e${-fractionDigits(text) - fractionDigits(multiplier)}`).format(locale, options)
    }
    return (Number(value) * factor).toLocaleString(locale, options)
  }
}

export class NumericField extends FloatField {
  protected override convert(value: unknown): Decimal | null {
    if (value instanceof Decimal) return value
    if (!value && value !== 0) return null
    try {
      return new Decimal(String(value).trim() || '0')
    } catch {
      return null
    }
  }

  protected override applyFactor(record: DataRecordLike, value: Decimal, factor: number): Decimal {
    const fraction = this.digits(record)?.[1]
    if (factor === 1 && fraction == null) return value
    const precision = fraction ?? Math.max(0, fractionDigits(value.toString()) + Math.ceil(Math.log10(Math.abs(factor))))
    return decimalQuotient(value, factor, precision)
  }
}

export class IntegerField extends FloatField {
  protected override convert(value: unknown): number | null {
    if (!value && value !== 0) return null
    const integer = parseInt(String(value), 10)
    return Number.isNaN(integer) ? null : integer
  }
}

abstract class RelatedField extends BaseField {
  protected getRecName(record: DataRecordLike): string {
    const value = asRpcObject(record.values[`${this.name}.`]).rec_name
    return typeof value === 'string' ? value : ''
  }

  protected setRecName(record: DataRecordLike, recName: unknown): void {
    const key = `${this.name}.`
    record.values[key] = { ...asRpcObject(record.values[key]), rec_name: recName }
  }

  protected loadRecName(record: DataRecordLike, model: string, id: number): Promise<void> {
    const key = `${this.name}.`
    const related = asRpcObject(record.values[key])
    return record.model.session.call({
      method: `model.${model}.read`, params: [[id], ['rec_name']], context: record.getContext(),
    }).then(rows => {
      if (!record.destroyed && record.values[key] === related && Array.isArray(rows)) {
        record.values[key] = { ...related, rec_name: asRpcObject(rows[0]).rec_name ?? '' }
      }
    }, () => undefined)
  }

  override getContext(record: DataRecordLike, recordContext?: RpcObject, local = false): RpcObject {
    const context = super.getContext(record, recordContext, local)
    const name = this.description.datetime_field
    return typeof name === 'string' && name
      ? { ...context, _datetime: record.getEval()[name] as RpcValue } : context
  }

  override validationDomains(record: DataRecordLike, preValidate?: Domain): Domain {
    return this.getDomains(record, preValidate)[0]
  }
}

export class Many2OneField extends RelatedField {
  override set(record: DataRecordLike, value: unknown): void | Promise<void> {
    super.set(record, value)
    const recName = this.getRecName(record)
    this.setRecName(record, recName)
    const model = this.description.relation
    if (!recName && model && typeof value === 'number' && value >= 0) {
      return this.loadRecName(record, model, value)
    }
  }

  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    let name = value === this.get(record) ? this.getRecName(record) : ''
    if (Array.isArray(value)) {
      [value, name] = value
    }
    if (typeof value === 'number' && value < 0 && this.name !== record.group.parentName) {
      value = null
      name = ''
    }
    this.setRecName(record, name)
    return super.setClient(record, value, forceChange)
  }

  override getClient(record: DataRecordLike): string {
    if (!Object.hasOwn(asRpcObject(record.values[`${this.name}.`]), 'rec_name')) {
      void this.set(record, this.get(record))
    }
    return this.getRecName(record)
  }

  override getDomain(record: DataRecordLike): Domain {
    const [screen, attr] = this.getDomains(record)
    return concatDomains([localizeDomain(screen, this.name), attr])
  }

  override getOnChangeValue(record: DataRecordLike): unknown {
    const { parent, parentName, childName } = record.group
    return parent && parentName === this.name
      ? parent.getOnChangeValue([childName]) : super.getOnChangeValue(record)
  }

  protected override isMissingRequired(record: DataRecordLike): boolean {
    return this.get(record) === null
  }
}

function parseReference(value: unknown): [string | null, unknown] | null {
  if (!value) return null
  if (typeof value === 'string') {
    const [model, rawId] = value.split(',')
    const id = parseInt(rawId, 10)
    return [model, Number.isNaN(id) ? rawId || null : id]
  }
  if (Array.isArray(value)) return [value[0], value[1]]
  return null
}

export class ReferenceField extends RelatedField {
  override get(record: DataRecordLike): string | null {
    const ref = parseReference(record.values[this.name])
    return ref?.[0] && ref[1] != null && Number(ref[1]) >= -1 ? ref.join(',') : null
  }

  override getClient(record: DataRecordLike): [string | null, unknown] | null {
    const ref = parseReference(record.values[this.name])
    return ref ? [ref[0], asRpcObject(record.values[`${this.name}.`]).rec_name || ''] : null
  }

  override set(record: DataRecordLike, value: unknown): void | Promise<void> {
    const ref = parseReference(value)
    super.set(record, ref)
    if (!ref) return
    const [model, id] = ref
    const persisted = typeof id === 'number' && id >= 0
    const recName = model ? persisted ? this.getRecName(record) : '' : id
    this.setRecName(record, recName)
    if (!recName && model && persisted) return this.loadRecName(record, model, id)
  }

  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    const ref = parseReference(value)
    if (ref) {
      const [model] = ref
      let id = ref[1]
      let name: unknown
      if (Array.isArray(id)) {
        [id, name] = id
      } else {
        if (typeof id === 'string') {
          const parsed = parseInt(id, 10)
          if (!Number.isNaN(parsed)) id = parsed
        }
        name = [model, id].join(',') === this.get(record) ? this.getRecName(record) : ''
      }
      this.setRecName(record, name)
      return super.setClient(record, [model, id], forceChange)
    }
    return super.setClient(record, null, forceChange)
  }

  override getOnChangeValue(record: DataRecordLike): unknown {
    const { parent, parentName, childName } = record.group
    return parent && parentName === this.name
      ? [parent.model.name, parent.getOnChangeValue([childName])] : super.getOnChangeValue(record)
  }

  override getDomains(record: DataRecordLike, preValidate?: Domain): [Domain, Domain] {
    const model = parseReference(record.values[this.name])?.[0] ?? null
    const domains = asRpcObject(record.exprEval(this.description.domain ?? {}))
    return [this.getScreenDomain(record, preValidate), asDomain(domains[String(model)])]
  }

  override getDomain(record: DataRecordLike): Domain {
    const model = parseReference(record.values[this.name])?.[0] ?? null
    const [screen, attr] = this.getDomains(record)
    const prepared = prepareReferenceDomain(filterLeaf(screen, this.name, model), this.name)
    return concatDomains([localizeDomain(prepared, this.name, true), attr])
  }

  override getSearchOrder(record: DataRecordLike): SearchOrder | null {
    const model = parseReference(record.values[this.name])?.[0] ?? null
    const orders = asRpcObject(record.exprEval(this.description.search_order))
    const order = orders[String(model)]
    return Array.isArray(order) ? order as SearchOrder : null
  }

  getModels(record: DataRecordLike): string[] {
    const [screen, attr] = this.getDomains(record)
    return extractReferenceModels(concatDomains([prepareReferenceDomain(screen, this.name), attr]), this.name)
  }

  protected override isEmpty(record: DataRecordLike): boolean {
    return !this.get(record) || Number(parseReference(record.values[this.name])?.[1]) < 0
  }
}

export class BinaryField extends BaseField {
  protected override hasChanged(previous: unknown, value: unknown): boolean {
    return previous !== value
  }

  getSize(record: DataRecordLike): number | null {
    const value = this.get(record)
    if (typeof value === 'string' || value instanceof Uint8Array) return value.length
    return typeof value === 'number' ? value : null
  }

  async getData(record: DataRecordLike): Promise<unknown> {
    const value = record.values[this.name]
    if (record.id < 0 || value === null || typeof value === 'string' || value instanceof Uint8Array) return value
    const id = record.id
    const rows = await record.model.session.call({
      method: `model.${record.model.name}.read`, params: [[id], [this.name]], context: record.getContext(),
    })
    const data = Array.isArray(rows) ? asRpcObject(rows[0])[this.name] : undefined
    if (!record.destroyed && record.id === id && record.values[this.name] === value) this.set(record, data)
    return data
  }
}

export class DictField extends BaseField {
  protected override readonly defaultValue = {}
  protected override readonly singleValue = false
  readonly keys: Record<string, RpcObject> = Object.create(null)

  override set(record: DataRecordLike, value: unknown): void {
    const entries = asRpcObject(value)
    super.set(record, value ? Object.fromEntries(Object.keys(entries).sort().map(key => [key, entries[key]])) : value)
  }

  override get(record: DataRecordLike): RpcObject {
    return { ...asRpcObject(super.get(record)) }
  }

  override validationDomains(record: DataRecordLike, preValidate?: Domain): Domain {
    return this.getDomains(record, preValidate)[0]
  }

  dateFormat(record: DataRecordLike): string {
    const format = this.getContext(record).date_format
    return dateFormat(
      typeof format === 'string' ? format : undefined,
      localeDateFormat(record.model.session.locale),
    )
  }

  timeFormat(): string {
    return '%X'
  }

  async #loadKeys(record: DataRecordLike, method: string, params: readonly RpcValue[]): Promise<string[]> {
    const rows = await record.model.session.call({
      method: `model.${this.description.schema_model}.${method}`, params, context: this.getContext(record),
    })
    const names: string[] = []
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const key = asRpcObject(row)
        if (typeof key.name !== 'string') continue
        this.keys[key.name] = key
        names.push(key.name)
      }
    }
    return names
  }

  async addKeys(keys: readonly string[], record: DataRecordLike): Promise<void> {
    const limit = record.group instanceof Group ? record.group.config.limit : DEFAULT_DATA_CONFIG.limit
    const batchSize = Math.max(1, Math.min(10, limit))
    const domain = this.getDomain(record) as unknown as RpcValue
    const pending: Promise<string[]>[] = []
    for (let index = 0; index < keys.length; index += batchSize) {
      pending.push(this.#loadKeys(record, 'search_get_keys', [[['name', 'in', keys.slice(index, index + batchSize)], domain], limit]))
    }
    await Promise.all(pending)
  }

  addNewKeys(ids: readonly number[], record: DataRecordLike): Promise<string[]> {
    return this.#loadKeys(record, 'get_keys', [ids])
  }

  override validate(record: DataRecordLike, softvalidation = false, preValidate?: Domain): boolean {
    const valid = super.validate(record, softvalidation, preValidate)
    if (this.description.readonly) return valid
    const value = this.get(record)
    const decoder = new Decoder()
    const domains = Object.keys(value).flatMap(key => {
      const domain = this.keys[key]?.domain
      return domain ? [asDomain(typeof domain === 'string' ? decoder.decode(domain) : domain)] : []
    })
    const validValue = Boolean(evaluateDomain(domains, value))
    if (!validValue) this.getStateAttrs(record).invalid = 'domain'
    return valid && validValue
  }
}

type CollectionCommand =
  | ['add' | 'remove' | 'delete', number[]]
  | ['create', Record<string, unknown>[]]
  | ['write', ...(number[] | Record<string, unknown>)[]]

type CollectionChange = {
  add?: readonly (readonly [number, Record<string, unknown>])[]
  update?: readonly Record<string, unknown>[]
  remove?: readonly number[]
  delete?: readonly number[]
}

export class One2ManyField extends BaseField {
  protected override readonly singleValue = false

  #makeGroup(record: DataRecordLike, model?: Model): Group {
    if (!(record.group instanceof Group)) throw new TypeError('Collection fields require a Group')
    const relation = this.description.relation ?? ''
    const group = new Group(model ?? (relation === record.model.name
      ? record.group.model
      : record.model.session.getModel?.(relation)
        ?? new Model(relation, record.model.session)), {
      config: record.group.config,
      modelAccess: record.group.modelAccess,
    })
    group.setParent(record as DataRecord)
    group.parentName = this.description.relation_field ?? ''
    group.childName = this.name
    const datetime = this.description.datetime_field
    group.parentDatetimeField = typeof datetime === 'string' ? datetime : undefined
    record.values[this.name] = group
    return group
  }

  #withFields(
    record: DataRecordLike, group: Group, rows: readonly Record<string, unknown>[],
    apply: () => void | Promise<void>, useViews = true, notify = true,
  ): void | Promise<void> {
    const fields: Record<string, FieldDescription> = Object.create(null)
    const unknown = new Set<string>()
    const viewFields = useViews
      ? Object.assign({}, ...Object.values(this.description.views ?? {}).map(view => view.fields))
      : {}
    for (const row of rows) {
      for (const name of Object.keys(row)) {
        if (name === 'id' || name.startsWith('_') || name.includes('.') || name.includes(':') ||
          Object.hasOwn(group.model.fields, name)) continue
        if (Object.hasOwn(viewFields, name)) fields[name] = viewFields[name]
        else unknown.add(name)
      }
    }
    const finish = (remote: Record<string, FieldDescription>) => {
      if (record.destroyed || record.values[this.name] !== group) return
      const added = { ...fields, ...remote }
      if (Object.keys(added).length) {
        return group.addFields(added, notify).then(() => {
          if (!record.destroyed && record.values[this.name] === group) return apply()
        })
      }
      return apply()
    }
    return unknown.size && this.description.relation
      ? group.model.execute<Record<string, FieldDescription>>('fields_get', [[...unknown]], this.getContext(record))
        .then(remote => finish(remote), () => undefined)
      : finish({})
  }

  #setValues(
    record: DataRecordLike, group: Group, value: unknown, defaults = false,
    modified = false, preloaded?: unknown, notify = true,
  ): void | Promise<void> {
    const items = Array.isArray(value) ? value : []
    if (!items.length || typeof items[0] === 'number' || typeof items[0] === 'string') {
      const ids = items.map(Number)
      const rows: RecordReadRow[] = Array.isArray(preloaded) ? preloaded : []
      return this.#withFields(record, group, rows, () => {
        const selected = new Set(ids)
        for (const child of [...group]) {
          if (!selected.has(child.id)) group.remove(child, true, false, false)
        }
        const byId = Object.fromEntries(rows.map(row => [row.id, row]))
        const children = group.load(ids)
        const pending = children.map(child => group.applyPreloaded(child, byId)).filter(Boolean)
        if (children.length && (modified || defaults)) {
          for (const child of children) child.modifiedFields.id = true
          if (notify) group.recordModified()
        }
        if (pending.length) return Promise.all(pending).then(() => undefined)
      }, true, notify)
    }
    const rows = items as Record<string, unknown>[]
    return this.#withFields(record, group, rows, () => {
      const pending = rows.map(values => {
        const id = typeof values.id === 'number' ? values.id : null
        const child = (id === null ? undefined : group.get(id)) ?? group.newRecord(false, id)
        if (defaults) {
          const applied = child.setDefault(values, false, false)
          group.add(child, -1, false)
          return applied
        }
        group.add(child, -1, false)
        delete child.modifiedFields.id
        return child.set(values, false)
      })
      if (notify) group.recordModified()
      return Promise.all(pending).then(() => undefined)
    }, true, notify)
  }

  override set(record: DataRecordLike, value: unknown, defaults = false, preloaded?: unknown): void | Promise<void> {
    const previous = record.values[this.name]
    if (previous instanceof Group) previous.destroy()
    const group = this.#makeGroup(record, previous instanceof Group ? previous.model : undefined)
    return this.#setValues(record, group, value, defaults, false, preloaded)
  }

  override setClient(record: DataRecordLike, value: unknown, forceChange = false): void | Promise<void> {
    const ids = Array.isArray(value) ? value.slice().sort() : typeof value === 'number' ? [value] : []
    const modified = !compareArrays([...this.getEval(record)].sort(), ids)
    const pending = this.#setValues(record, this.getClient(record), ids, false, modified, undefined, false)
    const finish = () => this.finishClientChange(record, modified, forceChange)
    return pending ? pending.then(finish) : finish()
  }

  override setDefault(record: DataRecordLike, value: unknown): void | Promise<void> {
    record.modifiedFields[this.name] = true
    return this.set(record, value, true)
  }

  override setOnChange(record: DataRecordLike, value: unknown): void | Promise<void> {
    record.modifiedFields[this.name] = true
    const group = this.getClient(record)
    if (Array.isArray(value)) return this.#setValues(record, group, value, false, true, undefined, false)
    if (!value) return
    const { add = [], update = [], remove = [], delete: deleted = [] } = value as CollectionChange
    return this.#withFields(record, group, [...add.map(([, values]) => values), ...update], () => {
      for (const id of deleted) {
        const child = group.get(id)
        if (child) group.remove(child, false, false, false)
      }
      for (const id of remove) {
        const child = group.get(id)
        if (child) group.remove(child, true, false, false)
      }
      const pending = add.map(([position, { id, ...values }]) => {
        const child = (typeof id === 'number' ? group.get(id) : undefined) ??
          group.newRecord(false, typeof id === 'number' ? id : null)
        group.add(child, position, false)
        return child.setOnChange(values, false)
      })
      for (const values of update) {
        const child = typeof values.id === 'number' ? group.get(values.id) : undefined
        if (child) pending.push(child.setOnChange(values, false))
      }
      return Promise.all(pending).then(() => undefined)
    }, false, false)
  }

  override getClient(record: DataRecordLike): Group {
    const group = record.values[this.name]
    return group instanceof Group ? group : this.#makeGroup(record)
  }

  #activeRecords(record: DataRecordLike): DataRecord[] {
    const group = record.values[this.name]
    return group instanceof Group ? group.records.filter(child => !child.removed && !child.deleted) : []
  }

  override get(record: DataRecordLike): CollectionCommand[] {
    const group = record.values[this.name]
    if (!(group instanceof Group)) return []
    const add: number[] = []
    const create: Record<string, unknown>[] = []
    const write: (number[] | Record<string, unknown>)[] = []
    const parentName = this.description.relation_field ?? ''
    for (const child of this.#activeRecords(record)) {
      if (child.id >= 0 && !child.modified) continue
      const values = child.get()
      delete values[parentName]
      if (child.id < 0) {
        create.push(values)
      } else {
        add.push(child.id)
        if (Object.keys(values).length) write.push([child.id], values)
      }
    }
    const result: CollectionCommand[] = []
    if (add.length) result.push(['add', add])
    if (create.length) result.push(['create', create])
    if (write.length) result.push(['write', ...write])
    if (group.recordRemoved.length) result.push(['remove', group.recordRemoved.map(child => child.id)])
    if (group.recordDeleted.length) result.push(['delete', group.recordDeleted.map(child => child.id)])
    return result
  }

  override getEval(record: DataRecordLike): number[] {
    return this.#activeRecords(record).map(child => child.id)
  }

  override getOnChangeValue(record: DataRecordLike): unknown {
    return this.#activeRecords(record).map(child => child.getOnChangeValue([this.description.relation_field ?? '']))
  }

  override getTimestamp(record: DataRecordLike): Record<string, string | null> {
    const group = record.values[this.name]
    const timestamps: Record<string, string | null> = {}
    if (group instanceof Group) {
      for (const child of new Set([...group.records.filter(child => child.modified), ...group.recordRemoved, ...group.recordDeleted])) {
        Object.assign(timestamps, child.getTimestamp())
      }
    }
    return timestamps
  }

  override getDomain(record: DataRecordLike): Domain {
    return asDomain(record.exprEval(this.description.domain ?? []))
  }

  override validationDomains(record: DataRecordLike, preValidate?: Domain): Domain {
    return this.getScreenDomain(record, preValidate)
  }

  override validate(record: DataRecordLike, softvalidation = false, preValidate?: Domain): boolean {
    const group = record.values[this.name]
    let invalidChildren = false
    if (group instanceof Group) {
      const cleaned = record.group instanceof Group ? record.group.clean4Inversion(preValidate ?? []) : preValidate ?? []
      const inverted = invertDomain([cleaned], this.name, createEvalEnvironment(record))
      const domain: Domain = inverted === true ? [] : inverted === false
        ? [['id', '=', null]] : localizeDomain(inverted, this.name)
      for (const child of group) {
        if (child.id >= 0 && !child.getLoaded() && !preValidate?.length) continue
        if (!child.validate(null, softvalidation, domain)) invalidChildren = true
      }
    }
    const valid = super.validate(record, softvalidation, preValidate)
    if (valid && invalidChildren) this.getStateAttrs(record).invalid = 'children'
    return valid && !invalidChildren
  }

  override setState(record: DataRecordLike, states?: readonly string[]): void {
    this.getClient(record)
    super.setState(record, states)
  }

  protected override isEmpty(record: DataRecordLike): boolean {
    return this.getEval(record).length === 0
  }
}

export class Many2ManyField extends One2ManyField {
  override getOnChangeValue(record: DataRecordLike): number[] {
    return this.getEval(record)
  }
}

export function createDefaultField(description: FieldDescription): FieldAdapter {
  switch (description.type) {
    case 'selection': return new SelectionField(description)
    case 'multiselection': return new MultiSelectionField(description)
    case 'datetime':
    case 'timestamp': return new DateTimeField(description)
    case 'date': return new DateField(description)
    case 'time': return new TimeField(description)
    case 'timedelta': return new TimeDeltaField(description)
    case 'float': return new FloatField(description)
    case 'numeric': return new NumericField(description)
    case 'integer': return new IntegerField(description)
    case 'boolean': return new BooleanField(description)
    case 'many2one':
    case 'one2one': return new Many2OneField(description)
    case 'one2many': return new One2ManyField(description)
    case 'many2many': return new Many2ManyField(description)
    case 'reference': return new ReferenceField(description)
    case 'binary': return new BinaryField(description)
    case 'dict': return new DictField(description)
    default: return new CharField(description)
  }
}
