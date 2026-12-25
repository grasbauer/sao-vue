<script setup lang="ts">
/* global HTMLElement, window, getComputedStyle */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { Calendar } from '@fullcalendar/core'
import type { DateInput, EventInput, EventSourceFuncArg } from '@fullcalendar/core'
import localesAll from '@fullcalendar/core/locales-all'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import timeGridPlugin from '@fullcalendar/timegrid'
import { DateOnly } from '../../core/values/temporal'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import { RpcError } from '../../protocol/errors'
import { applicationError } from '../../window/common'
import type { ViewScreen } from '../registry'
import type { CalendarView as CalendarViewDescriptor } from '../schema'
import { CalendarController } from './controller'
import type { CalendarDateInput, CalendarEvent, CalendarLegacyView, CalendarScreen } from './controller'
import './calendar.css'

const props = withDefaults(defineProps<{
  view: CalendarViewDescriptor
  screen: ViewScreen
  controller?: CalendarController
  locale?: Locale
}>(), {
  controller: undefined,
  locale: undefined,
})

const rootRef = useTemplateRef('rootRef')
const activeController = props.controller ?? new CalendarController(
  props.view,
  props.screen as CalendarScreen,
  { locale: props.locale },
)

const legacyViewNames: Record<CalendarLegacyView, string> = {
  month: 'dayGridMonth',
  agendaWeek: 'timeGridWeek',
  basicWeek: 'dayGridWeek',
  agendaDay: 'timeGridDay',
  basicDay: 'dayGridDay',
}

function fullCalendarViewList(value: string): string {
  return value.split(',').map(name => legacyViewNames[name.trim() as CalendarLegacyView] ?? name).join(',')
}

function fullCalendarDate(value: CalendarDateInput): DateInput {
  if (value instanceof DateOnly) return value.toString()
  if (value instanceof Date) return value
  if (typeof value === 'string' || typeof value === 'number') return value
  return new Date(value.valueOf())
}

function cssColor(value: string): string | undefined {
  return value || undefined
}

function eventInput(event: CalendarEvent): EventInput {
  return {
    id: String(event.record.id),
    title: event.title,
    start: fullCalendarDate(event.start),
    end: event.end ? fullCalendarDate(event.end) : undefined,
    allDay: event.allDay,
    editable: event.editable,
    backgroundColor: cssColor(event.color),
    borderColor: cssColor(event.color),
    textColor: cssColor(event.textColor),
    extendedProps: { calendarEvent: event },
  }
}

function eventFromFullCalendar(input: { extendedProps?: Record<string, unknown> }): CalendarEvent | null {
  const event = input.extendedProps?.calendarEvent
  return event && typeof event === 'object' ? event as CalendarEvent : null
}

const messages = computed(() => props.locale ?? english)
const loading = ref(true)
const eventCount = ref(0)
const loadError = shallowRef<string | null>(null)
const changeError = shallowRef<string | null>(null)
let request = 0

const status = computed(() => {
  if (loading.value) return messages.value.gettext('Loading...')
  if (loadError.value !== null) return ''
  if (!eventCount.value) return messages.value.gettext('No events in this period.')
  return messages.value.ngettext('%1 event', '%1 events', eventCount.value, eventCount.value)
})

function errorText(error: unknown): string {
  const { title, details } = applicationError(error, messages.value)
  // Only user errors carry details meant to be read; others hold stack traces.
  const userFacing = error instanceof RpcError
    && (error.failure.kind === 'user-error' || error.failure.kind === 'user-warning')
  return userFacing && details ? `${title} ${details}` : title
}

async function loadEvents(info: EventSourceFuncArg): Promise<EventInput[]> {
  const current = ++request
  loading.value = true
  loadError.value = null
  try {
    const events = await activeController.fetchEvents(info.start, info.end)
    if (current === request) eventCount.value = events.length
    return events.map(eventInput)
  } catch (error) {
    if (current === request) loadError.value = errorText(error)
    throw error
  } finally {
    if (current === request) loading.value = false
  }
}

function retry(): void {
  calendar?.refetchEvents()
}

function applyChange(change: Promise<void>, revert: () => void, message: string): void {
  changeError.value = null
  change.catch(async (error: unknown) => {
    revert()
    changeError.value = messages.value.gettext(message, errorText(error))
    calendar?.refetchEvents()
    await nextTick()
    updateSize()
  })
}

async function dismissChangeError(): Promise<void> {
  changeError.value = null
  await nextTick()
  updateSize()
}

const dimensions = computed(() => {
  const { height, width } = props.view.attributes
  return {
    minHeight: height === undefined ? undefined : `${height}px`,
    minWidth: width === undefined ? undefined : `${width}px`,
  }
})

let calendar: Calendar | null = null
let detachAdapter: (() => void) | undefined

function pixelValue(value: string): number {
  const parsed = Number.parseInt(value, 10)
  return Number.isNaN(parsed) ? 0 : parsed
}

function updateSize(): void {
  const element = rootRef.value
  if (!element || !calendar) return
  let height = window.innerHeight - 15
  const modalBody = element.closest('.modal-body')
  if (modalBody) {
    const modalHeight = Number.parseInt(getComputedStyle(modalBody).maxHeight, 10)
    if (Number.isNaN(modalHeight)) height -= 200
    else height = modalHeight
  }
  height -= element.querySelector<HTMLElement>('.fc-toolbar')?.offsetHeight ?? 0
  let ancestor = element.parentElement
  while (ancestor) {
    const style = getComputedStyle(ancestor)
    if (ancestor.classList.contains('panel-body')) {
      height -= pixelValue(style.paddingTop)
      height -= pixelValue(style.paddingBottom)
    }
    if (ancestor.classList.contains('panel')) {
      const lengths = style.boxShadow.match(/\d+px/g)
      if (lengths?.length) height -= Math.max(...lengths.map(pixelValue))
    }
    ancestor = ancestor.parentElement
  }
  height -= element.getBoundingClientRect().y
  calendar.setOption('contentHeight', height)
}

function updateSizeOnResize(): void {
  updateSize()
}

onMounted(() => {
  const element = rootRef.value
  if (!element) return
  const { configuration } = activeController
  calendar = new Calendar(element, {
    plugins: [dayGridPlugin, timeGridPlugin, interactionPlugin],
    initialView: legacyViewNames[configuration.defaultView],
    headerToolbar: {
      left: fullCalendarViewList(configuration.header.left),
      center: configuration.header.center,
      right: fullCalendarViewList(configuration.header.right),
    },
    eventTimeFormat: {
      hour: 'numeric',
      minute: '2-digit',
      hour12: false,
    },
    scrollTime: configuration.scrollTime,
    events: (info: EventSourceFuncArg, success: (events: EventInput[]) => void, failure: (error: Error) => void) => {
      loadEvents(info).then(success, failure)
    },
    locale: configuration.locale,
    locales: localesAll,
    direction: configuration.isRTL ? 'rtl' : 'ltr',
    buttonText: { ...configuration.buttonText },
    editable: true,
    eventStartEditable: true,
    eventDurationEditable: true,
    eventDidMount: info => {
      const event = eventFromFullCalendar(info.event)
      if (event) activeController.eventRender(event, info.el)
    },
    eventClick: info => {
      const event = eventFromFullCalendar(info.event)
      if (event) void activeController.eventClick(event).catch(() => undefined)
    },
    eventDrop: info => {
      const event = eventFromFullCalendar(info.event)
      if (!event) return
      applyChange(
        activeController.eventDrop(event, info.event.start, info.event.end),
        () => info.revert(),
        'Move reverted: %1',
      )
    },
    eventResize: info => {
      const event = eventFromFullCalendar(info.event)
      if (!event) return
      applyChange(
        activeController.eventResize(event, info.event.end),
        () => info.revert(),
        'Resize reverted: %1',
      )
    },
    dateClick: info => {
      void activeController.dayClick(info.date).catch(() => undefined)
    },
  })
  calendar.render()
  updateSize()
  window.addEventListener('resize', updateSizeOnResize)
  detachAdapter = activeController.attachAdapter({
    refetchEvents: () => calendar?.refetchEvents(),
    gotoDate: date => calendar?.gotoDate(fullCalendarDate(date)),
    getDate: () => calendar?.getDate() ?? null,
    updateSize,
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', updateSizeOnResize)
  detachAdapter?.()
  detachAdapter = undefined
  calendar?.destroy()
  calendar = null
})

defineExpose({
  controller: activeController,
  display: () => activeController.display(),
  reset: () => activeController.reset(),
})
</script>

<template>
  <div class="sao-calendar-view">
    <div class="sao-calendar-view__status">
      <span role="status">{{ status }}</span>
    </div>
    <div
      v-if="loadError !== null"
      class="sao-calendar-view__alert"
      role="alert"
    >
      <span>{{ messages.gettext('Events could not be loaded: %1', loadError) }}</span>
      <button
        type="button"
        class="sao-calendar-view__retry"
        @click="retry"
      >
        {{ messages.gettext('Retry') }}
      </button>
    </div>
    <div
      v-if="changeError !== null"
      class="sao-calendar-view__alert sao-calendar-view__alert--change"
      role="alert"
    >
      <span>{{ changeError }}</span>
      <button
        type="button"
        class="sao-calendar-view__dismiss"
        @click="dismissChangeError"
      >
        {{ messages.gettext('Dismiss') }}
      </button>
    </div>
    <div
      ref="rootRef"
      class="calendar sao-calendar"
      :style="dimensions"
    />
  </div>
</template>
