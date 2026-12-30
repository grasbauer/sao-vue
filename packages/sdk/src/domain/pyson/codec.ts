// Ported from Tryton's sao/src/pyson.js; see COPYRIGHT and LICENSE.
import moment from 'moment'
import type { Moment } from 'moment'
import { systemClock } from '../../core/values/clock'
import type { Clock } from '../../core/values/clock'
import { Decimal } from '../../core/values/decimal'
import { Duration } from '../../core/values/duration'
import { DateOnly, DateTime as DateTimeValue, Time } from '../../core/values/temporal'
import {
  And, Bool, Date, DateTime, Equal, Eval, Expression, Get, Greater, If, In, Len, Less, Not, Or, TimeDelta,
} from './ast'

export type Context = Readonly<Record<string, unknown>>

// A datetime without a start is calculated in UTC, including when used as another expression's start.
const utcDateTimes = new WeakSet<DateTimeValue>()

export class Encoder {
  encode(value?: unknown): string {
    return JSON.stringify(value, (_key, item: unknown) => {
      if (item instanceof Expression) return item.pyson()
      if (item instanceof DateOnly) {
        const { year, month, day } = item.toParts()
        return new Date(year, month + 1, day).pyson()
      }
      if (item instanceof DateTimeValue) {
        const { year, month, day, hour, minute, second, millisecond } =
          utcDateTimes.has(item) ? item.toUTCParts() : item.toLocalParts()
        return new DateTime(year, month + 1, day, hour, minute, second, millisecond * 1000).pyson()
      }
      if (item instanceof Time) {
        const time = item.toParts()
        // Sao's encoder would treat a Moment time like a datetime.
        return new DateTime(1970, 1, 1, time.hour, time.minute, time.second, time.millisecond * 1000).pyson()
      }
      if (item instanceof Duration) {
        const duration = moment.duration(item.asSeconds(), 'seconds')
        return new TimeDelta(Math.round(duration.asDays()), duration.seconds(), duration.milliseconds() * 1000).pyson()
      }
      if (item instanceof Decimal) return Number(item.toString())
      return item ?? null
    })
  }
}

type Tagged = Record<string, unknown> & { __class__: string }

function isTagged(value: unknown): value is Tagged {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, '__class__')
    && typeof (value as { __class__: unknown }).__class__ === 'string'
}

function decodeExpression(node: Tagged): unknown {
  switch (node.__class__) {
    case 'Eval': return new Eval(evalName(node.v), node.d)
    case 'Not': return new Not(node.v)
    case 'Bool': return new Bool(node.v)
    case 'And': return new And(...statements(node.s))
    case 'Or': return new Or(...statements(node.s))
    case 'Equal': return new Equal(node.s1, node.s2)
    case 'Greater': return new Greater(node.s1, node.s2, node.e)
    case 'Less': return new Less(node.s1, node.s2, node.e)
    case 'If': return new If(node.c, node.t, node.e)
    case 'Get': return new Get(node.v, node.k, node.d)
    case 'In': return new In(node.k, node.v)
    case 'Date': return new Date(node.y, node.M, node.d, node.dy, node.dM, node.dd, node.start)
    case 'DateTime':
      return new DateTime(node.y, node.M, node.d, node.h, node.m, node.s, node.ms,
        node.dy, node.dM, node.dd, node.dh, node.dm, node.ds, node.dms, node.start)
    case 'TimeDelta': return new TimeDelta(node.d, node.s, node.m)
    case 'Len': return new Len(node.v)
    default: return node
  }
}

function evalName(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Eval name must be a string')
  return value
}

function statements(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError('statements must be an array')
  return value
}

function container(value: unknown): value is Record<PropertyKey, unknown> {
  return (value !== null && typeof value === 'object') || typeof value === 'function'
}

function property(key: unknown, value: unknown): unknown {
  return container(value) ? value[String(key)] : undefined
}

function lookup(name: string, fallback: unknown, context: unknown): unknown {
  if (!container(context)) return fallback
  if (name in context) return context[name] === undefined ? fallback : context[name]
  const dot = name.indexOf('.')
  if (dot < 0) return fallback
  return lookup(name.slice(dot + 1), fallback, context[name.slice(0, dot)])
}

function truth(value: unknown): boolean {
  if (value instanceof Time) return Object.values(value.toParts()).some(Boolean)
  if (value instanceof Duration) return Boolean(value.asSeconds())
  if (value instanceof Decimal || value instanceof Number) return Boolean(Number(value))
  if (value instanceof DateOnly || value instanceof DateTimeValue) return true
  if (container(value)) {
    return Object.keys(value).length > 0 || inheritedEnumerable(value)
  }
  return Boolean(value)
}

function inheritedEnumerable(value: object): boolean {
  for (const key in value) {
    if (!Object.hasOwn(value, key)) return true
  }
  return false
}

function temporal(value: unknown): value is DateOnly | DateTimeValue | Time {
  return value instanceof DateOnly || value instanceof DateTimeValue || value instanceof Time
}

function equal(first: unknown, second: unknown, inArray = false): boolean {
  if (Array.isArray(first) && Array.isArray(second)) {
    if (first.length !== second.length) return false
    for (let index = 0; index < first.length; index++) {
      if (!equal(first[index], second[index], true)) return false
    }
    return true
  }
  if (temporal(first) && temporal(second)) {
    if (inArray) {
      // Sao.common.compare uses conjunction for differences inside arrays.
      return !((first instanceof DateOnly) !== (second instanceof DateOnly)
        && (first instanceof DateTimeValue) !== (second instanceof DateTimeValue)
        && first.valueOf() !== second.valueOf())
    }
    return first.kind === second.kind && first.valueOf() === second.valueOf()
  }
  if (first instanceof Duration && second instanceof Duration) return first.asSeconds() === second.asSeconds()
  if (first instanceof Decimal || second instanceof Decimal
    || (inArray && (first instanceof Number || second instanceof Number))) {
    if (!inArray && (first == null || second == null)) return false
    return Number(first) === Number(second)
  }
  return first == second
}

function number(value: unknown): number {
  return value instanceof Duration ? value.asSeconds() * 1000 : Number(value)
}

function dateTimeMoment(value: DateTimeValue): Moment {
  return utcDateTimes.has(value) ? moment.utc(value.valueOf()) : moment(value.valueOf())
}

function evaluateDate(node: Tagged, clock: Clock): DateOnly | DateTimeValue {
  const start = node.start
  const datetime = node.__class__ === 'DateTime'
  let date: Moment
  if (datetime) {
    if (start instanceof DateTimeValue) {
      date = dateTimeMoment(start)
    } else if (start instanceof DateOnly) {
      const { year, month, day } = start.toParts()
      date = moment([year, month, day])
    } else {
      date = moment.utc(clock.now())
    }
  } else if (start instanceof DateOnly) {
    date = moment.utc(start.valueOf())
  } else if (start instanceof DateTimeValue) {
    date = dateTimeMoment(start).startOf('day').utc(true)
  } else {
    date = moment(clock.now()).startOf('day').utc(true)
  }

  if (node.y) date.year(Number(node.y))
  if (node.M) date.month(Number(node.M) - 1)
  if (node.d) date.date(Number(node.d))
  if (datetime) {
    if (node.h != null) date.hour(Number(node.h))
    if (node.m != null) date.minute(Number(node.m))
    if (node.s != null) date.second(Number(node.s))
    if (node.ms != null) date.millisecond(Number(node.ms) / 1000)
  }
  if (node.dy) date.add(Number(node.dy), 'year')
  if (node.dM) date.add(Number(node.dM), 'month')
  if (node.dd) date.add(Number(node.dd), 'day')
  if (datetime) {
    if (node.dh) date.add(Number(node.dh), 'hour')
    if (node.dm) date.add(Number(node.dm), 'minute')
    if (node.ds) date.add(Number(node.ds), 'second')
    if (node.dms) date.add(Number(node.dms) / 1000, 'millisecond')
    const result = DateTimeValue.fromEpochMilliseconds(date.valueOf())
    if (date.isUTC()) utcDateTimes.add(result)
    return result
  }
  return new DateOnly({ year: date.year(), month: date.month(), day: date.date() })
}

function evaluateNode(node: Tagged, context: Context, clock: Clock): unknown {
  switch (node.__class__) {
    case 'Eval': return lookup(evalName(node.v), node.d, context)
    case 'Bool': return truth(node.v)
    case 'Not': return !truth(node.v)
    case 'And': return statements(node.s).reduce((result: unknown, item) => result && item, true)
    case 'Or': return statements(node.s).reduce((result: unknown, item) => result || item, false)
    case 'Equal': return equal(node.s1, node.s2)
    case 'Greater':
    case 'Less': {
      if (node.s1 == null || node.s2 == null) return false
      const first = number(node.s1)
      const second = number(node.s2)
      if (node.__class__ === 'Greater') return node.e ? first >= second : first > second
      return node.e ? first <= second : first < second
    }
    case 'If': return node.c ? node.t : node.e
    case 'Get': return container(node.v) && String(node.k) in node.v ? property(node.k, node.v) : node.d
    case 'In': {
      if (typeof node.v === 'string') return node.v.includes(String(node.k))
      const includes = property('includes', node.v)
      return typeof includes === 'function' ? includes.call(node.v, node.k) : Boolean(property(node.k, node.v))
    }
    case 'Date':
    case 'DateTime': return evaluateDate(node, clock)
    case 'TimeDelta':
      return new Duration({ days: Number(node.d), seconds: Number(node.s), milliseconds: Number(node.m) / 1000 })
    case 'Len':
      return typeof node.v === 'object' ? Object.keys(node.v as object).length : property('length', Object(node.v))
    default: return node
  }
}

export class Decoder {
  constructor(
    readonly context: Context = {},
    readonly noeval = false,
    readonly clock: Clock = systemClock,
  ) {}

  decode(source: string): unknown {
    return JSON.parse(source, (_key, value: unknown) =>
      !isTagged(value) ? value : this.noeval ? decodeExpression(value) : evaluateNode(value, this.context, this.clock))
  }
}
