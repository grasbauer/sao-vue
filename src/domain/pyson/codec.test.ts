import { expect, test } from 'vitest'
import { fixedClock } from '../../core/values/clock'
import { Decimal } from '../../core/values/decimal'
import { DateOnly, DateTime as DateTimeValue } from '../../core/values/temporal'
import { DateTime, Decoder, Encoder, Equal, Eval, TimeDelta } from './index'

const encoder = new Encoder()

test('no-eval round-trips nested datetime starts and timedelta microseconds', () => {
  const start = new Eval('start', new DateTime(2020, 6, 30, 23, 59, 59, 500000))
  const expressions = {
    datetime: new DateTime(null, null, null, null, null, null, null, 0, 0, 0, 0, 0, 0, 500000, start),
    delta: new TimeDelta(1, 2, 123000),
  }
  const encoded = encoder.encode(expressions)
  const result = new Decoder({}, true).decode(encoded)
  expect(result).toStrictEqual(expressions)
  expect(encoder.encode(result)).toBe(encoded)
  expect(new Decoder().decode(encoder.encode(new Equal(expressions.delta, expressions.delta)))).toBe(true)
})

test('unknown tags stay data and known children still decode', () => {
  const encoded = encoder.encode({ __class__: 'constructor', value: new Eval('number', 0) })
  expect(new Decoder({ number: 7 }).decode(encoded)).toEqual({ __class__: 'constructor', value: 7 })
  expect(new Decoder({}, true).decode(encoded)).toStrictEqual({
    __class__: 'constructor', value: new Eval('number', 0),
  })
})

test('a Decimal zero differs from a missing scalar but retains array coercion', () => {
  const decoder = new Decoder({ zero: new Decimal('0') })
  const zero = new Eval('zero', null)
  expect(decoder.decode(encoder.encode(new Equal(zero, null)))).toBe(false)
  expect(decoder.decode(encoder.encode(new Equal(null, zero)))).toBe(false)
  expect(decoder.decode(encoder.encode(new Equal([zero], [null])))).toBe(true)
})

test('datetime uses UTC clock defaults but interprets a DateOnly start as local midnight', () => {
  const previousTimezone = process.env.TZ
  process.env.TZ = 'America/New_York'
  try {
    const clock = fixedClock(Date.UTC(2020, 2, 8, 2, 45))
    const decoder = new Decoder({ start: new DateOnly({ year: 2020, month: 2, day: 8 }) }, false, clock)
    const utc = decoder.decode(encoder.encode(new DateTime(null, null, null, 1)))
    expect(utc).toBeInstanceOf(DateTimeValue)
    expect((utc as DateTimeValue).valueOf()).toBe(Date.UTC(2020, 2, 8, 1, 45))
    const start = new Eval('start')
    const local = decoder.decode(encoder.encode(
      new DateTime(null, null, null, null, null, null, null, 0, 0, 0, 3, 0, 0, 0, start),
    ))
    expect(local).toBeInstanceOf(DateTimeValue)
    expect((local as DateTimeValue).valueOf()).toBe(Date.UTC(2020, 2, 8, 8))
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ
    else process.env.TZ = previousTimezone
  }
})
