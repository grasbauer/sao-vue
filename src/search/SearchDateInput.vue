<script setup lang="ts">
/* global KeyboardEvent, Event, HTMLInputElement */
import moment from 'moment'
import { computed, useTemplateRef } from 'vue'
import { dateFormat, momentFormat } from '../core/values/temporal-format'
import { Decoder } from '../domain/pyson'
import type { Locale } from '../i18n/locale'
import SaoIcon from '../shell/SaoIcon.vue'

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
      class="sao-input date-input__entry"
      type="text"
      :aria-label="label"
      :placeholder="label"
      @keydown="keyboard"
      @change="emit('change', value)"
    >
    <span class="date-input__picker">
      <SaoIcon name="tryton-date" />
      <input
        class="sao-input"
        :type="type"
        :value="nativeValue"
        :step="type === 'date' ? undefined : 1"
        :aria-label="locale.gettext('Open the calendar') + ' — ' + label"
        @change="selectDate"
      >
    </span>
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

.date-input__picker {
  display: contents;
}

.date-input__picker .sao-icon {
  display: none;
}

@media (max-width: 767px) {
  .date-input {
    position: relative;
    min-block-size: 2.75rem;
    font-size: 1rem;
  }

  .date-input .date-input__entry {
    padding-inline-end: 2.75rem;
  }

  .date-input__picker {
    position: absolute;
    inset-block: 0;
    inset-inline-end: 0;
    display: grid;
    place-items: center;
    inline-size: 2.75rem;
    border-radius: 0.5rem;
  }

  .date-input__picker .sao-icon {
    display: block;
    inline-size: 1rem;
    block-size: 1rem;
  }

  .date-input__picker:focus-within {
    outline: 2px solid var(--sao-focus);
    outline-offset: -2px;
  }

  .date-input__picker input {
    position: absolute;
    inset: 0;
    block-size: 100%;
    opacity: 0;
    cursor: pointer;
  }

  .date-input__picker input::-webkit-calendar-picker-indicator {
    position: absolute;
    inset: 0;
    inline-size: auto;
    block-size: auto;
    cursor: pointer;
  }
}
</style>
