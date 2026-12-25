import moment from 'moment'
import type { Moment } from 'moment'
import { systemClock } from './clock'
import type { Clock } from './clock'

export interface DateParts {
  year: number
  /** Zero-based, like Sao and Moment. */
  month: number
  day: number
}

export interface TimeParts {
  hour?: number
  minute?: number
  second?: number
  millisecond?: number
}

export type DateTimeParts = DateParts & TimeParts

function dateParts(value: Moment): DateParts {
  return { year: value.year(), month: value.month(), day: value.date() }
}

function timeParts(value: Moment): Required<TimeParts> {
  return {
    hour: value.hour(),
    minute: value.minute(),
    second: value.second(),
    millisecond: value.millisecond(),
  }
}

function components({
  year, month, day, hour = 0, minute = 0, second = 0, millisecond = 0,
}: DateTimeParts): number[] {
  return [year, month, day, hour, minute, second, millisecond]
}

export class DateOnly {
  readonly kind = 'date'
  readonly #value: Moment

  constructor({ year, month, day }: DateParts) {
    this.#value = moment.utc([year, month, day])
  }

  static today(clock: Clock = systemClock): DateOnly {
    return new DateOnly(dateParts(moment(clock.now())))
  }

  toParts(): DateParts {
    return dateParts(this.#value)
  }

  isValid(): boolean {
    return this.#value.isValid()
  }

  format(pattern: string, locale = 'en'): string {
    return this.#value.clone().locale(locale).format(pattern)
  }

  toString(): string {
    return this.format('YYYY-MM-DD')
  }

  valueOf(): number {
    return this.#value.valueOf()
  }
}

export class DateTime {
  readonly kind = 'datetime'
  readonly #epochMilliseconds: number

  private constructor(epochMilliseconds: number) {
    this.#epochMilliseconds = epochMilliseconds
  }

  static fromLocal(parts: DateTimeParts): DateTime {
    return DateTime.fromEpochMilliseconds(moment(components(parts)).valueOf())
  }

  static fromUTC(parts: DateTimeParts): DateTime {
    return DateTime.fromEpochMilliseconds(moment.utc(components(parts)).valueOf())
  }

  static fromEpochMilliseconds(epochMilliseconds: number): DateTime {
    return new DateTime(moment(epochMilliseconds).valueOf())
  }

  static now(clock: Clock = systemClock): DateTime {
    return DateTime.fromEpochMilliseconds(clock.now())
  }

  static combine(date: DateOnly, time: Time): DateTime {
    return DateTime.fromLocal({ ...date.toParts(), ...time.toParts() })
  }

  toLocalParts(): DateParts & Required<TimeParts> {
    const value = moment(this.#epochMilliseconds)
    return { ...dateParts(value), ...timeParts(value) }
  }

  toUTCParts(): DateParts & Required<TimeParts> {
    const value = moment.utc(this.#epochMilliseconds)
    return { ...dateParts(value), ...timeParts(value) }
  }

  toDate(): DateOnly {
    return new DateOnly(this.toLocalParts())
  }

  toTime(): Time {
    return new Time(this.toLocalParts())
  }

  isValid(): boolean {
    return !Number.isNaN(this.#epochMilliseconds)
  }

  format(pattern: string, locale = 'en'): string {
    return moment(this.#epochMilliseconds).locale(locale).format(pattern)
  }

  toString(): string {
    return this.format(this.toLocalParts().millisecond
      ? 'YYYY-MM-DD HH:mm:ss.SSSSSS'
      : 'YYYY-MM-DD HH:mm:ss')
  }

  valueOf(): number {
    return this.#epochMilliseconds
  }
}

export class Time {
  readonly kind = 'time'
  readonly #value: Moment

  constructor(parts: TimeParts = {}) {
    this.#value = moment.utc(components({ ...parts, year: 1970, month: 0, day: 1 }))
  }

  static now(clock: Clock = systemClock): Time {
    return new Time(timeParts(moment(clock.now())))
  }

  toParts(): Required<TimeParts> {
    return timeParts(this.#value)
  }

  isValid(): boolean {
    return this.#value.isValid()
  }

  format(pattern: string, locale = 'en'): string {
    return this.#value.clone().locale(locale).format(pattern)
  }

  toString(): string {
    return this.format(this.#value.millisecond() ? 'HH:mm:ss.SSSSSS' : 'HH:mm:ss')
  }

  valueOf(): number {
    return this.#value.valueOf()
  }
}
