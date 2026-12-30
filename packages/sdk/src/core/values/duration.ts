import moment from 'moment'

interface DurationParts {
  days?: number
  seconds?: number
  milliseconds?: number
  minutes?: number
  hours?: number
  weeks?: number
}

export class Duration {
  readonly kind = 'timedelta'
  readonly #seconds: number

  constructor(parts: DurationParts = {}) {
    this.#seconds = moment.duration(parts).asSeconds()
  }

  asSeconds(): number {
    return this.#seconds
  }
}

const units = ['Y', 'M', 'w', 'd', 'h', 'm', 's'] as const
type Unit = (typeof units)[number]

export type DurationConverter = Readonly<Partial<Record<Unit, number>>>
export type DurationLabels = Readonly<Partial<Record<Unit, string>>>

const second = 1
const minute = second * 60
const hour = minute * 60
const day = hour * 24

export const defaultDurationConverter: DurationConverter = Object.freeze({
  s: second, m: minute, h: hour, d: day, w: 7 * day, M: 30 * day, Y: 365 * day,
})

export function formatDuration(
  value: Duration | null,
  converter: DurationConverter = defaultDurationConverter,
  labels: DurationLabels = {},
): string {
  if (!value) return ''
  const seconds = value.asSeconds()
  let remaining = Math.abs(seconds)
  const parts = units.map(unit => {
    const size = converter[unit]
    if (!size) return 0
    const count = Math.floor(remaining / size)
    remaining -= count * size
    return count
  })
  const text = units.slice(0, -3).flatMap((unit, i) =>
    parts[i] ? [parts[i] + (labels[unit] ?? unit)] : [])
  const time = parts.slice(-3)
  const hasTime = time.some(Boolean)
  if (hasTime || !text.length) {
    if (!time[2] && !remaining) time.pop()
    text.push(time.map(part => String(part).padStart(2, '0')).join(':'))
  }
  let result = (seconds < 0 ? '-' : '') + text.join(' ')
  if (remaining) {
    result += (hasTime ? '' : ' ') + remaining.toFixed(6).slice(1)
  }
  return result
}

export function parseDuration(
  input: string,
  converter: DurationConverter = defaultDurationConverter,
  labels: DurationLabels = {},
): Duration | null {
  if (!input) return null
  const separators = units.map(unit => [unit, labels[unit] ?? unit] as const)
  let text = input
  for (const [, label] of separators) {
    text = text.replace(label, label + ' ')
  }
  let seconds = 0
  function add(part: string, size: number | undefined) {
    const value = Math.abs(parseFloat(part)) * (size ?? NaN)
    if (!Number.isNaN(value)) seconds += value
  }
  const timeSizes = [converter.h, converter.m, converter.s]
  for (const part of text.split(' ')) {
    if (part.includes(':')) {
      part.split(':', 3).forEach((item, i) => add(item, timeSizes[i]))
    } else {
      const separator = separators.find(([, label]) => part.endsWith(label))
      if (separator) {
        const [unit, label] = separator
        add(part.slice(0, -label.length), converter[unit])
      } else {
        add(part, 1)
      }
    }
  }
  return new Duration({ seconds: text.includes('-') ? -seconds : seconds })
}
