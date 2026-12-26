// Ported from Tryton's sao/src/pyson.js; see COPYRIGHT and LICENSE.

type ValueType = 'undefined' | 'boolean' | 'number' | 'bigint' | 'string'
  | 'symbol' | 'function' | 'object' | 'integer'

export abstract class Expression {
  abstract pyson(): { __class__: string }
  abstract types(): ValueType[]
  protected abstract stringParams(): unknown[]

  get(key: unknown, fallback: unknown = ''): Get {
    return new Get(this, key, fallback)
  }

  in_(object: unknown): In {
    return new In(this, object)
  }

  includes(key: unknown): In {
    return new In(key, this)
  }

  contains(key: unknown): In {
    return this.includes(key)
  }

  toString(): string {
    return this.pyson().__class__ + '(' + this.stringParams().map(stringify).join(', ') + ')'
  }
}

export function stringify(value: unknown): string | undefined {
  if (value instanceof Expression) return value.toString()
  if (Array.isArray(value)) return '[' + value.map(stringify).join(', ') + ']'
  if (value !== null && typeof value === 'object') {
    return '{' + Object.entries(value).map(([key, item]) =>
      JSON.stringify(key) + ': ' + stringify(item)).join(', ') + '}'
  }
  return JSON.stringify(value)
}

function typesOf(value: unknown): ValueType[] {
  return value instanceof Expression ? value.types() : [typeof value]
}

function sameTypes(first: ValueType[], second: ValueType[]): boolean {
  return first.every(type => second.includes(type)) && second.every(type => first.includes(type))
}

function needsBoolean(value: unknown, allowObject = false): boolean {
  const types = typesOf(value)
  return !types.includes('boolean') || types.some(type =>
    type !== 'boolean' && !(allowObject && type === 'object'))
}

function asBoolean(value: unknown, allowObject = false): unknown {
  return needsBoolean(value, allowObject) ? new Bool(value) : value
}

abstract class BooleanExpression extends Expression {
  types(): ValueType[] { return ['boolean'] }
}

export class Eval extends Expression {
  constructor(readonly name: string, readonly fallback: unknown = '') { super() }

  pyson() { return { __class__: 'Eval' as const, v: this.name, d: this.fallback } }
  types(): ValueType[] { return typesOf(this.fallback) }
  protected stringParams() { return this.fallback === '' ? [this.name] : [this.name, this.fallback] }

  get basename(): string {
    return this.name.replace(/^_parent_/, '').split('.', 1)[0]
  }

  static create(name: string, fallback: unknown = ''): Eval {
    return new Eval(name, fallback)
  }
}

abstract class UnaryBoolean extends BooleanExpression {
  protected abstract readonly tag: 'Not' | 'Bool'

  constructor(readonly value: unknown) { super() }

  pyson() { return { __class__: this.tag, v: this.value } }
  protected stringParams() { return [this.value] }
}

export class Bool extends UnaryBoolean {
  protected readonly tag = 'Bool'
}

export class Not extends UnaryBoolean {
  protected readonly tag = 'Not'

  constructor(value: unknown) { super(asBoolean(value, true)) }
}

abstract class Junction extends BooleanExpression {
  protected abstract readonly tag: 'And' | 'Or'
  readonly statements: readonly unknown[]

  constructor(...statements: unknown[]) {
    super()
    if (statements.length < 2) throw new TypeError('must have at least 2 statements')
    this.statements = statements.map(statement => asBoolean(statement))
  }

  pyson() { return { __class__: this.tag, s: this.statements } }
  protected stringParams() { return [...this.statements] }
}

export class And extends Junction {
  protected readonly tag = 'And'
}

export class Or extends Junction {
  protected readonly tag = 'Or'
}

export class Equal extends BooleanExpression {
  constructor(readonly first: unknown, readonly second: unknown) {
    super()
    if (!sameTypes(typesOf(first), typesOf(second))) {
      throw new TypeError('statements must have the same type')
    }
  }

  pyson() { return { __class__: 'Equal' as const, s1: this.first, s2: this.second } }
  protected stringParams() { return [this.first, this.second] }
}

abstract class OrderedComparison extends BooleanExpression {
  protected abstract readonly tag: 'Greater' | 'Less'
  readonly inclusive: unknown

  constructor(readonly first: unknown, readonly second: unknown, inclusive: unknown = false) {
    super()
    for (const statement of [first, second]) {
      if (typesOf(statement).some(type => type !== 'number' && type !== 'object')) {
        throw new TypeError('statement must be an integer, float, date, datetime or timedelta')
      }
    }
    this.inclusive = asBoolean(inclusive)
  }

  pyson() { return { __class__: this.tag, s1: this.first, s2: this.second, e: this.inclusive } }
  protected stringParams() { return [this.first, this.second, this.inclusive] }
}

export class Greater extends OrderedComparison {
  protected readonly tag = 'Greater'
}

export class Less extends OrderedComparison {
  protected readonly tag = 'Less'
}

export class If extends Expression {
  readonly condition: unknown

  constructor(condition: unknown, readonly thenValue: unknown, readonly elseValue: unknown = null) {
    super()
    this.condition = asBoolean(condition)
  }

  pyson() { return { __class__: 'If' as const, c: this.condition, t: this.thenValue, e: this.elseValue } }
  types(): ValueType[] { return [...new Set([...typesOf(this.thenValue), ...typesOf(this.elseValue)])] }
  protected stringParams() { return [this.condition, this.thenValue, this.elseValue] }
}

function isContainer(value: unknown): boolean {
  return value instanceof Expression
    ? sameTypes(value.types(), ['object'])
    : (value !== null && typeof value === 'object') || typeof value === 'function'
}

export class Get extends Expression {
  constructor(readonly object: unknown, readonly key: unknown, readonly fallback: unknown = null) {
    super()
    if (!isContainer(object)) throw new TypeError('obj must be a dict')
    if (!sameTypes(typesOf(key), ['string'])) throw new TypeError('key must be a string')
  }

  pyson() { return { __class__: 'Get' as const, v: this.object, k: this.key, d: this.fallback } }
  types(): ValueType[] { return typesOf(this.fallback) }
  protected stringParams() {
    return this.fallback === '' ? [this.object, this.key] : [this.object, this.key, this.fallback]
  }

  toString(): string {
    if (this.object instanceof Expression) {
      return `${this.object}.get(${this.stringParams().slice(1).map(stringify).join(', ')})`
    }
    return super.toString()
  }
}

export class In extends BooleanExpression {
  constructor(readonly key: unknown, readonly object: unknown) {
    super()
    if (typesOf(key).some(type => type !== 'number' && type !== 'string')) {
      throw new TypeError('key must be a string or a number')
    }
    if (!isContainer(object)) throw new TypeError('obj must be a dict or a list')
  }

  pyson() { return { __class__: 'In' as const, k: this.key, v: this.object } }
  protected stringParams() { return [this.key, this.object] }

  toString(): string {
    if (this.object instanceof Expression) {
      return `${this.object}.includes(${[stringify(this.key)].join('')})`
    }
    if (this.key instanceof Expression) return `${this.key}.in_(${stringify(this.object)})`
    return super.toString()
  }
}

function checkDatePart(value: unknown, name: string) {
  if (value instanceof Expression
    ? value.types().some(type => type !== 'number' && type !== 'object')
    : value !== null && typeof value !== 'number') {
    throw new TypeError(name + ' must be an integer or None')
  }
}

abstract class CalendarExpression extends Expression {
  constructor(
    readonly year: unknown, readonly month: unknown, readonly day: unknown,
    readonly deltaYears: unknown, readonly deltaMonths: unknown, readonly deltaDays: unknown,
    readonly start: unknown,
  ) {
    super()
    for (const [part, value] of Object.entries({
      year, month, day, delta_years: deltaYears, delta_months: deltaMonths, delta_days: deltaDays,
    })) checkDatePart(value, part)
  }

  protected dateFields() {
    return {
      y: this.year, M: this.month, d: this.day,
      dy: this.deltaYears, dM: this.deltaMonths, dd: this.deltaDays, start: this.start,
    }
  }

  types(): ValueType[] { return ['object'] }
}

export class Date extends CalendarExpression {
  constructor(
    year: unknown = null, month: unknown = null, day: unknown = null,
    deltaYears: unknown = 0, deltaMonths: unknown = 0, deltaDays: unknown = 0, start: unknown = null,
  ) {
    super(year, month, day, deltaYears, deltaMonths, deltaDays, start)
  }

  pyson() { return { __class__: 'Date' as const, ...this.dateFields() } }
  protected stringParams() {
    return [this.year, this.month, this.day, this.deltaYears, this.deltaMonths, this.deltaDays, this.start]
  }
}

export class DateTime extends CalendarExpression {
  constructor(
    year: unknown = null, month: unknown = null, day: unknown = null,
    readonly hour: unknown = null, readonly minute: unknown = null, readonly second: unknown = null,
    readonly microsecond: unknown = null, deltaYears: unknown = 0, deltaMonths: unknown = 0,
    deltaDays: unknown = 0, readonly deltaHours: unknown = 0, readonly deltaMinutes: unknown = 0,
    readonly deltaSeconds: unknown = 0, readonly deltaMicroseconds: unknown = 0, start: unknown = null,
  ) {
    super(year, month, day, deltaYears, deltaMonths, deltaDays, start)
    for (const [part, value] of Object.entries({
      hour, minute, second, microsecond, delta_hours: deltaHours, delta_minutes: deltaMinutes,
      delta_seconds: deltaSeconds, delta_microseconds: deltaMicroseconds,
    })) checkDatePart(value, part)
  }

  pyson() {
    return {
      __class__: 'DateTime' as const, ...this.dateFields(),
      h: this.hour, m: this.minute, s: this.second, ms: this.microsecond,
      dh: this.deltaHours, dm: this.deltaMinutes, ds: this.deltaSeconds, dms: this.deltaMicroseconds,
    }
  }

  protected stringParams() {
    return [
      this.year, this.month, this.day, this.hour, this.minute, this.second, this.microsecond,
      this.deltaYears, this.deltaMonths, this.deltaDays, this.deltaHours, this.deltaMinutes,
      this.deltaSeconds, this.deltaMicroseconds, this.start,
    ]
  }
}

export class TimeDelta extends Expression {
  readonly days: number
  readonly seconds: number
  readonly microseconds: number

  constructor(days: unknown = 0, seconds: unknown = 0, microseconds: unknown = 0) {
    super()
    if (typeof days !== 'number') throw new TypeError('days must be an integer')
    if (typeof seconds !== 'number') throw new TypeError('seconds must be an integer')
    if (typeof microseconds !== 'number') throw new TypeError('microseconds must be an integer')
    this.days = days
    this.seconds = seconds
    this.microseconds = microseconds
  }

  pyson() { return { __class__: 'TimeDelta' as const, d: this.days, s: this.seconds, m: this.microseconds } }
  types(): ValueType[] { return ['object'] }
  protected stringParams() { return [this.days, this.seconds, this.microseconds] }
}

export class Len extends Expression {
  constructor(readonly value: unknown) {
    super()
    if (value instanceof Expression
      ? !sameTypes(value.types(), ['object', 'string'])
      : typeof value !== 'object' && typeof value !== 'string') {
      throw new TypeError('value must be an object or a string')
    }
  }

  pyson() { return { __class__: 'Len' as const, v: this.value } }
  types(): ValueType[] { return ['integer'] }
  protected stringParams() { return [this.value] }
}
