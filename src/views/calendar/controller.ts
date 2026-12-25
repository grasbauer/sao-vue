/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/calendar.js (Sao.View.Calendar).
import { DateOnly, DateTime, Time } from '../../core/values/temporal'
import type { Domain } from '../../domain'
import type { Locale } from '../../i18n/locale'
import { english } from '../../i18n/locale'
import type { DataRecord } from '../../data/record'
import type { DataRecordLike, FieldAdapter } from '../../data/types'
import type { ModelAccessProvider } from '../../services/metadata'
import type { ScreenView } from '../../screens/view'
import type { ViewScreen } from '../registry'
import type { CalendarView } from '../schema'

export const DEFAULT_CALENDAR_COLORS = {
  text: '#fff',
  background: '#635bff',
} as const

export type CalendarTemporal = DateOnly | DateTime
export type CalendarDateInput = CalendarTemporal | Date | string | number

export interface CalendarRecord extends DataRecordLike {
  fieldGet(name: string): unknown
  fieldSetClient(name: string, value: unknown, forceChange?: boolean): void | Promise<void>
  fieldChanged(name: string): void | Promise<void>
  load(name: string): Promise<void>
  save(): Promise<void>
  readonly exception?: boolean
  cancel?(): void
}

export interface CalendarScreen extends ViewScreen {
  readonly records: readonly CalendarRecord[]
  readonly model: {
    readonly name: string
    readonly fields: Record<string, FieldAdapter>
  }
  readonly context: Readonly<Record<string, unknown>>
  readonly currentView?: { readonly type: string } | null
  readonly page?: { readonly text: string }
  readonly viewName?: string
  readonly group?: {
    readonly modelAccess?: ModelAccessProvider
  }
  search?(input?: { readonly text?: string }): unknown | Promise<unknown>
  selectRecord?(record: CalendarRecord | null): unknown | Promise<unknown>
  switchView?(): unknown | Promise<unknown>
  newRecord?(): unknown | Promise<unknown>
}

export interface CalendarAdapter {
  refetchEvents(): void
  gotoDate(date: CalendarDateInput): void
  getDate(): CalendarDateInput | null
  updateSize?(): void
}

export interface CalendarEvent {
  readonly title: string
  readonly start: CalendarTemporal
  readonly end: CalendarTemporal | null
  readonly allDay: boolean
  readonly editable: boolean
  readonly color: string
  readonly textColor: string
  readonly record: CalendarRecord
  readonly description: string
}

export type CalendarLegacyView =
  | 'month'
  | 'agendaWeek'
  | 'basicWeek'
  | 'agendaDay'
  | 'basicDay'

export interface CalendarConfiguration {
  readonly defaultView: CalendarLegacyView
  readonly header: {
    readonly left: string
    readonly center: string
    readonly right: string
  }
  readonly timeFormat: string
  readonly scrollTime: string
  readonly locale: string
  readonly isRTL: boolean
  readonly themeSystem: 'bootstrap3'
  readonly buttonText: {
    readonly today: string
    readonly month: string
    readonly week: string
    readonly day: string
  }
}

export interface CalendarControllerOptions {
  readonly locale?: Locale
  readonly modelAccess?: ModelAccessProvider
  readonly colors?: {
    readonly text?: string
    readonly background?: string
  }
  readonly adapter?: CalendarAdapter
}

function isTemporal(value: unknown): value is CalendarTemporal {
  return value instanceof DateOnly || value instanceof DateTime
}

function sameInstant(first: unknown, second: unknown): boolean {
  return isTemporal(first) && isTemporal(second) && first.valueOf() === second.valueOf()
}

function parseDateOnlyText(value: string): DateOnly | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (!match) return null
  return new DateOnly({
    year: Number(match[1]),
    month: Number(match[2]) - 1,
    day: Number(match[3]),
  })
}

function dateFromObject(value: Date): DateOnly {
  return new DateOnly({
    year: value.getFullYear(),
    month: value.getMonth(),
    day: value.getDate(),
  })
}

export function calendarDate(value: CalendarDateInput | null | undefined): DateOnly | null {
  if (value == null) return null
  if (value instanceof DateOnly) return value
  if (value instanceof DateTime) return value.toDate()
  if (value instanceof Date) return dateFromObject(value)
  if (typeof value === 'number') return dateFromObject(new Date(value))
  const dateOnly = parseDateOnlyText(value)
  if (dateOnly) return dateOnly
  const timestamp = Date.parse(value)
  return Number.isNaN(timestamp) ? null : dateFromObject(new Date(timestamp))
}

export function calendarDateTime(value: CalendarDateInput | null | undefined): DateTime | null {
  if (value == null) return null
  if (value instanceof DateTime) return value
  if (value instanceof DateOnly) return DateTime.fromEpochMilliseconds(value.valueOf())
  if (value instanceof Date) return DateTime.fromEpochMilliseconds(value.getTime())
  if (typeof value === 'number') return DateTime.fromEpochMilliseconds(value)
  const dateOnly = parseDateOnlyText(value)
  if (dateOnly) return DateTime.fromEpochMilliseconds(dateOnly.valueOf())
  const timestamp = Date.parse(value)
  return Number.isNaN(timestamp) ? null : DateTime.fromEpochMilliseconds(timestamp)
}

function temporalForField(
  value: CalendarDateInput | null | undefined,
  field: FieldAdapter,
): CalendarTemporal | null {
  return field.description.type === 'date' ? calendarDate(value) : calendarDateTime(value)
}

function addDays<T extends CalendarTemporal>(value: T, days: number): T {
  const shifted = new Date(value.valueOf() + days * 24 * 60 * 60 * 1000)
  if (value instanceof DateOnly) {
    return new DateOnly({
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth(),
      day: shifted.getUTCDate(),
    }) as T
  }
  return DateTime.fromEpochMilliseconds(shifted.getTime()) as T
}

function temporalString(value: unknown): string {
  if (value == null) return ''
  return String(value)
}

function colorString(value: unknown): string {
  return value == null ? '' : String(value)
}

function scrollTime(value: unknown): string {
  if (value instanceof Time) return value.format('HH:mm:ss')
  if (typeof value === 'string' && value) return value
  return new Time({ hour: 6 }).format('HH:mm:ss')
}

export function calendarConfiguration(
  view: CalendarView,
  fields: Record<string, FieldAdapter>,
  locale: Locale = english,
  scrollTimeValue: unknown = undefined,
): CalendarConfiguration {
  const dtstart = String(view.attributes.dtstart ?? '')
  const timed = fields[dtstart]?.description.type === 'datetime'
  const weekView = timed ? 'agendaWeek' : 'basicWeek'
  const dayView = timed ? 'agendaDay' : 'basicDay'
  const defaultView = view.attributes.mode === 'week' ? weekView
    : view.attributes.mode === 'day' ? dayView
      : 'month'
  const left = 'today prev,next'
  const right = `month,${weekView},${dayView}`
  const rtl = locale.direction === 'rtl'
  return {
    defaultView,
    header: {
      left: rtl ? right : left,
      center: 'title',
      right: rtl ? left : right,
    },
    timeFormat: 'H:mm',
    scrollTime: scrollTime(scrollTimeValue),
    locale: locale.language.replaceAll('_', '-').toLowerCase(),
    isRTL: rtl,
    themeSystem: 'bootstrap3',
    buttonText: {
      today: locale.gettext('Today'),
      month: locale.gettext('Month'),
      week: locale.gettext('Week'),
      day: locale.gettext('Day'),
    },
  }
}

export class CalendarController implements ScreenView {
  readonly view: CalendarView
  readonly screen: CalendarScreen
  readonly locale: Locale
  readonly configuration: CalendarConfiguration
  readonly events: CalendarEvent[] = []
  processing = true
  start: DateTime | null = null
  end: DateTime | null = null
  #adapter: CalendarAdapter | undefined
  #fetchEpoch = 0
  #clickedEvent = false

  constructor(
    view: CalendarView,
    screen: CalendarScreen,
    readonly options: CalendarControllerOptions = {},
  ) {
    this.view = view
    this.screen = screen
    this.locale = options.locale ?? english
    this.configuration = calendarConfiguration(
      view,
      screen.model.fields,
      this.locale,
      screen.context.calendar_scroll_time,
    )
    this.#adapter = options.adapter
  }

  get fields(): readonly string[] {
    return this.view.children.map(node => node.name)
  }

  get listedRecords(): readonly DataRecord[] {
    return this.events.map(event => event.record as unknown as DataRecord)
  }

  get #dtstart(): string {
    return String(this.view.attributes.dtstart ?? '')
  }

  get #dtend(): string {
    return String(this.view.attributes.dtend ?? '')
  }

  get #modelAccess(): ModelAccessProvider | undefined {
    return this.options.modelAccess ?? this.screen.group?.modelAccess
  }

  attachAdapter(adapter: CalendarAdapter): () => void {
    this.#adapter = adapter
    return () => {
      if (this.#adapter === adapter) this.#adapter = undefined
    }
  }

  display(): void {
    this.#adapter?.updateSize?.()
    // Don't refetch events from the server while an event fetch is processing.
    if (!this.processing) this.#adapter?.refetchEvents()
  }

  reset(): void {
    // Matches Sao.View.reset: the displayed period survives searches and reloads.
  }

  getColors(record: CalendarRecord): { textColor: string; backgroundColor: string } {
    const defaults = this.options.colors
    const textDefault = defaults?.text ?? DEFAULT_CALENDAR_COLORS.text
    const backgroundDefault = defaults?.background ?? DEFAULT_CALENDAR_COLORS.background
    const textAttribute = this.view.attributes.color
    const backgroundAttribute = this.view.attributes.background_color
    return {
      textColor: typeof textAttribute === 'string' && textAttribute
        ? colorString(record.fieldGet(textAttribute))
        : textDefault,
      backgroundColor: typeof backgroundAttribute === 'string' && backgroundAttribute
        ? colorString(record.fieldGet(backgroundAttribute))
        : backgroundDefault,
    }
  }

  buildEvent(record: CalendarRecord): CalendarEvent | null {
    const descriptionFields = [...this.fields]
    const titleField = descriptionFields.shift()
    const titleValue = titleField && Object.hasOwn(this.screen.model.fields, titleField)
      ? this.screen.model.fields[titleField].getClient(record)
      : ''
    const fieldStart = record.model.fields[this.#dtstart]
    if (!fieldStart) return null
    fieldStart.setState(record)
    const dateStart = fieldStart.getClient(record)
    if (!isTemporal(dateStart)) return null

    let dateEnd: unknown = null
    let fieldEnd: FieldAdapter | undefined
    if (this.#dtend) {
      fieldEnd = record.model.fields[this.#dtend]
      dateEnd = fieldEnd?.getClient(record) ?? null
      fieldEnd?.setState(record)
    }
    if (dateEnd !== null && !isTemporal(dateEnd)) dateEnd = null

    const allDay = dateStart instanceof DateOnly && (!dateEnd || dateEnd instanceof DateOnly)
    if (allDay && isTemporal(dateEnd) && !sameInstant(dateEnd, dateStart)
      && this.screen.currentView?.type === 'calendar') {
      // FullCalendar uses an exclusive end date for all-day events spanning several days.
      dateEnd = addDays(dateEnd, 1)
    }

    // Skip invalid events.
    if (isTemporal(dateEnd) && dateStart.valueOf() > dateEnd.valueOf()) return null

    const access = this.#modelAccess?.get(this.screen.model.name)
    const editable = Boolean(Number.parseInt(String(this.view.attributes.editable ?? 1), 10) && access?.write)
    const eventEditable = editable
      && !fieldStart.getStateAttrs(record).readonly
      && (!dateEnd || !fieldEnd?.getStateAttrs(record).readonly)
    const colors = this.getColors(record)
    const description = descriptionFields.map(field =>
      Object.hasOwn(this.screen.model.fields, field)
        ? this.screen.model.fields[field].getClient(record)
        : null,
    ).join('\n')

    return {
      title: temporalString(titleValue),
      start: dateStart,
      end: isTemporal(dateEnd) ? dateEnd : null,
      allDay,
      editable: eventEditable,
      color: colors.backgroundColor,
      textColor: colors.textColor,
      record,
      description,
    }
  }

  async fetchEvents(
    startInput: CalendarDateInput,
    endInput: CalendarDateInput,
    searchText?: string,
  ): Promise<CalendarEvent[]> {
    const epoch = ++this.#fetchEpoch
    this.processing = true
    this.start = calendarDateTime(startInput)
    this.end = calendarDateTime(endInput)
    this.events.splice(0, this.events.length)
    try {
      if (this.screen.currentView?.type !== 'form') {
        await this.screen.search?.({ text: searchText ?? this.screen.page?.text })
      }
      const names = [...new Set([
        ...this.fields,
        this.#dtstart,
        this.#dtend,
        typeof this.view.attributes.color === 'string' ? this.view.attributes.color : '',
        typeof this.view.attributes.background_color === 'string' ? this.view.attributes.background_color : '',
      ].filter(Boolean))]
      const events = await Promise.all(this.screen.records.map(async record => {
        await Promise.all(names.map(name => record.load(name)))
        // A failed read leaves empty values behind, which would silently hide the event.
        if (record.exception) throw new Error('Event records could not be read')
        return this.buildEvent(record)
      }))
      const valid = events.filter((event): event is CalendarEvent => event !== null)
      if (epoch === this.#fetchEpoch) {
        this.events.splice(0, this.events.length, ...valid)
      }
      return valid
    } finally {
      if (epoch === this.#fetchEpoch) this.processing = false
    }
  }

  async eventClick(event: CalendarEvent): Promise<void> {
    // Prevent opening the wrong event while a click is already being processed.
    if (this.#clickedEvent) return
    this.#clickedEvent = true
    try {
      await this.screen.selectRecord?.(event.record)
      await this.screen.switchView?.()
    } finally {
      this.#clickedEvent = false
    }
  }

  async eventDrop(
    event: CalendarEvent,
    startInput: CalendarDateInput | null,
    endInput: CalendarDateInput | null,
  ): Promise<void> {
    const dtstart = this.#dtstart
    const dtend = this.#dtend
    const record = event.record
    const startField = record.model.fields[dtstart]
    const endField = dtend ? record.model.fields[dtend] : undefined
    if (!startField) return
    const previousStart = record.fieldGet(dtstart)
    const previousEnd = endField ? record.fieldGet(dtend) : previousStart
    if (!isTemporal(previousStart)) return

    let newStart = temporalForField(startInput, startField)
    let newEnd = endField
      ? temporalForField(endInput, endField)
      : null
    if (!newEnd || sameInstant(newEnd, previousStart)) newEnd = newStart
    if (!newStart || !newEnd) return

    if (previousStart instanceof DateTime) {
      newStart = calendarDateTime(newStart)
      newEnd = calendarDateTime(newEnd)
    } else if (!sameInstant(previousStart, previousEnd)) {
      // Remove the day added for FullCalendar's exclusive all-day end.
      newEnd = calendarDate(newEnd)
      if (newEnd) {
        newEnd = addDays(newEnd, -1)
        this.#adapter?.refetchEvents()
      }
    }
    if (!newStart || !newEnd) return

    await this.#persist(record, async () => {
      if (previousStart.valueOf() <= newStart.valueOf()) {
        if (endField) await record.fieldSetClient(dtend, newEnd)
        await record.fieldSetClient(dtstart, newStart)
      } else {
        await record.fieldSetClient(dtstart, newStart)
        if (endField) await record.fieldSetClient(dtend, newEnd)
      }
    })
  }

  async eventResize(
    event: CalendarEvent,
    endInput: CalendarDateInput | null,
  ): Promise<void> {
    const dtend = this.#dtend
    if (!dtend) return
    const record = event.record
    const fieldEnd = record.model.fields[dtend]
    if (!fieldEnd) return
    const previousEnd = record.fieldGet(dtend)
    let newEnd = temporalForField(endInput, fieldEnd)
    if (previousEnd instanceof DateTime) {
      newEnd = calendarDateTime(newEnd)
    } else {
      newEnd = calendarDate(newEnd)
      if (newEnd) {
        // Remove the day added for FullCalendar's exclusive all-day end.
        newEnd = addDays(newEnd, -1)
        this.#adapter?.refetchEvents()
      }
    }
    if (!newEnd || sameInstant(newEnd, previousEnd)) newEnd = isTemporal(previousEnd) ? previousEnd : null
    if (!newEnd) return
    await this.#persist(record, () => record.fieldSetClient(dtend, newEnd))
  }

  async #persist(record: CalendarRecord, write: () => void | Promise<void>): Promise<void> {
    const wasModified = record.modified
    try {
      await write()
      await record.save()
    } catch (error) {
      // A rejected move must not linger as an unsaved change on the record.
      if (!wasModified) record.cancel?.()
      throw error
    }
  }

  eventRender(event: CalendarEvent, element: HTMLElement): void {
    // The description is shown inside the event and copied to its tooltip.
    if (this.screen.model.fields.date && this.screen.viewName === 'calendar') {
      element.querySelector('.fc-time')?.remove()
    }
    const content = element.querySelector('.fc-content')
      ?? element.querySelector('.fc-event-main')
      ?? element
    const description = document.createElement('div')
    description.className = 'fc-description'
    description.textContent = event.description
    content.append(description)
    element.style.whiteSpace = 'pre'
    element.style.overflow = 'hidden'
    element.style.textOverflow = 'ellipsis'
    element.setAttribute('title', [event.title, event.description].filter(Boolean).join('\n'))
  }

  async dayClick(date: CalendarDateInput): Promise<void> {
    const access = this.#modelAccess?.get(this.screen.model.name)
    const editable = Number.parseInt(String(this.view.attributes.editable ?? 1), 10)
    if (!editable || !access?.create) return
    this.#adapter?.gotoDate(date)
    await this.screen.selectRecord?.(null)
    await this.screen.newRecord?.()
  }

  currentDomain(): Domain {
    if (!this.start && !this.end) return [['id', '=', -1]]
    const startValue = this.start
    const endValue = this.end
    if (!startValue || !endValue) return [['id', '=', -1]]
    const dtstart = this.#dtstart
    const dtend = this.#dtend || dtstart
    const fields = this.screen.model.fields
    const start: CalendarTemporal = fields[dtstart]?.description.type === 'date'
      ? startValue.toDate()
      : startValue
    const end: CalendarTemporal = fields[dtend]?.description.type === 'date'
      ? endValue.toDate()
      : endValue
    return [
      [dtstart, '!=', null],
      [dtend, '!=', null],
      ['OR',
        ['AND', [dtstart, '>=', start], [dtstart, '<', end]],
        ['AND', [dtend, '>=', start], [dtend, '<', end]],
        ['AND', [dtstart, '<', start], [dtend, '>', end]],
      ],
    ]
  }

  getDisplayedPeriod(): readonly DateTime[] {
    return this.start && this.end ? [this.start, this.end] : []
  }

  async setDefaultDate(record: CalendarRecord, selectedDate: CalendarDateInput | null): Promise<void> {
    const dtstart = this.#dtstart
    const field = record.model.fields[dtstart]
    if (!field || selectedDate == null) return
    const value = temporalForField(selectedDate, field)
    if (!value) return
    await field.set(record, value)
    await record.fieldChanged(dtstart)
  }

  getSelectedDate(): CalendarDateInput | null {
    return this.#adapter?.getDate() ?? null
  }

  newRecordDefaults(): (record: DataRecordLike) => void | Promise<void> {
    const selectedDate = this.getSelectedDate() ?? this.start
    return record => this.setDefaultDate(record as CalendarRecord, selectedDate)
  }
}
