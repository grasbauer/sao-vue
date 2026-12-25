<script setup lang="ts">
/* global KeyboardEvent, Event, HTMLInputElement */
import moment from 'moment'
import { computed, useTemplateRef } from 'vue'
import { dateFormat, momentFormat } from '../core/values/temporal-format'
import { Decoder } from '../domain/pyson'
import type { Locale } from '../i18n/locale'

const props = defineProps<{
  id: string
  label: string
  type: 'date' | 'datetime-local' | 'time'
  locale: Locale
  datePattern?: string
  localeDateFormat?: string
  timePattern?: string
}>()
const value = defineModel<string>({ required: true })
const emit = defineEmits<{ change: [value: string] }>()
const entry = useTemplateRef('entry')
const nativeFormat = computed(() => ({
  date: 'YYYY-MM-DD', 'datetime-local': 'YYYY-MM-DDTHH:mm:ss', time: 'HH:mm:ss',
})[props.type])
const pattern = computed(() => {
  const date = dateFormat(props.datePattern, props.localeDateFormat)
  if (props.type === 'date') return date
  const time = props.timePattern === undefined ? undefined : new Decoder().decode(props.timePattern)
  const formattedTime = momentFormat(typeof time === 'string' ? time : '%X')
  return props.type === 'time' ? formattedTime : date + ' ' + formattedTime
})
const parsed = () => moment(value.value, pattern.value, props.locale.language)
const nativeValue = computed(() => {
  const date = parsed()
  return date.isValid() ? date.locale('en').format(nativeFormat.value) : ''
})
const dateSteps = {
  s: 'seconds', i: 'minutes', h: 'hours', d: 'days', w: 'weeks', m: 'months', y: 'years',
} as const

function keyboard(event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
  if (event.key === 'Enter') {
    const date = parsed()
    if (date.isValid()) value.value = date.format(pattern.value)
  } else if (event.key === '=') {
    event.preventDefault()
    value.value = moment().locale(props.locale.language).format(pattern.value)
  } else {
    const key = event.key.toLowerCase()
    if (!Object.hasOwn(dateSteps, key)) return
    event.preventDefault()
    const date = parsed()
    const start = date.isValid() ? date : moment().locale(props.locale.language)
    value.value = start.add(event.key === key ? 1 : -1, dateSteps[key as keyof typeof dateSteps]).format(pattern.value)
  }
}

function selectDate(event: Event) {
  const selected = (event.target as HTMLInputElement).value
  const date = moment(selected, nativeFormat.value, 'en')
  if (date.isValid()) {
    const formatted = date.locale(props.locale.language).format(pattern.value)
    value.value = formatted
    emit('change', formatted)
  }
  entry.value?.focus()
}
</script>

<template>
  <span class="date-input">
    <input
      :id="id"
      ref="entry"
      v-model="value"
      class="sao-input"
      type="text"
      :aria-label="label"
      :placeholder="label"
      @keydown="keyboard"
      @change="emit('change', value)"
    >
    <input
      class="sao-input"
      :type="type"
      :value="nativeValue"
      :step="type === 'date' ? undefined : 1"
      :aria-label="locale.gettext('Open the calendar') + ' — ' + label"
      @change="selectDate"
    >
  </span>
</template>

<style scoped>
.date-input {
  display: flex;
  flex-wrap: wrap;
  gap: .25rem;
  flex: 1 1 100%;
  min-inline-size: 0;
}

.date-input input {
  min-inline-size: 0;
  max-inline-size: 100%;
}
</style>
