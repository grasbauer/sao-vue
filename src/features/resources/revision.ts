/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Revision selection and application rules ported from Tryton's sao/src/tab.js.
import { formatDateTime } from '../../core/values/temporal-format'
import { DateTime } from '../../core/values/temporal'
import type { RpcObject, RpcValue } from '../../protocol/codec'

export interface RevisionEntry {
  readonly at: DateTime
  readonly name: string
  readonly raw: readonly unknown[]
}

export function normalizeDateTime(value: unknown): DateTime | null {
  if (value instanceof DateTime) return value
  if (typeof value === 'number' && Number.isFinite(value)) return DateTime.fromEpochMilliseconds(value)
  if (value !== null && typeof value === 'object') {
    const parts = value as Record<string, unknown>
    if (['year', 'month', 'day', 'hour', 'minute', 'second'].every(key => typeof parts[key] === 'number')) {
      return DateTime.fromUTC({
        year: parts.year as number,
        month: (parts.month as number) - 1,
        day: parts.day as number,
        hour: parts.hour as number,
        minute: parts.minute as number,
        second: parts.second as number,
        millisecond: ((parts.microsecond as number | undefined) ?? (parts.millisecond as number | undefined) ?? 0) / 1000,
      })
    }
  }
  return null
}

export function shiftDateTime(value: DateTime, milliseconds: number): DateTime {
  return DateTime.fromEpochMilliseconds(value.valueOf() + milliseconds)
}

export function parseRevisionEntries(value: unknown): RevisionEntry[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(row => {
    if (!Array.isArray(row)) return []
    const at = normalizeDateTime(row[0])
    return at ? [{ at, name: typeof row[2] === 'string' ? row[2] : '', raw: row }] : []
  })
}

export function formatRevision(entry: RevisionEntry, datePattern = '%x', locale = 'en'): string {
  const formatted = formatDateTime(`${datePattern} %H:%M:%S.%f`, entry.at, locale)
  return entry.name ? `${formatted} ${entry.name}` : formatted
}

export function revisionSuffix(value: unknown, datePattern = '%x', locale = 'en'): string {
  const revision = normalizeDateTime(value)
  return revision ? ` @ ${formatDateTime(`${datePattern} %H:%M:%S.%f`, revision, locale)}` : ''
}

export interface RevisionScreenLike {
  readonly context: RpcObject
  readonly currentView: { readonly type?: string } | null
  readonly selectedRecords: readonly { readonly id: number }[]
  readonly page: { readonly text: string }
  readonly model: {
    execute<T = RpcValue>(method: string, params?: readonly RpcValue[], context?: RpcObject): Promise<T>
  }
  readonly group: {
    _context: RpcObject
    load(ids: readonly number[]): unknown
  }
  clear(): void
  searchFilter(text: string): Promise<unknown>
  display(setCursor?: boolean): Promise<unknown>
}

export async function queryScreenRevisions(screen: RevisionScreenLike): Promise<RevisionEntry[]> {
  const ids = screen.selectedRecords.map(record => record.id)
  const rows = await screen.model.execute('history_revisions', [ids], screen.context)
  return parseRevisionEntries(rows)
}

export function initialRevisionForDialog(context: RpcObject): DateTime | null {
  const current = normalizeDateTime(context._datetime)
  return current ? shiftDateTime(current, -1) : null
}

function sameInstant(left: DateTime | null, right: DateTime | null): boolean {
  return left?.valueOf() === right?.valueOf()
}

export function revisionForView(revision: DateTime | null, revisions: readonly RevisionEntry[], viewType: string | undefined): DateTime | null {
  if (!revision) return null
  let result = shiftDateTime(revision, 1)
  const oldest = revisions.at(-1)?.at
  if (viewType === 'form' && oldest && result.valueOf() < oldest.valueOf()) result = oldest
  return result
}

export async function applyScreenRevision(
  screen: RevisionScreenLike,
  revisions: readonly RevisionEntry[],
  selected: DateTime | null,
  currentId: number | null,
): Promise<boolean> {
  const revision = revisionForView(selected, revisions, screen.currentView?.type)
  const current = normalizeDateTime(screen.context._datetime)
  if (sameInstant(revision, current)) return false

  const context = screen.group._context as Record<string, RpcValue>
  context._datetime = revision
  screen.clear()
  if (screen.currentView?.type !== 'form') {
    await screen.searchFilter(screen.page.text)
  } else if (currentId !== null) {
    screen.group.load([currentId])
  }
  await screen.display(true)
  return true
}
