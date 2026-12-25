<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Date, DateTime and Time).
import moment from 'moment'
import type { Moment } from 'moment'
import { computed } from 'vue'
import { DateOnly, DateTime, Time } from '../../../core/values/temporal'
import {
  dateFormat as resolveDateFormat,
  formatDate,
  formatDateTime,
  formatTime,
  localeDateFormat,
  parseDate,
  parseDateTime,
  parseTime,
} from '../../../core/values/temporal-format'
import type { DataRecordLike } from '../../../data/types'
import SaoIcon from '../../../shell/SaoIcon.vue'
import { useFormContext } from '../context'
import { recordLanguage, scalarField, temporalCanonical, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'

type TemporalKind = 'date' | 'datetime' | 'time'
type TemporalValue = DateOnly | DateTime | Time

interface TemporalAdapter {
  getClient(record: DataRecordLike): unknown
  setClient(record: DataRecordLike, value: unknown): void | Promise<void>
  dateFormat?(record: DataRecordLike): unknown
  timeFormat?(record: DataRecordLike): unknown
}

const props = defineProps<ScalarWidgetProps>()
const { controller, ports } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field) as unknown as TemporalAdapter | undefined)

const kind = computed<TemporalKind>(() => {
  const widget = typeof props.field.attributes.widget === 'string' ? props.field.attributes.widget : ''
  const normalized = widget === 'timestamp' ? 'datetime' : widget
  if (normalized === 'date' || normalized === 'datetime' || normalized === 'time') return normalized
  const type = String(scalarField(props.record, props.field)?.description.type ?? 'date')
  if (type === 'timestamp') return 'datetime'
  return type === 'datetime' || type === 'time' ? type : 'date'
})

const inputType = computed(() => ({
  date: 'date',
  datetime: 'datetime-local',
  time: 'time',
}[kind.value]))

const inputFormat = computed(() => ({
  date: '%Y-%m-%d',
  datetime: '%Y-%m-%dT%H:%M:%S',
  time: '%H:%M:%S',
}[kind.value]))

const locale = computed(() => recordLanguage(props.record))

function stringFormat(value: unknown, fallback: string): string {
  return typeof value === 'string' && value ? value : fallback
}

const displayFormat = computed(() => {
  void controller.revision
  void controller.displayVersion
  const field = adapter.value
  const context = props.record.getContext()
  const datePattern = stringFormat(
    field?.dateFormat?.(props.record),
    resolveDateFormat(
      typeof context.date_format === 'string' ? context.date_format : undefined,
      localeDateFormat(props.record.model.session.locale),
    ),
  )
  const timePattern = stringFormat(field?.timeFormat?.(props.record), '%X')
  if (kind.value === 'date') return datePattern
  if (kind.value === 'time') return timePattern
  return `${datePattern} ${timePattern}`
})

function cast(value: unknown): TemporalValue | null {
  if (kind.value === 'date' && value instanceof DateTime) return value.toDate()
  if (kind.value === 'time' && value instanceof DateTime) return value.toTime()
  if (value instanceof DateOnly || value instanceof DateTime || value instanceof Time) return value
  return null
}

function parseTemporal(format: string, input: string): TemporalValue | null {
  const options = { locale: locale.value }
  if (!input) return null
  if (kind.value === 'date') return parseDate(format, input, options)
  if (kind.value === 'time') return parseTime(format, input, options)
  return parseDateTime(format, input, options)
}

function formatTemporal(format: string, value: unknown): string {
  const temporal = cast(value)
  if (!temporal) return ''
  if (kind.value === 'date') return formatDate(format, temporal as DateOnly, locale.value)
  if (kind.value === 'time') return formatTime(format, temporal as Time, locale.value)
  return formatDateTime(format, temporal as DateTime, locale.value)
}

const clientValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  return cast(adapter.value?.getClient(props.record))
})

const formattedValue = computed(() => formatTemporal(displayFormat.value, clientValue.value))
const draft = useSyncedDraft(formattedValue)

const nativeValue = computed(() => {
  const parsed = parseTemporal(displayFormat.value, draft.value) ?? clientValue.value
  return formatTemporal(inputFormat.value, parsed)
})

function addUnit(value: Moment, key: string): Moment {
  const units: Record<string, readonly [number, 'seconds' | 'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'years']> = {
    S: [-1, 'seconds'], s: [1, 'seconds'],
    I: [-1, 'minutes'], i: [1, 'minutes'],
    H: [-1, 'hours'], h: [1, 'hours'],
    D: [-1, 'days'], d: [1, 'days'],
    W: [-1, 'weeks'], w: [1, 'weeks'],
    M: [-1, 'months'], m: [1, 'months'],
    Y: [-1, 'years'], y: [1, 'years'],
  }
  const operation = units[key]
  if (!operation) return value
  return value.add(operation[0], operation[1])
}

function addTemporal(value: TemporalValue, key: string): TemporalValue {
  if (value instanceof DateTime) {
    const shifted = addUnit(moment(value.valueOf()), key)
    return DateTime.fromEpochMilliseconds(shifted.valueOf())
  }
  if (value instanceof DateOnly) {
    const parts = value.toParts()
    const shifted = addUnit(moment.utc([parts.year, parts.month, parts.day]), key)
    return new DateOnly({ year: shifted.year(), month: shifted.month(), day: shifted.date() })
  }
  const parts = value.toParts()
  const shifted = addUnit(moment.utc([1970, 0, 1, parts.hour, parts.minute, parts.second, parts.millisecond]), key)
  return new Time({
    hour: shifted.hour(), minute: shifted.minute(), second: shifted.second(), millisecond: shifted.millisecond(),
  })
}

function currentTemporal(): TemporalValue {
  if (kind.value === 'date') return DateOnly.today()
  if (kind.value === 'time') return Time.now()
  return DateTime.now()
}

function onKeydown(event: {
  readonly key: string
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly altKey: boolean
  preventDefault(): void
}): void {
  if (props.state.readonly || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key !== '=' && !'SsiIHhDdWwMmYy'.includes(event.key)) return
  event.preventDefault()
  const parsed = parseTemporal(displayFormat.value, draft.value) ?? currentTemporal()
  const value = event.key === '=' ? currentTemporal() : addTemporal(parsed, event.key)
  draft.value = formatTemporal(displayFormat.value, value)
  void commit()
}

function nativeChanged(event: { readonly target: unknown }): void {
  const input = (event.target as { value: string }).value
  if (!input) return
  const parsed = parseTemporal(inputFormat.value, input)
  if (!parsed) return
  draft.value = formatTemporal(displayFormat.value, parsed)
  void commit()
}

async function commit(): Promise<void> {
  const field = adapter.value
  if (!field || props.state.readonly) return
  await field.setClient(props.record, parseTemporal(displayFormat.value, draft.value))
}

function modified(): boolean {
  if (!adapter.value) return false
  return temporalCanonical(clientValue.value) !== temporalCanonical(parseTemporal(displayFormat.value, draft.value))
}

const pickerLabel = computed(() => ports.gettext?.('Open the calendar') ?? 'Open the calendar')

defineExpose({ commit, modified })
</script>

<template>
  <div :class="`form-${kind}`">
    <div class="input-group input-group-sm input-icon input-icon-secondary">
      <input
        :id="controlId"
        v-model="draft.value"
        type="text"
        class="form-control input-sm mousetrap sao-input"
        :name="field.name"
        :readonly="state.readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        :lang="locale"
        @keydown="onKeydown"
        @change="void commit()"
      >
      <div
        v-show="!state.readonly"
        class="icon-input icon-secondary form-temporal__picker"
        role="button"
        tabindex="-1"
        :aria-label="pickerLabel"
        :title="pickerLabel"
      >
        <SaoIcon name="tryton-date" />
        <input
          :type="inputType"
          :value="nativeValue"
          :step="kind === 'date' ? undefined : 1"
          tabindex="-1"
          @change="nativeChanged"
        >
      </div>
    </div>
  </div>
</template>
