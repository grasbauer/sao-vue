import { expect, test } from 'vitest'
import { fixedClock } from './clock'
import { Decimal } from './decimal'
import { defaultDurationConverter, Duration, formatDuration, parseDuration } from './duration'
import { humanize } from './humanize'
import { DateOnly, DateTime, Time } from './temporal'
import {
  dateFormat, formatDate, formatDateTime, formatTime, parseDate, parseDateTime, parseTime,
} from './temporal-format'

function withTimezone(timezone: string, run: () => void) {
  const previous = process.env.TZ
  process.env.TZ = timezone
  try {
    run()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

test.each([
  ['UTC', '2020-09-11', '01:30:42', '2020-09-11 01:30:42'],
  ['America/New_York', '2020-09-10', '21:30:42', '2020-09-10 21:30:42'],
])('a fixed instant determines local dates and time in %s', (zone, date, time, datetime) => {
  withTimezone(zone, () => {
    const parts = { year: 2020, month: 8, day: 11, hour: 1, minute: 30, second: 42, millisecond: 0 }
    const value = DateTime.fromUTC(parts)
    const clock = fixedClock(Date.UTC(2020, 8, 11, 1, 30, 42))
    expect(DateTime.now(clock).valueOf()).toBe(value.valueOf())
    expect(value.toUTCParts()).toEqual(parts)
    expect(value.toString()).toBe(datetime)
    expect(DateOnly.today(clock).toString()).toBe(date)
    expect(Time.now(clock).toString()).toBe(time)
    expect(value.toDate().valueOf()).toBe(DateOnly.today(clock).valueOf())
    expect(DateTime.combine(value.toDate(), value.toTime()).valueOf()).toBe(value.valueOf())
    expect(new DateOnly(parts).toString()).toBe('2020-09-11')
    expect(new Time(parts).toString()).toBe('01:30:42')
  })
})

test('local datetimes follow DST gaps and overlaps in New York', () => {
  withTimezone('America/New_York', () => {
    const gap = DateTime.fromLocal({ year: 2024, month: 2, day: 10, hour: 2, minute: 30 })
    expect(gap.toString()).toBe('2024-03-10 03:30:00')
    expect(formatDateTime('%Y-%m-%d %H:%M %z', gap)).toBe('2024-03-10 03:30 -0400')
    expect(new Time({ hour: 2, minute: 30 }).toString()).toBe('02:30:00')

    const overlap = DateTime.fromLocal({ year: 2024, month: 10, day: 3, hour: 1, minute: 30 })
    const secondOccurrence = DateTime.fromUTC({ year: 2024, month: 10, day: 3, hour: 6, minute: 30 })
    expect(overlap.toString()).toBe(secondOccurrence.toString())
    expect(overlap.valueOf()).toBe(Date.UTC(2024, 10, 3, 5, 30))
    expect(secondOccurrence.valueOf() - overlap.valueOf()).toBe(3600_000)
  })
})

test('Sao format and parse helpers use the supplied clock for missing date parts', () => {
  withTimezone('America/New_York', () => {
    const clock = fixedClock(Date.UTC(2024, 2, 1, 0, 30))
    const date = parseDate('%m/%d', '02/29', { clock })
    expect(formatDate('%Y-%m-%d', date)).toBe('2024-02-29')
    expect(parseDate('%m/%d', '02/29', { clock: fixedClock(Date.UTC(2023, 2, 1)) })).toBeNull()
    expect(parseDate('%Y-%m-%d', '2024-02-30', { clock })).toBeNull()
    expect(parseDateTime('%I:%M %p', '4:05 PM', { clock })?.toString()).toBe('2024-02-29 16:05:00')
    const time = parseTime('%H:%M:%S.%f', '16:05:07.123', { clock })
    expect(formatTime('%I:%M:%S.%f %p', time)).toBe('04:05:07.123 PM')
    expect(parseTime('%H:%M', '25:00', { clock })).toBeNull()
    expect(formatDateTime('%c', null)).toBe('')
    expect(dateFormat()).toBe('L')
    expect(dateFormat(undefined, '%d/%m/%Y')).toBe('DD/MM/YYYY')
    expect(dateFormat('%Y-%m-%d', '%d/%m/%Y')).toBe('YYYY-MM-DD')
  })
})

test('duration labels and magnitude formatting can be localized independently', () => {
  const duration = new Duration({ days: 3, hours: 5, minutes: 30 })
  const labels = { d: 'j' }
  const text = formatDuration(duration, defaultDurationConverter, labels)
  expect(text).toBe('3j 05:30')
  expect(parseDuration(text, defaultDurationConverter, labels)?.asSeconds()).toBe(duration.asSeconds())
  expect(humanize(1500, 'B', 'de-DE')).toBe('1,5kB')
})

test.each(['9007199254740993.123400', '0.000000000000000001', '-0.0000', '1.2500e+30'])(
  'decimal retains exact, uncoerced text %s',
  text => expect(new Decimal(text).toString()).toBe(text),
)

test('localized decimal formatting does not round through a binary Number', () => {
  const decimal = new Decimal('9007199254740993.1234')
  const options = { minimumFractionDigits: 4, maximumFractionDigits: 4 }
  expect(decimal.format('en-US', options)).toBe('9,007,199,254,740,993.1234')
  expect(decimal.format('de-DE', options)).toBe('9.007.199.254.740.993,1234')
  expect(() => new Decimal('9,007')).toThrow(RangeError)
  expect(() => new Decimal('NaN')).toThrow(RangeError)
})
