import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { Decimal } from '../core/values/decimal'
import { Duration } from '../core/values/duration'
import { DateOnly, DateTime, Time } from '../core/values/temporal'
import { encodeValue, parseRpc, stringifyRpc } from './codec'
import type { RpcValue } from './codec'

const previousTimezone = process.env.TZ
const completed: string[] = []

beforeAll(() => { process.env.TZ = 'UTC' })

afterAll(() => {
  if (previousTimezone === undefined) delete process.env.TZ
  else process.env.TZ = previousTimezone

  const rig = new URL('../../../../test-rig/oracle/', import.meta.url)
  const manifest = (file: string) => readFileSync(new URL(file, rig), 'utf8').trim().split('\n').slice(1)
  const upstream = new Set(manifest('upstream-cases.tsv'))
  const mapping = manifest('rpc-ports.tsv').map(row => row.split('\t'))
  expect(mapping).toHaveLength(1)
  for (const [line, name] of mapping) {
    expect(upstream.has(`${line}\t${name}`), name).toBe(true)
  }
  expect(completed).toEqual(mapping.map(([, , id]) => id))
})

test('JSON', () => {
  const values: Record<string, RpcValue> = {
    array: [1, 2, 3],
    object: { foo: true, bar: false },
    datetime: DateTime.fromLocal({ year: 2012, month: 11, day: 29, hour: 19, minute: 59, second: 10 }),
    date: new DateOnly({ year: 2012, month: 11, day: 29 }),
    decimal: new Decimal('1.1'),
    'null': null,
  }
  for (const [name, value] of Object.entries(values)) {
    const decoded = parseRpc(stringifyRpc(value))
    if (value === null) expect(decoded, `JSON ${name}`).toBe(null)
    else expect(decoded?.toString(), `JSON ${name}`).toBe(value.toString())
  }
  completed.push('JSON')
})

test('encodes and decodes nested Tryton tags without mutating inputs', () => {
  const date = new DateOnly({ year: 2024, month: 1, day: 29 })
  const datetime = DateTime.fromEpochMilliseconds(Date.parse('2024-03-01T01:02:03.456+02:00'))
  const time = new Time({ hour: 9, minute: 8, second: 7, millisecond: 6 })
  const duration = new Duration({ days: -1, milliseconds: -250 })
  const decimal = new Decimal('9007199254740993.250')
  const bytes = Uint8Array.of(0, 127, 128, 255)
  const value = { entries: [date, datetime, { time, duration, decimal, bytes }], empty: null }
  const wire = {
    entries: [
      { __class__: 'date', year: 2024, month: 2, day: 29 },
      { __class__: 'datetime', year: 2024, month: 2, day: 29, hour: 23, minute: 2, second: 3, microsecond: 456000 },
      {
        time: { __class__: 'time', hour: 9, minute: 8, second: 7, microsecond: 6000 },
        duration: { __class__: 'timedelta', seconds: -86400.25 },
        decimal: { __class__: 'Decimal', decimal: '9007199254740993.250' },
        bytes: { __class__: 'bytes', base64: 'AH+A/w==' },
      },
    ],
    empty: null,
  }
  expect(encodeValue(value)).toEqual(wire)
  expect(value.entries[0]).toBe(date)
  const decoded = parseRpc(JSON.stringify(wire))
  expect(encodeValue(decoded)).toEqual(wire)
  expect(decoded).toMatchObject({ entries: [
    expect.any(DateOnly), expect.any(DateTime),
    { time: expect.any(Time), duration: expect.any(Duration), decimal: expect.any(Decimal), bytes },
  ] })
})

test('rounds incoming microseconds up and preserves unknown tags', () => {
  const time = JSON.stringify({ __class__: 'time', hour: 9, minute: 8, second: 7, microsecond: 6001 })
  expect(parseRpc(time)).toMatchObject({ kind: 'time' })
  expect(stringifyRpc(parseRpc(time))).toBe(time.replace('6001', '7000'))
  expect(encodeValue(parseRpc('{"__class__":"time","hour":23,"minute":59,"second":59,"microsecond":999999}')))
    .toEqual({ __class__: 'time', hour: 0, minute: 0, second: 0, microsecond: 0 })
  expect(encodeValue(parseRpc('{"__class__":"datetime","year":2024,"month":2,"day":29,"hour":23,"minute":59,"second":59,"microsecond":999999}')))
    .toEqual({ __class__: 'datetime', year: 2024, month: 3, day: 1, hour: 0, minute: 0, second: 0, microsecond: 0 })
  expect(parseRpc('{"__class__":"bytes","base64":"AH+A/w==\\n"}')).toEqual(Uint8Array.of(0, 127, 128, 255))
  const unknown = `{"__class__":"custom","value":${time}}`
  expect(parseRpc(unknown)).toEqual(JSON.parse(unknown))
})
