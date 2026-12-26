import { Decimal } from '../core/values/decimal'
import { Duration } from '../core/values/duration'
import { DateOnly, DateTime, Time } from '../core/values/temporal'

type Scalar = null | boolean | number | string
export type JsonValue = Scalar | readonly JsonValue[] | { readonly [key: string]: JsonValue }
export type RpcValue = Scalar | DateOnly | DateTime | Time | Duration | Decimal | Uint8Array
  | readonly RpcValue[] | RpcObject
export interface RpcObject { readonly [key: string]: RpcValue }

function encodeBytes(bytes: Uint8Array): string {
  const chunks: string[] = []
  const size = 0xffff
  for (let offset = 0; offset < bytes.length; offset += size) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + size)))
  }
  return btoa(chunks.join(''))
}

export function encodeValue(value: RpcValue): JsonValue {
  if (value instanceof DateTime) {
    const { year, month, day, hour, minute, second, millisecond } = value.toUTCParts()
    return { __class__: 'datetime', year, month: month + 1, day, hour, minute, second, microsecond: millisecond * 1000 }
  }
  if (value instanceof DateOnly) {
    const { year, month, day } = value.toParts()
    return { __class__: 'date', year, month: month + 1, day }
  }
  if (value instanceof Time) {
    const { hour, minute, second, millisecond } = value.toParts()
    return { __class__: 'time', hour, minute, second, microsecond: millisecond * 1000 }
  }
  if (value instanceof Duration) return { __class__: 'timedelta', seconds: value.asSeconds() }
  if (value instanceof Decimal) return { __class__: 'Decimal', decimal: value.toString() }
  if (value instanceof Uint8Array) return { __class__: 'bytes', base64: encodeBytes(value) }
  if (Array.isArray(value)) return value.map(encodeValue)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeValue(item)]))
  }
  return value
}

function isJsonArray(value: JsonValue): value is readonly JsonValue[] {
  return Array.isArray(value)
}

export function decodeValue(value: JsonValue): RpcValue {
  if (isJsonArray(value)) return value.map(decodeValue)
  if (value === null || typeof value !== 'object') return value

  const number = (key: string) => {
    const field = value[key]
    if (typeof field !== 'number' || !Number.isFinite(field)) throw new TypeError(`Invalid RPC field: ${key}`)
    return field
  }
  const text = (key: string) => {
    const field = value[key]
    if (typeof field !== 'string') throw new TypeError(`Invalid RPC field: ${key}`)
    return field
  }
  const date = () => ({ year: number('year'), month: number('month') - 1, day: number('day') })
  const time = () => ({ hour: number('hour'), minute: number('minute'), second: number('second') })
  const milliseconds = () => Math.ceil(number('microsecond') / 1000)

  switch (value.__class__) {
    case 'datetime':
      return DateTime.fromEpochMilliseconds(DateTime.fromUTC({ ...date(), ...time() }).valueOf() + milliseconds())
    case 'date': return new DateOnly(date())
    case 'time': {
      const parts = time()
      const millisecond = milliseconds()
      if (millisecond < 1000) return new Time({ ...parts, millisecond })
      const next = new Date(Date.UTC(1970, 0, 1, parts.hour, parts.minute, parts.second) + millisecond)
      return new Time({
        hour: next.getUTCHours(), minute: next.getUTCMinutes(),
        second: next.getUTCSeconds(), millisecond: next.getUTCMilliseconds(),
      })
    }
    case 'timedelta': return new Duration({ seconds: number('seconds') })
    case 'Decimal': return new Decimal(text('decimal'))
    case 'bytes': return Uint8Array.from(atob(text('base64').replace(/\s/g, '')), byte => byte.charCodeAt(0))
    default: return value.__class__ ? value
      : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decodeValue(item)]))
  }
}

export function stringifyRpc(value: RpcValue): string {
  return JSON.stringify(encodeValue(value))
}

export function parseRpc(json: string): RpcValue {
  return decodeValue(JSON.parse(json) as JsonValue)
}
