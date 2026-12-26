import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { defaultDurationConverter, Duration, formatDuration, parseDuration } from './duration'
import { humanize } from './humanize'
import { DateOnly, DateTime, Time } from './temporal'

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
  const manifest = (file: string) => readFileSync(new URL(file, rig), 'utf8').trim().split('\n').slice(1)
  const upstream = new Set(manifest('upstream-cases.tsv'))
  const mapping = manifest('core-value-ports.tsv').map(row => row.split('\t'))
  expect(mapping).toHaveLength(8)
  for (const [line, name] of mapping) {
    expect(upstream.has(`${line}\t${name}`), name).toBe(true)
  }
  expect(completed.sort()).toEqual(mapping.map(([, , id]) => id).sort())
})

port('humanize', () => {
  const cases: [number, string][] = [
    [0, '0'],
    [1, '1'],
    [5, '5'],
    [10, '10'],
    [50, '50'],
    [100, '100'],
    [1000, '1,000'],
    [1001, '1k'],
    [1500, '1.5k'],
    [1000000, '1,000k'],
    [1000001, '1M'],
    [1010000, '1.01M'],
    [10 ** 33, '1,000Q'],
    [0.1, '0.1'],
    [0.5, '0.5'],
    [0.01, '0.01'],
    [0.05, '0.05'],
    [0.001, '1m'],
    [0.0001, '0.1m'],
    [0.000001, '1µ'],
    [0.0000015, '1.5µ'],
    [0.00000105, '1.05µ'],
    [0.000001001, '1µ'],
    [10 ** -33, '0.001q'],
  ]
  for (const [value, text] of cases) {
    expect(humanize(value)).toBe(text)
    if (value) expect(humanize(-value)).toBe('-' + text)
  }
})

const durationCases: [Duration | null, string][] = [
  [null, ''],
  [new Duration({ days: 3, minutes: 30, hours: 5 }), '3d 05:30'],
  [new Duration({ weeks: 48 }), '11M 6d'],
  [new Duration({ weeks: 50 }), '11M 2w 6d'],
  [new Duration({ weeks: 52 }), '12M 4d'],
  [new Duration({ days: 360 }), '12M'],
  [new Duration({ days: 364 }), '12M 4d'],
  [new Duration({ days: 365 }), '1Y'],
  [new Duration({ days: 366 }), '1Y 1d'],
  [new Duration({ seconds: 10, minutes: 5, hours: 2 }), '02:05:10'],
  [new Duration({ milliseconds: 42, minutes: 15 }), '00:15:00.042000'],
  [new Duration({ days: 1, milliseconds: 42 }), '1d .042000'],
  [new Duration({ seconds: -1 }), '-00:00:01'],
  [new Duration({ days: -1, minutes: -30, hours: -5 }), '-1d 05:30'],
]

const timeOnlyCases: [Duration | null, string][] = [
  [null, ''],
  [new Duration({ days: 5, minutes: 30, hours: 5 }), '125:30'],
  [new Duration({ seconds: 10, minutes: 5, hours: 2 }), '02:05:10'],
  [new Duration({ milliseconds: 42, minutes: 15 }), '00:15:00.042000'],
  [new Duration({ days: 1, milliseconds: 42 }), '24:00:00.042000'],
  [new Duration({ seconds: -1 }), '-00:00:01'],
  [new Duration({ days: -1, minutes: -30, hours: -5 }), '-29:30'],
]

const { s, m, h } = defaultDurationConverter
const timeOnlyConverter = { s, m, h, d: 0 }

const parseCases: [Duration, string][] = [
  [new Duration(), '  '],
  [new Duration(), 'foo'],
  [new Duration({ days: 1.5 }), '1.5d'],
  [new Duration({ days: -2 }), '1d -1d'],
  [new Duration({ seconds: 10, minutes: 5, hours: 1 }), '1:5:10:42'],
  [new Duration({ hours: 2 }), '1: 1:'],
  [new Duration({ hours: 0.25 }), ':15'],
  [new Duration({ hours: 1 }), '1h'],
  [new Duration({ hours: 0.25 }), '.25h'],
]

port('timedelta.format', () => {
  for (const [value, text] of durationCases) expect(formatDuration(value)).toBe(text)
})

port('timedelta.format time only converter', () => {
  for (const [value, text] of timeOnlyCases) {
    expect(formatDuration(value, timeOnlyConverter)).toBe(text)
  }
})

port('timedelta.parse', () => {
  for (const [value, text] of durationCases.concat(parseCases)) {
    expect(parseDuration(text)?.asSeconds() ?? null).toBe(value?.asSeconds() ?? null)
  }
})

port('timedelta.parse time only converter', () => {
  for (const [value, text] of timeOnlyCases) {
    expect(parseDuration(text)?.asSeconds() ?? null).toBe(value?.asSeconds() ?? null)
  }
})

const date = { year: 2020, month: 8, day: 11 }
const time = { hour: 10, minute: 30, second: 42 }

port('Date.toString', () => {
  expect(new DateOnly(date).toString()).toBe('2020-09-11')
})

port('DateTime.toString', () => {
  expect(DateTime.fromLocal({ ...date, ...time }).toString()).toBe('2020-09-11 10:30:42')
  expect(DateTime.fromLocal({ ...date, ...time, millisecond: 123 }).toString()).toBe('2020-09-11 10:30:42.123000')
})

port('Time.toString', () => {
  expect(new Time(time).toString()).toBe('10:30:42')
  expect(new Time({ ...time, millisecond: 123 }).toString()).toBe('10:30:42.123000')
})
