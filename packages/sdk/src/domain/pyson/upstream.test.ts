// Assertions ported from Tryton's sao/tests/sao.js; see COPYRIGHT and LICENSE.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { fixedClock } from '../../core/values/clock'
import { Decimal } from '../../core/values/decimal'
import { Duration } from '../../core/values/duration'
import { DateOnly, DateTime as DateTimeValue, Time } from '../../core/values/temporal'
import * as PYSON from './index'

const clock = fixedClock(Date.UTC(2020, 6, 15, 8, 20, 30, 40))
const previousTimezone = process.env.TZ
beforeAll(() => { process.env.TZ = 'UTC' })

const completed: string[] = []
function port(name: string, run: () => void) {
  test(name, () => {
    run()
    completed.push(name)
  })
}

afterAll(() => {
  if (previousTimezone === undefined) delete process.env.TZ
  else process.env.TZ = previousTimezone

  const rig = new URL('../../../../../test-rig/oracle/', import.meta.url)
  const rows = (file: string) => readFileSync(new URL(file, rig), 'utf8').trim().split('\n').slice(1)
  const upstream = rows('upstream-cases.tsv').filter(row => /\tPYSON[ .]/.test(row))
  const mapping = rows('pyson-ports.tsv').map(row => row.split('\t'))
  expect(upstream).toHaveLength(27)
  expect(mapping.map(([line, name]) => `${line}\t${name}`).sort()).toEqual(upstream.sort())
  const ids = mapping.map(([, , id]) => id)
  expect(new Set(ids).size).toBe(27)
  expect(completed.sort()).toEqual(ids.sort())
})

function decoder(context?: PYSON.Context, noeval = false) {
  return new PYSON.Decoder(context, noeval, clock)
}

function dateValue(year?: number, month = 0, day = 1) {
  return year === undefined ? DateOnly.today(clock) : new DateOnly({ year, month, day })
}

function dateTimeValue(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, millisecond = 0) {
  return DateTimeValue.fromLocal({ year, month, day, hour, minute, second, millisecond })
}

function durationValue(days = 0, seconds = 0, milliseconds = 0) {
  return new Duration({ days, seconds, milliseconds })
}

function magnitude(value: unknown) {
  if (value instanceof Duration) return value.asSeconds() * 1000
  if (value instanceof DateOnly || value instanceof DateTimeValue) return value.valueOf()
  throw new TypeError('Expected a temporal value')
}

const encoder = new PYSON.Encoder()

port('PYSON Decoder', () => {
  const instance = decoder()
  expect(instance.decode('null')).toBe(null)
})

port('PYSON Encoder', () => {
  const none = undefined
  const decimal = new Decimal('1.1')
  const pysonDecimal = 1.1
  const date = dateValue(2002, 0, 1)
  const datetime = dateTimeValue(2002, 0, 1, 12, 30, 0, 0)
  const pysonDate = new PYSON.Date(2002, 1, 1).pyson()
  pysonDate.start = null
  const pysonDatetime = new PYSON.DateTime(
      2002, 1, 1, 12, 30, 0, 0).pyson()
  pysonDatetime.start = null
  const timedelta = durationValue(1, 2, 3)
  const pysonTimedelta = new PYSON.TimeDelta(1, 2, 3000).pyson()
  const array = ["create_date", '>=', date]
  const pysonArray = ["create_date", '>=', pysonDate]
  const statement = new PYSON.Equal(date, date)
  const pysonStatement = {
      '__class__': 'Equal',
      's1': pysonDate,
      's2': pysonDate,
  }
  expect(encoder.encode()).toBe('null')
  expect(encoder.encode(none)).toBe('null')
  expect(encoder.encode(null)).toBe('null')
  expect(encoder.encode(decimal)).toBe(JSON.stringify(pysonDecimal))
  expect(encoder.encode(date)).toBe(JSON.stringify(pysonDate))
  expect(encoder.encode(datetime)).toBe(JSON.stringify(pysonDatetime))
  expect(encoder.encode(timedelta)).toBe(JSON.stringify(pysonTimedelta))
  expect(encoder.encode(array)).toBe(JSON.stringify(pysonArray))
  expect(encoder.encode(statement)).toBe(JSON.stringify(pysonStatement))
})

port('PYSON.Eval', () => {
  let value
  value = new PYSON.Eval('test').pyson()
  expect(value.__class__).toBe('Eval')
  expect(value.v).toBe('test')
  expect(value.d).toBe('')
  value = new PYSON.Eval('test', 'foo').pyson()
  expect(value.__class__).toBe('Eval')
  expect(value.v).toBe('test')
  expect(value.d).toBe('foo')
  expect(new PYSON.Eval('test', 'foo').toString()).toBe("Eval(\"test\", \"foo\")")

  expect(new PYSON.Eval('test', 'foo').types()).toStrictEqual([typeof 'foo'])
  expect(new PYSON.Eval('test', 1).types()).toStrictEqual([typeof 1])

  const eval_ = encoder.encode(new PYSON.Eval('test', 0))
  expect(decoder({test: 1}).decode(eval_)).toBe(1)
  expect(decoder().decode(eval_)).toBe(0)
  expect(decoder({test: undefined}).decode(eval_)).toBe(0)
})

port('PYSON Not', () => {
  const value = new PYSON.Not(true).pyson()
  expect(value.__class__).toBe('Not')
  expect(value.v).toBe(true)

  expect(new PYSON.Not(true).types()).toStrictEqual(['boolean'])

  let eval_
  eval_ = encoder.encode(new PYSON.Not(true))
  expect(decoder().decode(eval_)).toBe(false)
  eval_ = encoder.encode(new PYSON.Not(false))
  expect(decoder().decode(eval_)).toBe(true)
  expect(new PYSON.Not(true).toString()).toBe("Not(true)")

  eval_ = encoder.encode(new PYSON.Not({}))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Not({
      'a': 1,
  }))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Not([]))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Not(['a']))
  expect(decoder().decode(eval_)).toBe(false)
})

port('PYSON Bool', () => {
  const value = new PYSON.Bool('test').pyson()
  expect(value.__class__).toBe('Bool')
  expect(value.v).toBe('test')

  expect(new PYSON.Bool('test').types()).toStrictEqual(['boolean'])

  let eval_
  eval_ = encoder.encode(new PYSON.Bool(true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Bool(false))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Bool('test'))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Bool(''))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Bool(1))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Bool(0))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Bool(['test']))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Bool([]))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.Bool({foo: 'bar'}))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Bool({}))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.Bool(new PYSON.Eval('value')))
  expect(decoder({value: new Time({ hour: 0 })})
          .decode(eval_)).toBe(false)
  expect(decoder({value: new Time({ hour: 1 })})
          .decode(eval_)).toBe(true)
  expect(decoder({value: durationValue()})
          .decode(eval_)).toBe(false)
  expect(decoder({value: durationValue(1)})
          .decode(eval_)).toBe(true)
  expect(decoder({value: new Decimal('0')})
          .decode(eval_)).toBe(false)
  expect(decoder({value: new Decimal('1')})
          .decode(eval_)).toBe(true)

  expect(new PYSON.Bool('test').toString()).toBe("Bool(\"test\")")
})

port('PYSON And', () => {
  const value = new PYSON.And(true, false).pyson()
  expect(value.__class__).toBe('And')
  expect(value.s).toStrictEqual([true, false])

  expect(() => {
      new PYSON.And(true)
  }).toThrow()
  expect(() => {
      new PYSON.And()
  }).toThrow()

  expect(new PYSON.And(true, false).types()).toStrictEqual(['boolean'])

  let eval_
  eval_ = encoder.encode(
          new PYSON.And(true, true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.And(true, true, true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.And(true, false))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.And(false, true))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.And(false, false))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.And(false, false, false))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.And(true, false, false))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.And(false, true, false))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.And(false, false, true))
  expect(decoder().decode(eval_)).toBe(false)
  expect(new PYSON.And(false, true, true).toString()).toBe("And(false, true, true)")
})

port('PYSON Or', () => {
  const value = new PYSON.Or(true, false).pyson()
  expect(value.__class__).toBe('Or')
  expect(value.s).toStrictEqual([true, false])

  expect(() => {
      new PYSON.Or(true)
  }).toThrow()
  expect(() => {
      new PYSON.Or()
  }).toThrow()

  expect(new PYSON.Or(true, false).types()).toStrictEqual(['boolean'])

  let eval_
  eval_ = encoder.encode(
          new PYSON.Or(true, true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.Or(true, true, true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.Or(true, false))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.Or(false, true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.Or(false, false))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.Or(false, false, false))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.Or(true, false, false))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.Or(false, true, false))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.Or(false, false, true))
  expect(decoder().decode(eval_)).toBe(true)
  expect(new PYSON.Or(false, true, true).toString()).toBe("Or(false, true, true)")
})

port('PYSON Equal', () => {
  const value = new PYSON.Equal('test', 'test').pyson()
  expect(value.__class__).toBe('Equal')
  expect(value.s1).toBe('test')
  expect(value.s2).toBe('test')

  expect(() => {
      new PYSON.Equal('test', true)
  }).toThrow()

  expect(new PYSON.Equal('test', 'test').types()).toStrictEqual(['boolean'])

  let eval_
  eval_ = encoder.encode(
      new PYSON.Equal('test', 'test'))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
      new PYSON.Equal('foo', 'bar'))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.Equal(['test'], ['test']))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.Equal(['foo'], ['bar']))
  expect(decoder().decode(eval_)).toBe(false)
  expect(new PYSON.Equal('foo', 'bar').toString()).toBe("Equal(\"foo\", \"bar\")")

  eval_ = encoder.encode(
      new PYSON.Equal(
          new PYSON.Date(2017, 1, 1), new PYSON.Date(2017, 1, 1)))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
      new PYSON.Equal(
          new PYSON.Date(2017, 1, 1), new PYSON.Date(2017, 1, 2)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
      new PYSON.Equal(
          new PYSON.DateTime(2017, 1, 1, 12, 0, 0, 0),
          new PYSON.DateTime(2017, 1, 1, 12, 0, 0, 0)))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
      new PYSON.Equal(
          new PYSON.DateTime(2017, 1, 1, 12, 0, 0, 0),
          new PYSON.DateTime(2017, 1, 1, 14, 0, 0, 0)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
      new PYSON.Equal(
          new PYSON.DateTime(2017, 1, 1, 0, 0, 0, 0),
          new PYSON.Date(2017, 1, 1)))
  expect(decoder().decode(eval_)).toBe(false)
})

port('PYSON Greater', () => {
  const value = new PYSON.Greater(1, 0).pyson()
  expect(value.__class__).toBe('Greater')
  expect(value.s1).toBe(1)
  expect(value.s2).toBe(0)
  expect(value.e).toBe(false)

  expect(() => {
      new PYSON.Greater('test', 0)
  }).toThrow()
  expect(() => {
      new PYSON.Greater(1, 'test')
  }).toThrow()
  expect(() => {
      new PYSON.Greater(new PYSON.Eval('foo'), 0)
  }).toThrow()
  expect(() => {
      new PYSON.Greater(PYSON.expressions.DateTime(), 'test')
  }).toThrow()
  expect(() => {
      new PYSON.Greater('test', Date())
  }).toThrow()

  expect(new PYSON.Greater(1, 0).types()).toStrictEqual(['boolean'])

  let eval_
  eval_ = encoder.encode(new PYSON.Greater(1, 0))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Greater(0, 1))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.Greater(1, 0, true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.Greater(0, 1, true))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Greater(1, 1))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.Greater(1, 1, true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Greater(null, 1))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Greater(1, null))
  expect(decoder().decode(eval_)).toBe(false)
  expect(new PYSON.Greater(1, 0).toString()).toBe("Greater(1, 0, false)")

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0),
      dateValue(2020, 0, 2)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 1000),
      dateValue(2020, 0, 1)))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0),
      dateValue(2020, 0, 1), true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0),
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.Date(2020, 1, 1),
      dateValue(2020, 0, 1)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.Eval('foo', dateValue(2020, 0, 1)),
      dateValue(2020, 0, 1)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.Eval('foo', new PYSON.Date(2020, 1, 1)),
      new PYSON.Date(2020, 1, 1)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.Date(2020, 1, 1),
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 1)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 1),
      new PYSON.Date(2020, 1, 1), true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0), 90000))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.TimeDelta(5, 2),
      new PYSON.TimeDelta(4, 2)))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.TimeDelta(4, 2),
      new PYSON.TimeDelta(5, 2)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Greater(
      new PYSON.TimeDelta(5, 2),
      durationValue(4, 2)))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
      new PYSON.Greater(new PYSON.Eval('i', 0), 0))
  expect(decoder({i: 1}).decode(eval_)).toBe(true)
})

port('PYSON Less', () => {
  const value = new PYSON.Less(1, 0).pyson()
  expect(value.__class__).toBe('Less')
  expect(value.s1).toBe(1)
  expect(value.s2).toBe(0)
  expect(value.e).toBe(false)

  expect(() => {
      new PYSON.Less('test', 0)
  }).toThrow()
  expect(() => {
      new PYSON.Less(1, 'test')
  }).toThrow()
  expect(() => {
      new PYSON.Less(1, 'test')
  }).toThrow()
  expect(() => {
      new PYSON.Less(new PYSON.Eval('foo'), 0)
  }).toThrow()
  expect(() => {
      new PYSON.Less(PYSON.expressions.DateTime(), 'test')
  }).toThrow()
  expect(() => {
      new PYSON.Less('test', Date())
  }).toThrow()

  expect(new PYSON.Less(1, 0).types()).toStrictEqual(['boolean'])

  let eval_
  eval_ = encoder.encode(new PYSON.Less(1, 0))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Less(0, 1))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
          new PYSON.Less(1, 0, true))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.Less(0, 1, true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Less(1, 1))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
          new PYSON.Less(1, 1, true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Less(null, 1))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Less(1, null))
  expect(decoder().decode(eval_)).toBe(false)
  expect(new PYSON.Less(0, 1).toString()).toBe("Less(0, 1, false)")

  eval_ = encoder.encode(new PYSON.Less(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 1000),
      dateValue(2020, 0, 1)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Less(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0),
      dateValue(2020, 0, 2), true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Less(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0),
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0)))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(new PYSON.Less(
      new PYSON.Date(2020, 1, 1),
      dateValue(2020, 0, 2)))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Less(
      new PYSON.Date(2020, 1, 1),
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 1000)))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Less(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0),
      new PYSON.Date(2020, 0, 1), true))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(new PYSON.Less(
      new PYSON.DateTime(2020, 1, 1, 0, 0, 0, 0), 90000))
  expect(decoder().decode(eval_)).toBe(false)

})

port('PYSON If', () => {
  const value = new PYSON.If(true, 'foo', 'bar').pyson()
  expect(value.__class__).toBe('If')
  expect(value.c).toBe(true)
  expect(value.t).toBe('foo')
  expect(value.e).toBe('bar')

  expect(new PYSON.If(true, 'foo', 'bar').types()).toStrictEqual([typeof 'foo'])
  expect(new PYSON.If(true, false, true).types()).toStrictEqual([typeof true])
  expect(new PYSON.If(true, 'foo', false).types()).toStrictEqual([typeof 'foo', typeof true])

  let eval_
  eval_ = encoder.encode(
      new PYSON.If(true, 'foo', 'bar'))
  expect(decoder().decode(eval_)).toBe('foo')

  eval_ = encoder.encode(
      new PYSON.If(false, 'foo', 'bar'))
  expect(decoder().decode(eval_)).toBe('bar')
  expect(new PYSON.If(true, 'foo', 'bar').toString()).toBe("If(true, \"foo\", \"bar\")")
})

port('PYSON Get', () => {
  const value = new PYSON.Get({foo: 'bar'}, 'foo', 'default').pyson()
  expect(value.__class__).toBe('Get')
  expect(value.v).toHaveProperty('foo', 'bar')
  expect(value.k).toBe('foo')
  expect(value.d).toBe('default')

  expect(() => {
      new PYSON.Get('test', 'foo', 'default')
  }).toThrow()
  expect(() => {
      new PYSON.Get({}, 1, 'default')
  }).toThrow()

  expect(new PYSON.Get({}, 'foo', 'default').types()).toStrictEqual([typeof ''])
  expect(new PYSON.Get({}, 'foo', true).types()).toStrictEqual([typeof true])

  let eval_
  eval_ = encoder.encode(
          new PYSON.Get({foo: 'bar'}, 'foo', 'default'))
  expect(decoder().decode(eval_)).toBe('bar')

  eval_ = encoder.encode(
          new PYSON.Get({foo: 'bar'}, 'test', 'default'))
  expect(decoder().decode(eval_)).toBe('default')

  eval_ = encoder.encode(
          new PYSON.Get({}, 'foo', 'default'))
  expect(decoder().decode(eval_)).toBe('default')
  expect(new PYSON.Get(
          {'foo': 'bar'}, 'foo', 'default').toString()).toBe('Get({"foo": "bar"}, "foo", "default")')

  expect(new PYSON.Eval('foo', {}).get('bar').toString()).toBe('Eval("foo", {}).get("bar")')
})

port('PYSON In', () => {
  const value = new PYSON.In('foo', {foo: 'bar'}).pyson()
  expect(value.__class__).toBe('In')
  expect(value.k).toBe('foo')
  expect(value.v).toHaveProperty('foo', 'bar')

  expect(() => {
      new PYSON.In({}, {})
  }).toThrow()
  expect(() => {
      new PYSON.In('test', 'foo')
  }).toThrow()

  expect(new PYSON.In('foo', {}).types()).toStrictEqual(['boolean'])

  let eval_
  eval_ = encoder.encode(
      new PYSON.In('foo', {foo: 'bar'}))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
      new PYSON.In(new PYSON.Eval('test', 'foo'), {foo: 'bar'}))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
      new PYSON.In('1', {1: 'bar'}))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
      new PYSON.In('test', {foo: 'bar'}))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
      new PYSON.In(new PYSON.Eval('foo', 'test'), {foo: 'bar'}))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
      new PYSON.In('foo', ['foo']))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
      new PYSON.In(1, [1]))
  expect(decoder().decode(eval_)).toBe(true)

  eval_ = encoder.encode(
      new PYSON.In('test', ['foo']))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
      new PYSON.In(1, [2]))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
      new PYSON.In('test', []))
  expect(decoder().decode(eval_)).toBe(false)

  eval_ = encoder.encode(
      new PYSON.In('test', new PYSON.Eval('foo', [])))
  expect(decoder({'foo': null}).decode(eval_)).toBe(false)

  expect(new PYSON.In('foo', ['foo', 'bar']).toString()).toBe('In("foo", ["foo", "bar"])')

  expect(new PYSON.Eval('foo').in_(['foo', 'bar']).toString()).toBe('Eval("foo").in_(["foo", "bar"])')
})

port('PYSON Date', () => {
  const value = new PYSON.Date(2010, 1, 12, -1, 12, -7).pyson()
  expect(value.__class__).toBe('Date')
  expect(value.y).toBe(2010)
  expect(value.M).toBe(1)
  expect(value.d).toBe(12)
  expect(value.dy).toBe(-1)
  expect(value.dM).toBe(12)
  expect(value.dd).toBe(-7)

  expect(() => {
      new PYSON.Date('test', 1, 12, -1, 12, -7)
  }).toThrow()
  expect(() => {
      new PYSON.Date(2010, 'test', 12, -1, 12, -7)
  }).toThrow()
  expect(() => {
      new PYSON.Date(2010, 1, 'test', -1, 12, -7)
  }).toThrow()
  expect(() => {
      new PYSON.Date(2010, 1, 12, 'test', 12, -7)
  }).toThrow()
  expect(() => {
      new PYSON.Date(2010, 1, 12, -1, 'test', -7)
  }).toThrow()
  expect(() => {
      new PYSON.Date(2010, 1, 12, -1, 12, 'test')
  }).toThrow()

  expect(new PYSON.Date(2010, 1, 12, -1, 12, -7).types()).toStrictEqual(['object'])

  let eval_
  eval_ = encoder.encode(
          new PYSON.Date(2010, 1, 12))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(2010, 0, 12).valueOf())

  eval_ = encoder.encode(
          new PYSON.Date(2010, 1, 12, -1))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(2009, 0, 12).valueOf())

  eval_ = encoder.encode(
          new PYSON.Date(2010, 1, 12, 0, 12))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(2011, 0, 12).valueOf())

  eval_ = encoder.encode(
          new PYSON.Date(2010, 1, 12, 0, 0, -7))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(2010, 0, 5).valueOf())

  eval_ = encoder.encode(
          new PYSON.Date(2010, 2, 22))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(2010, 1, 22).valueOf())

  expect(new PYSON.Date(2010, 1, 12, -1, 12, -7).toString()).toBe('Date(2010, 1, 12, -1, 12, -7, null)')
})

port('PYSON Date start', () => {
  let eval_

  eval_ = encoder.encode(
      new PYSON.Date(
          undefined, undefined, undefined,
          undefined, undefined, undefined,
          new PYSON.Eval('date')))
  const date = dateValue(2000, 1, 1)

  expect(magnitude(decoder(
      {'date': date}).decode(eval_))).toBe(date.valueOf())

  eval_ = encoder.encode(
      new PYSON.Date(
          undefined, undefined, undefined,
          undefined, undefined, undefined,
          new PYSON.Eval('datetime')))
  const datetime = dateTimeValue(2000, 1, 1, 12, 0)

  expect(magnitude(decoder(
      {'datetime': datetime}).decode(eval_))).toBe(dateValue(2000, 1, 1).valueOf())

  eval_ = encoder.encode(
      new PYSON.Date(
          undefined, undefined, undefined,
          undefined, undefined, undefined,
          new PYSON.Eval('foo')))

  expect(magnitude(decoder(
      {'foo': 'bar'}).decode(eval_))).toBe(dateValue().valueOf())
})

port('PYSON DateTime', () => {
  const value = new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
      -1, 12, -7, 2, 15, 30, 1).pyson()
  expect(value.__class__).toBe('DateTime')
  expect(value.y).toBe(2010)
  expect(value.M).toBe(1)
  expect(value.d).toBe(12)
  expect(value.h).toBe(10)
  expect(value.m).toBe(30)
  expect(value.s).toBe(20)
  expect(value.ms).toBe(0)
  expect(value.dy).toBe(-1)
  expect(value.dM).toBe(12)
  expect(value.dd).toBe(-7)
  expect(value.dh).toBe(2)
  expect(value.dm).toBe(15)
  expect(value.ds).toBe(30)
  expect(value.dms).toBe(1)

  expect(() => {
      new PYSON.DateTime('test', 1, 12, 10, 30, 20, 0,
          -1, 12, -7, 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 'test', 12, 10, 30, 20, 0,
          -1, 12, -7, 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 'test', 10, 30, 20, 0,
          -1, 12, -7, 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 'test', 30, 20, 0,
          -1, 12, -7, 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 'test', 20, 0,
          -1, 12, -7, 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 30, 'test', 0,
          -1, 12, -7, 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 'test',
          -1, 12, -7, 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
          'test', 12, -7, 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
          -1, 'test', -7, 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
          -1, 12, 'test', 2, 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
          -1, 12, -7, 'test', 15, 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
          -1, 12, -7, 2, 'test', 30, 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
          -1, 12, -7, 2, 15, 'test', 1)
  }).toThrow()
  expect(() => {
      new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
          -1, 12, -7, 2, 15, 30, 'test')
  }).toThrow()

  expect(new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
                  -1, 12, -7, 2, 15, 30, 1).types()).toStrictEqual(['object'])

  let eval_
  eval_ = encoder.encode(
          new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(Date.UTC(2010, 0, 12, 10, 30, 20, 0)).valueOf())

  eval_ = encoder.encode(
          new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0, -1))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(Date.UTC(2009, 0, 12, 10, 30, 20, 0)).valueOf())

  eval_ = encoder.encode(
          new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0, 0, 12))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(Date.UTC(2011, 0, 12, 10, 30, 20, 0)).valueOf())

  eval_ = encoder.encode(
          new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0, 0, 0, -7))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(Date.UTC(2010, 0, 5, 10, 30, 20, 0)).valueOf())

  eval_ = encoder.encode(
          new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
              0, 0, 0, 12))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(Date.UTC(2010, 0, 12, 22, 30, 20, 0)).valueOf())

  eval_ = encoder.encode(
          new PYSON.DateTime(2010, 1, 12, 10, 30, 20,
              0, 0, 0, 0, 0, -30))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(Date.UTC(2010, 0, 12, 10, 0, 20, 0)).valueOf())

  eval_ = encoder.encode(
          new PYSON.DateTime(2010, 1, 12, 10, 30, 20,
              0, 0, 0, 0, 0, 0, 30))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(Date.UTC(2010, 0, 12, 10, 30, 50, 0)).valueOf())

  eval_ = encoder.encode(
          new PYSON.DateTime(2010, 1, 12, 10, 30, 20,
              0, 0, 0, 0, 0, 0, 0, 2000))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(Date.UTC(2010, 0, 12, 10, 30, 20, 2)).valueOf())

  eval_ = encoder.encode(
          new PYSON.DateTime(2010, 2, 22, 10, 30, 20, 2000))
  expect(magnitude(decoder().decode(eval_))).toBe(new Date(Date.UTC(2010, 1, 22, 10, 30, 20, 2)).valueOf())

  expect(new PYSON.DateTime(2010, 1, 12, 10, 30, 20, 0,
          -1, 12, -7, 2, 15, 30, 1).toString()).toBe('DateTime(2010, 1, 12, 10, 30, 20, 0, -1, 12, -7, 2, 15, 30, 1, null)')
})

port('PYSON DateTime start', () => {
  let eval_

  eval_ = encoder.encode(
      new PYSON.DateTime(
          undefined, undefined, undefined,
          undefined, undefined, undefined, undefined,
          undefined, undefined, undefined,
          undefined, undefined, undefined, undefined,
          new PYSON.Eval('datetime')))
  const datetime = dateTimeValue(2000, 1, 1, 12, 0)

  expect(magnitude(decoder(
      {'datetime': datetime}).decode(eval_))).toBe(datetime.valueOf())

  eval_ = encoder.encode(
      new PYSON.DateTime(
          undefined, undefined, undefined,
          undefined, undefined, undefined, undefined,
          undefined, undefined, undefined,
          undefined, undefined, undefined, undefined,
          new PYSON.Eval('date')))
  const date = dateTimeValue(2000, 1, 1)

  expect(magnitude(decoder(
      {'date': date}).decode(eval_))).toBe(dateTimeValue(2000, 1, 1, 0, 0).valueOf())

  eval_ = encoder.encode(
      new PYSON.DateTime(
          undefined, undefined, undefined,
          undefined, undefined, undefined, undefined,
          undefined, undefined, undefined,
          undefined, undefined, undefined, undefined,
          new PYSON.Eval('foo')))

  expect(decoder({'foo': 'bar'}).decode(eval_)).toBeInstanceOf(DateTimeValue)
})

port('PYSON TimeDelta', () => {
  const value = new PYSON.TimeDelta(1, 2, 3).pyson()
  expect(value.__class__).toBe('TimeDelta')
  expect(value.d).toBe(1)
  expect(value.s).toBe(2)
  expect(value.m).toBe(3)

  expect(() => {
      new PYSON.TimeDelta('test')
  }).toThrow()

  expect(new PYSON.TimeDelta(1, 2, 3).types()).toStrictEqual(['object'])

  const eval_ = encoder.encode(
      new PYSON.TimeDelta(1, 2, 3))
  expect(magnitude(decoder().decode(eval_))).toBe(magnitude(durationValue(1, 2, 3 / 1000)))

  expect(new PYSON.TimeDelta(1, 2, 3).toString()).toBe('TimeDelta(1, 2, 3)')
})

port('PYSON Len', () => {
  const value = new PYSON.Len([1, 2, 3]).pyson()
  expect(value.__class__).toBe('Len')
  expect(value.v).toStrictEqual([1, 2, 3])

  expect(() => {
      new PYSON.Len(1)
  }).toThrow()

  expect(new PYSON.Len([1, 2, 3]).types()).toStrictEqual(['integer'])

  let eval_
  eval_ = encoder.encode(new PYSON.Len([1, 2, 3]))
  expect(decoder().decode(eval_)).toBe(3)

  eval_ = encoder.encode(new PYSON.Len({1: 2, 3: 4}))
  expect(decoder().decode(eval_)).toBe(2)

  eval_ = encoder.encode(new PYSON.Len('foo bar'))
  expect(decoder().decode(eval_)).toBe(7)
  expect(new PYSON.Len([1, 2, 3]).toString()).toBe('Len([1, 2, 3])')
})
port('PYSON Composite', () => {
  const expr = new PYSON.If(new PYSON.Not(
      new PYSON.In('company',
          new PYSON.Eval('context', {}))), '=', '!=')
  const eval_ = encoder.encode(
      ['id', expr, new PYSON.Get(
              new PYSON.Eval('context', {}), 'company', -1)])
  expect(decoder({'context': {'company': 1}}).decode(eval_)).toStrictEqual(['id', '!=', 1])
  expect(decoder({'context': {}}).decode(eval_)).toStrictEqual(['id', '=', -1])

  expect(expr.toString()).toBe('If(Not(Eval("context", {}).includes("company")), "=", "!=")')
})
port('PYSON noeval', () => {
  const noeval = decoder({}, true)
  const noevalTests = [
      new PYSON.Eval('test', 0),
      new PYSON.Not(true),
      new PYSON.Bool('test'),
      new PYSON.Not(true),
      new PYSON.Bool('test'),
      new PYSON.And(true, false, true),
      new PYSON.Or(false, true, true),
      new PYSON.Equal('foo', 'bar'),
      new PYSON.Greater(1, 0),
      new PYSON.Less(0, 1),
      new PYSON.If(true, 'foo', 'bar'),
      new PYSON.Get({'foo': 'bar'}, 'foo', 'default'),
      new PYSON.In('foo', ['foo', 'bar']),
      new PYSON.Date(),
      new PYSON.DateTime(),
      new PYSON.Len([1, 2, 3]),
  ]
  noevalTests.forEach((instance) => {
      expect(noeval.decode(encoder.encode(instance))).toStrictEqual(instance)
  })
})

port('PYSON toString', () => {
  const value = {
      'test': ['foo', 'bar'],
      'pyson': new PYSON.Eval('test'),
  }
  expect(PYSON.stringify(value)).toBe('{"test": ["foo", "bar"], "pyson": Eval("test")}')
})

port('PYSON.Eval dot notation', () => {
  const encoded = encoder.encode(new PYSON.Eval('foo.bar', 0))
  const cases = [
    [{foo: {bar: 1}}, 1],
    [{foo: {foo: 1}}, 0],
    [{bar: {bar: 1}}, 0],
  ] as const
  for (const [context, result] of cases) {
    expect(decoder(context).decode(encoded)).toBe(result)
  }
})

port('PYSON.Eval dot notation nested', () => {
  const encoded = encoder.encode(new PYSON.Eval('foo.bar.test', 0))
  const cases = [
    [{foo: {bar: {test: 1}}}, 1],
    [{foo: {foo: 1}}, 0],
    [{bar: {bar: 1}}, 0],
  ] as const
  for (const [context, result] of cases) {
    expect(decoder(context).decode(encoded)).toBe(result)
  }
})

port('PYSON.EVal dot notation in context', () => {
  const eval_ = encoder.encode(
      new PYSON.Eval('foo.bar', 0))
  const ctx = {
      'foo.bar': 1,
      'foo': {
          'bar': 0,
      },
  }
  expect(decoder(ctx).decode(eval_)).toBe(1)
})

port('PYSON eval', () => {
  expect(PYSON.expressions.True).toBe(true)
  expect(PYSON.expressions.False).toBe(false)
  expect(PYSON.expressions.And(PYSON.expressions.True, PYSON.expressions.True).toString()).toBe("And(true, true)")
  expect(PYSON.expressions.Or(PYSON.expressions.True, PYSON.expressions.False).toString()).toBe("Or(true, false)")
  expect(PYSON.expressions.Eval('foo', {}).get('bar').toString()).toBe('Eval("foo", {}).get("bar")')
})

port('PYSON eval default', () => {
  expect(new PYSON.Eval('date', new PYSON.Date()).types()).toStrictEqual(['object'])

  const expr = new PYSON.Equal(
      new PYSON.Eval('foo', new PYSON.Eval('bar', 1)),
      1)
  const encoded = encoder.encode(expr)

  expect((decoder()).decode(encoded)).toBeTruthy()
  expect(!(decoder({
      'foo': 2,
  })).decode(encoded)).toBeTruthy()
  expect(!(decoder({
      'bar': 2,
  })).decode(encoded)).toBeTruthy()
  expect(decoder({
      'foo': 1,
      'bar': 2,
  }).decode(encoded)).toBeTruthy()
  expect(expr.toString()).toBe('Equal(Eval("foo", Eval("bar", 1)), 1)')
})
