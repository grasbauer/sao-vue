import moment from 'moment'
import { systemClock } from './clock'
import type { Clock } from './clock'
import { DateOnly, DateTime, Time } from './temporal'

const tokens = {
  '%a': 'ddd', '%A': 'dddd', '%w': 'd', '%d': 'DD', '%b': 'MMM', '%B': 'MMMM',
  '%m': 'MM', '%y': 'YY', '%Y': 'YYYY', '%H': 'HH', '%I': 'hh', '%p': 'A',
  '%M': 'mm', '%S': 'ss', '%f': 'SSS', '%z': 'ZZ', '%Z': 'zz', '%j': 'DDDD',
  '%U': 'ww', '%W': 'WW', '%c': 'llll', '%x': 'L', '%X': 'LTS', '%': '%%',
}

export function momentFormat(pattern: string): string {
  for (const [token, replacement] of Object.entries(tokens)) {
    pattern = pattern.replace(token, replacement)
  }
  return pattern
}

export function dateFormat(pattern?: string, localeDateFormat?: string): string {
  return momentFormat(pattern || localeDateFormat || '%x')
}

export function localeDateFormat(locale: unknown): string | undefined {
  if (locale === null || typeof locale !== 'object' || Array.isArray(locale)) return undefined
  const date = (locale as Record<string, unknown>).date
  return typeof date === 'string' && date ? date : undefined
}

interface TemporalParseOptions {
  clock?: Clock
  locale?: string
}

function parse(pattern: string, input: string, {
  clock = systemClock, locale = 'en',
}: TemporalParseOptions = {}): DateTime | null {
  // Moment uses its now hook for omitted date fields.
  const now = moment.now
  const epochMilliseconds = clock.now()
  moment.now = () => epochMilliseconds
  try {
    const parsed = moment(input, momentFormat(pattern), locale)
    return parsed.isValid() ? DateTime.fromEpochMilliseconds(parsed.valueOf()) : null
  } finally {
    moment.now = now
  }
}

export function parseDate(pattern: string, input: string, options?: TemporalParseOptions): DateOnly | null {
  return parse(pattern, input, options)?.toDate() ?? null
}

export function parseTime(pattern: string, input: string, options?: TemporalParseOptions): Time | null {
  return parse(pattern, input, options)?.toTime() ?? null
}

export function parseDateTime(pattern: string, input: string, options?: TemporalParseOptions): DateTime | null {
  return parse(pattern, input, options)
}

export function formatDate(pattern: string, value: DateOnly | null, locale = 'en'): string {
  return value?.format(momentFormat(pattern), locale) ?? ''
}

export function formatTime(pattern: string, value: Time | null, locale = 'en'): string {
  return value?.format(momentFormat(pattern), locale) ?? ''
}

export function formatDateTime(pattern: string, value: DateTime | null, locale = 'en'): string {
  return value?.format(momentFormat(pattern), locale) ?? ''
}
