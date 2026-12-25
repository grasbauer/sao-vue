// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { mount } from '@vue/test-utils'
import { Calendar } from '@fullcalendar/core'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { DateOnly, DateTime, Time } from '../../core/values/temporal'
import { Group, Model } from '../../data'
import type { DataRecord } from '../../data'
import type { FieldDescription } from '../../data/types'
import type { Locale } from '../../i18n/locale'
import type { RpcValue } from '../../protocol/codec'
import type { RpcRequest } from '../../protocol/transport'
import { ScreenController } from '../../screens/controller'
import { parseView } from '../parser'
import type { CalendarView } from '../schema'
import CalendarViewComponent from './CalendarView.vue'
import { CalendarController, calendarConfiguration } from './controller'
import type { CalendarEvent, CalendarRecord, CalendarScreen } from './controller'

const calendarArch = '<calendar dtstart="start" dtend="end" color="color" background_color="bg"><field name="title"/><field name="details"/></calendar>'

function fieldDescriptions(type: 'date' | 'datetime' = 'date'): Record<string, FieldDescription> {
  return {
    title: { name: 'title', type: 'char' },
    details: { name: 'details', type: 'char' },
    start: { name: 'start', type },
    end: { name: 'end', type },
    color: { name: 'color', type: 'char' },
    bg: { name: 'bg', type: 'char' },
  }
}

function date(day: number, month = 1, year = 2024): DateOnly {
  return new DateOnly({ year, month, day })
}

function dateTime(day: number, hour = 12): DateTime {
  return DateTime.fromUTC({ year: 2024, month: 1, day, hour })
}

interface SetupOptions {
  readonly type?: 'date' | 'datetime'
  readonly arch?: string
  readonly access?: { read: boolean; write: boolean; create: boolean; delete: boolean }
  readonly ids?: readonly number[]
  readonly locale?: Locale
}

function setup(options: SetupOptions = {}) {
  const type = options.type ?? 'date'
  const fields = fieldDescriptions(type)
  const writes: RpcRequest[] = []
  const call = vi.fn<(request: RpcRequest) => Promise<RpcValue>>(async request => {
    if (request.method.endsWith('.write')) {
      writes.push(request)
      return null
    }
    if (request.method.endsWith('.read')) {
      const [ids] = request.params as [number[]]
      return ids.map(id => ({ id }))
    }
    if (request.method.endsWith('.search')) return []
    if (request.method.endsWith('.default_get')) return {}
    throw new Error(`Unexpected RPC: ${request.method}`)
  })
  const access = options.access ?? { read: true, write: true, create: true, delete: true }
  const modelAccess = { get: vi.fn(() => access) }
  const model = new Model('calendar.event', {
    context: { language: 'en', calendar_scroll_time: new Time({ hour: 7, minute: 30 }) },
    call,
  })
  model.addFields(fields)
  const group = new Group(model, { modelAccess })
  const records = group.load(options.ids ?? [1])
  const view = parseView({
    type: 'calendar',
    view_id: 7,
    arch: options.arch ?? calendarArch,
    fields,
  }) as CalendarView
  const screen: CalendarScreen = {
    records: group.records as unknown as readonly CalendarRecord[],
    currentRecord: null,
    readonly: false,
    model,
    context: model.session.context,
    currentView: { type: 'calendar' },
    page: { text: '' },
    group,
    search: vi.fn(async () => undefined),
    selectRecord: vi.fn(async () => true),
    switchView: vi.fn(async () => undefined),
    newRecord: vi.fn(async () => undefined),
  }
  const controller = new CalendarController(view, screen, {
    modelAccess,
    locale: options.locale,
  })
  return { access, call, controller, fields, group, model, records, screen, view, writes, modelAccess }
}

async function setValues(record: DataRecord, values: Record<string, unknown>): Promise<void> {
  await record.set(values, false)
}

describe('calendar configuration', () => {
  it('matches upstream view modes, translated buttons, scroll time, locale and RTL header order', () => {
    const locale = {
      language: 'de-DE',
      direction: 'rtl' as const,
      gettext: (message: string) => `de:${message}`,
      ngettext: (singular: string) => singular,
    }
    const { view, model } = setup({
      type: 'datetime',
      arch: '<calendar dtstart="start" mode="week"><field name="title"/></calendar>',
    })
    expect(calendarConfiguration(view, model.fields, locale, new Time({ hour: 8, minute: 15 }))).toEqual({
      defaultView: 'agendaWeek',
      header: {
        left: 'month,agendaWeek,agendaDay',
        center: 'title',
        right: 'today prev,next',
      },
      timeFormat: 'H:mm',
      scrollTime: '08:15:00',
      locale: 'de-de',
      isRTL: true,
      themeSystem: 'bootstrap3',
      buttonText: {
        today: 'de:Today',
        month: 'de:Month',
        week: 'de:Week',
        day: 'de:Day',
      },
    })
  })

  it('uses all-day basic views and the six o’clock default for date fields', () => {
    const { controller, view } = setup({
      arch: '<calendar dtstart="start" mode="day"><field name="title"/></calendar>',
    })
    expect(controller.configuration.defaultView).toBe('basicDay')
    expect(controller.configuration.header.right).toBe('month,basicWeek,basicDay')
    expect(controller.configuration.scrollTime).toBe('07:30:00')
    expect(calendarConfiguration(view, controller.screen.model.fields).scrollTime).toBe('06:00:00')
    expect(controller.configuration.locale).toBe('en')
  })
})

describe('calendar events and range domain', () => {
  it('builds the overlapping range query with dates for date fields', () => {
    const { controller } = setup()
    controller.start = dateTime(1, 12)
    controller.end = dateTime(15, 12)
    expect(controller.currentDomain()).toEqual([
      ['start', '!=', null],
      ['end', '!=', null],
      ['OR',
        ['AND', ['start', '>=', date(1)], ['start', '<', date(15)]],
        ['AND', ['end', '>=', date(1)], ['end', '<', date(15)]],
        ['AND', ['start', '<', date(1)], ['end', '>', date(15)]],
      ],
    ])
    expect(controller.getDisplayedPeriod()).toEqual([dateTime(1, 12), dateTime(15, 12)])
  })

  it('keeps datetimes in the range query and returns the empty-event domain before the first fetch', () => {
    const { controller } = setup({ type: 'datetime' })
    expect(controller.currentDomain()).toEqual([['id', '=', -1]])
    controller.start = dateTime(1, 8)
    controller.end = dateTime(15, 20)
    expect(controller.currentDomain()).toEqual([
      ['start', '!=', null],
      ['end', '!=', null],
      ['OR',
        ['AND', ['start', '>=', dateTime(1, 8)], ['start', '<', dateTime(15, 20)]],
        ['AND', ['end', '>=', dateTime(1, 8)], ['end', '<', dateTime(15, 20)]],
        ['AND', ['start', '<', dateTime(1, 8)], ['end', '>', dateTime(15, 20)]],
      ],
    ])
  })

  it('loads display fields, applies colors/state and uses an exclusive end for multi-day events', async () => {
    const { controller, records: [first, invalid], screen } = setup({ ids: [1, 2] })
    await setValues(first, {
      title: 'Launch', details: 'First line', color: '#101010', bg: '#202020',
      start: date(2), end: date(4),
    })
    await setValues(invalid, {
      title: 'Invalid', details: 'Backwards', color: '#111111', bg: '#222222',
      start: date(6), end: date(4),
    })
    const events = await controller.fetchEvents(dateTime(1), dateTime(28))
    expect(screen.search).toHaveBeenCalledExactlyOnceWith({ text: '' })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      title: 'Launch',
      description: 'First line',
      allDay: true,
      editable: true,
      color: '#202020',
      textColor: '#101010',
      record: first,
    })
    expect((events[0].start as DateOnly).toParts()).toEqual(date(2).toParts())
    expect((events[0].end as DateOnly).toParts()).toEqual(date(5).toParts())
    expect(controller.events).toEqual(events)
    expect(controller.listedRecords).toEqual([first])
    expect(controller.processing).toBe(false)
  })

  it('rolls the exclusive all-day end over month boundaries', async () => {
    const { controller, records: [record] } = setup()
    await setValues(record, { title: 'Month turn', start: date(30, 0), end: date(31, 0) })
    const [event] = await controller.fetchEvents(dateTime(1), dateTime(28))
    expect((event.end as DateOnly).isValid()).toBe(true)
    expect((event.end as DateOnly).toParts()).toEqual(date(1, 1).toParts())
  })

  it('marks events read-only when model write access or field state forbids editing', async () => {
    const { controller, records: [record] } = setup({
      access: { read: true, write: false, create: false, delete: false },
    })
    await setValues(record, { title: 'Fixed', start: date(2), end: date(2) })
    const [event] = await controller.fetchEvents(dateTime(1), dateTime(28))
    expect(event.editable).toBe(false)
  })

  it('renders the description as preformatted text and as part of the tooltip', async () => {
    const { controller, records: [record] } = setup()
    await setValues(record, { title: 'Title', details: 'One\nTwo', start: date(2), end: date(2) })
    const [event] = await controller.fetchEvents(dateTime(1), dateTime(28))
    const element = document.createElement('div')
    element.innerHTML = '<div class="fc-event-main"><span class="fc-time">10:00</span></div>'
    controller.eventRender(event, element)
    expect(element.querySelector('.fc-description')?.textContent).toBe('One\nTwo')
    expect(element.getAttribute('title')).toBe('Title\nOne\nTwo')
    expect(element.style.whiteSpace).toBe('pre')
    expect(element.querySelector('.fc-time')).not.toBeNull()
  })
})

describe('calendar actions', () => {
  async function eventFor(record: DataRecord, controller: CalendarController): Promise<CalendarEvent> {
    await setValues(record, { title: 'Event', start: date(2), end: date(4) })
    const [event] = await controller.fetchEvents(dateTime(1), dateTime(28))
    return event
  }

  it('opens the clicked record by selecting it and switching view once', async () => {
    const { controller, records: [record], screen } = setup()
    const event = await eventFor(record, controller)
    await controller.eventClick(event)
    expect(screen.selectRecord).toHaveBeenCalledExactlyOnceWith(record)
    expect(screen.switchView).toHaveBeenCalledExactlyOnceWith()
  })

  it('creates on a day click only with create access and keeps the clicked date selected', async () => {
    const adapter = {
      refetchEvents: vi.fn(),
      gotoDate: vi.fn(),
      getDate: vi.fn(() => date(10)),
    }
    const { controller, screen } = setup()
    controller.attachAdapter(adapter)
    await controller.dayClick(date(10))
    expect(adapter.gotoDate).toHaveBeenCalledExactlyOnceWith(date(10))
    expect(screen.selectRecord).toHaveBeenCalledExactlyOnceWith(null)
    expect(screen.newRecord).toHaveBeenCalledExactlyOnceWith()
  })

  it('does not create on a day click without create access', async () => {
    const { controller, screen } = setup({
      access: { read: true, write: true, create: false, delete: false },
    })
    await controller.dayClick(date(10))
    expect(screen.selectRecord).not.toHaveBeenCalled()
    expect(screen.newRecord).not.toHaveBeenCalled()
  })

  it('sets the selected date as a new record default and runs field change handling', async () => {
    const adapter = {
      refetchEvents: vi.fn(),
      gotoDate: vi.fn(),
      getDate: vi.fn(() => date(10)),
    }
    const { controller, group } = setup()
    controller.attachAdapter(adapter)
    const record = group.newRecord()
    await controller.newRecordDefaults()(record)
    expect(record.fieldGet('start')).toEqual(date(10))
    expect(record.fieldGet('start')).toBeInstanceOf(DateOnly)
  })

  it('moves a multi-day date event, removes the exclusive display day and writes both fields', async () => {
    const { controller, records: [record], writes } = setup()
    const event = await eventFor(record, controller)
    await controller.eventDrop(event, date(10), date(13))
    expect(writes).toHaveLength(1)
    expect(writes[0].params).toEqual([
      [1],
      { end: date(12), start: date(10) },
    ])
  })

  it('resizes a date event, removes the exclusive display day and writes the end field', async () => {
    const { controller, records: [record], writes } = setup()
    const event = await eventFor(record, controller)
    await controller.eventResize(event, date(14))
    expect(writes).toHaveLength(1)
    expect(writes[0].params).toEqual([
      [1],
      { end: date(13) },
    ])
  })

  it('resizes an all-day end backwards over a month boundary', async () => {
    const { controller, records: [record], writes } = setup()
    await setValues(record, { title: 'Event', start: date(10, 0), end: date(15, 0) })
    const [event] = await controller.fetchEvents(dateTime(1), dateTime(28))
    await controller.eventResize(event, date(1, 1))
    expect(writes).toHaveLength(1)
    expect(writes[0].params).toEqual([
      [1],
      { end: date(31, 0) },
    ])
  })

  it('writes moved datetimes at the exact browser timestamp', async () => {
    const { controller, records: [record], writes } = setup({ type: 'datetime' })
    const start = dateTime(2, 9)
    const end = dateTime(2, 11)
    await setValues(record, { title: 'Meeting', start, end })
    const [event] = await controller.fetchEvents(dateTime(1), dateTime(28))
    const movedStart = new Date(Date.UTC(2024, 1, 10, 14, 30))
    const movedEnd = new Date(Date.UTC(2024, 1, 10, 15, 30))
    await controller.eventDrop(event, movedStart, movedEnd)
    expect(writes).toHaveLength(1)
    expect(writes[0].params).toEqual([
      [1],
      {
        end: DateTime.fromEpochMilliseconds(movedEnd.getTime()),
        start: DateTime.fromEpochMilliseconds(movedStart.getTime()),
      },
    ])
  })
})

describe('screen integration', () => {
  it('creates a form record from a day click with the clicked date as default', async () => {
    const fields = fieldDescriptions()
    const calendar = {
      type: 'calendar', view_id: 7, arch: calendarArch, fields,
    } as const
    const form = {
      type: 'form', view_id: 8,
      arch: '<form><label name="title"/><field name="title"/></form>',
      fields: { title: fields.title },
    } as const
    const call = vi.fn<(request: RpcRequest) => Promise<RpcValue>>(async request => {
      if (request.method.endsWith('.default_get')) return {}
      throw new Error(`Unexpected RPC: ${request.method}`)
    })
    const model = new Model('calendar.event', { context: { language: 'en' }, call })
    model.addFields(fields)
    const access = { read: true, write: true, create: true, delete: true }
    const group = new Group(model, { modelAccess: { get: () => access } })
    let calendarController: CalendarController | undefined
    const screen = new ScreenController(group, {
      mode: ['calendar', 'form'],
      viewIds: [7, 8],
      viewsPreload: { 7: calendar, 8: form },
      search: { fields: {} },
      createView: (view, screenController) => {
        if (view.type !== 'calendar') return {}
        calendarController = new CalendarController(view, screenController as unknown as CalendarScreen)
        return calendarController
      },
    })
    await screen.switchView()
    expect(calendarController).toBeDefined()
    calendarController!.attachAdapter({
      refetchEvents: vi.fn(),
      gotoDate: vi.fn(),
      getDate: vi.fn(() => date(10)),
    })
    await calendarController!.dayClick(date(10))
    expect(screen.currentView?.type).toBe('form')
    expect((screen.currentRecord as DataRecord).fieldGet('start')).toEqual(date(10))
  })

  it('adds the calendar range domain to searches triggered by event fetches', async () => {
    const fields = fieldDescriptions()
    const calendar = {
      type: 'calendar', view_id: 7, arch: calendarArch, fields,
    } as const
    const call = vi.fn<(request: RpcRequest) => Promise<RpcValue>>(async request => {
      if (request.method.endsWith('.search')) return []
      throw new Error(`Unexpected RPC: ${request.method}`)
    })
    const model = new Model('calendar.event', { context: { language: 'en' }, call })
    const group = new Group(model)
    let calendarController: CalendarController | undefined
    const screen = new ScreenController(group, {
      mode: ['calendar'],
      viewIds: [7],
      viewsPreload: { 7: calendar },
      search: { fields: {} },
      createView: (view, screenController) => {
        if (view.type !== 'calendar') return {}
        calendarController = new CalendarController(view, screenController as unknown as CalendarScreen)
        return calendarController
      },
    })
    await screen.switchView()
    expect(calendarController).toBeDefined()
    await calendarController!.fetchEvents(dateTime(1, 12), dateTime(15, 12))
    const search = call.mock.calls.map(([request]) => request).find(request => request.method.endsWith('.search'))
    expect(search?.params?.[0]).toEqual(calendarController!.currentDomain())
  })
})

describe('FullCalendar component', () => {
  it('renders a localized calendar and appends event descriptions', async () => {
    const locale = {
      language: 'de',
      direction: 'ltr' as const,
      gettext: (message: string) => `de:${message}`,
      ngettext: (singular: string) => singular,
    }
    const { controller: localized, records: [record], screen, view } = setup({ locale })
    const today = DateOnly.today()
    await setValues(record, { title: 'Launch', details: 'Details', start: today, end: today })
    const wrapper = mount(CalendarViewComponent, {
      props: { view, screen, controller: localized },
    })
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(wrapper.find('.fc').exists()).toBe(true)
    expect(wrapper.text()).toContain('de:Today')
    expect(wrapper.text()).toContain('de:Month')
    expect(wrapper.find('.fc-description').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('calendar feedback', () => {
  async function mounted() {
    const fixture = setup()
    const render = vi.spyOn(Calendar.prototype, 'render')
    const wrapper = mount(CalendarViewComponent, {
      props: { view: fixture.view, screen: fixture.screen, controller: fixture.controller },
    })
    const calendar = render.mock.contexts.at(-1) as Calendar
    render.mockRestore()
    await vi.waitFor(() => expect(wrapper.get('[role="status"]').text()).not.toBe('Loading...'))
    return { ...fixture, calendar, wrapper }
  }

  it('reports an empty period and offers a retry when events cannot be loaded', async () => {
    const { calendar, controller, wrapper } = await mounted()
    expect(wrapper.get('[role="status"]').text()).toBe('No events in this period.')

    const fetch = vi.spyOn(controller, 'fetchEvents').mockRejectedValueOnce(new Error('offline'))
    calendar.refetchEvents()
    await vi.waitFor(() => expect(wrapper.find('[role="alert"]').exists()).toBe(true))
    expect(wrapper.get('[role="alert"]').text()).toContain('Events could not be loaded')

    await wrapper.get('.sao-calendar-view__retry').trigger('click')
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(wrapper.find('[role="alert"]').exists()).toBe(false))
    wrapper.unmount()
  })

  it('explains a reverted move until it is dismissed', async () => {
    const { calendar, controller, records: [record], wrapper } = await mounted()
    vi.spyOn(controller, 'eventDrop').mockRejectedValue(new Error('rejected'))
    const revert = vi.fn()
    const eventDrop = calendar.getOption('eventDrop') as unknown as (info: unknown) => void

    eventDrop({
      event: { extendedProps: { calendarEvent: { record } }, start: new Date(), end: null },
      revert,
    })

    await vi.waitFor(() => expect(wrapper.find('[role="alert"]').exists()).toBe(true))
    expect(revert).toHaveBeenCalledOnce()
    expect(wrapper.get('[role="alert"]').text()).toContain('Move reverted:')
    await wrapper.get('.sao-calendar-view__dismiss').trigger('click')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('discards the rejected dates so that the record is not left modified', async () => {
    const { controller, records: [record] } = setup()
    await setValues(record, { title: 'Kept', start: date(2), end: date(3) })
    const [event] = await controller.fetchEvents(dateTime(1), dateTime(28))
    vi.spyOn(record as DataRecord, 'save').mockRejectedValue(new Error('rejected'))
    const cancel = vi.spyOn(record as DataRecord, 'cancel')
    const wasModified = (record as DataRecord).modified

    await expect(controller.eventResize(event, new Date(Date.UTC(2024, 0, 10)))).rejects.toThrow('rejected')

    expect(cancel).toHaveBeenCalledTimes(wasModified ? 0 : 1)
  })

  it('fails the fetch when the event records cannot be read', async () => {
    const { call, controller } = setup()
    call.mockRejectedValue(new Error('offline'))

    await expect(controller.fetchEvents(dateTime(1), dateTime(28))).rejects.toThrow('could not be read')
  })
})
