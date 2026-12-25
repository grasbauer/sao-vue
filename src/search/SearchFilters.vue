<script setup lang="ts">
/* global MouseEvent, Event, HTMLOptionElement, HTMLInputElement */
import { computed, nextTick, reactive, useId, useTemplateRef } from 'vue'
import type { DomainParser } from '../domain'
import type { Locale } from '../i18n/locale'
import { filterChoices, filterText, numericFilter, selectionFilter, temporalFilterType } from './filters'
import type { FilterRange, FilterValue } from './filters'
import SearchDateInput from './SearchDateInput.vue'

const props = defineProps<{ parser: DomainParser; locale: Locale; localeDateFormat?: string }>()
const emit = defineEmits<{ submit: [text: string] }>()
const modal = useTemplateRef('modal')
const title = useId()
const fields = computed(() => Object.values(props.parser.fields)
  .sort((a, b) => Number(a.name.includes('.')) - Number(b.name.includes('.')))
  .map(field => ({
    ...field,
    temporal: temporalFilterType(field.type),
    numeric: numericFilter(field.type),
    selectionWidget: selectionFilter(field.type),
    choices: filterChoices(field, props.locale.language),
  })))
const firstRelation = computed(() => fields.value.find(field => field.name.includes('.'))?.name)
const values = reactive<Record<string, FilterValue>>(Object.create(null))
const bounds = ['from', 'to'] as const
const datePattern = computed(() => typeof props.parser.context.date_format === 'string'
  ? props.parser.context.date_format : undefined)

async function open(reset: boolean) {
  for (const field of fields.value) {
    if (!reset && field.name in values) continue
    values[field.name] = field.temporal || field.numeric ? { from: '', to: '' }
      : field.selectionWidget ? [] : ''
  }
  await nextTick()
  modal.value?.showModal()
}

function toggleChoice(event: MouseEvent, name: string) {
  const option = event.target
  if (!(option instanceof HTMLOptionElement)) return
  event.preventDefault()
  const choices = values[name] as string[]
  option.closest('select')?.focus()
  values[name] = choices.includes(option.value)
    ? choices.filter(choice => choice !== option.value)
    : Array.from(option.closest('select')?.options ?? [])
      .map(option => option.value).filter(choice => choice === option.value || choices.includes(choice))
}

function setNumericBound(event: Event, name: string, bound: typeof bounds[number]) {
  (values[name] as FilterRange)[bound] = (event.target as HTMLInputElement).value
}

function submit() {
  const text = filterText(props.parser, values, props.locale.language)
  modal.value?.close()
  emit('submit', text)
}

defineExpose({ open })
</script>

<template>
  <dialog
    ref="modal"
    class="sao-dialog"
    :aria-labelledby="title"
  >
    <h2 :id="title">
      {{ locale.gettext('Filters') }}
    </h2>
    <form
      class="filters"
      @submit.prevent="submit"
    >
      <template
        v-for="field in fields"
        :key="field.name"
      >
        <h3
          v-if="field.name === firstRelation"
          class="related-heading"
        >
          {{ locale.gettext('Related fields') }}
        </h3>
        <template v-if="field.name in values">
          <label
            :id="title + field.name + '-label'"
            :for="title + field.name"
          >{{ field.string }}</label>
          <span
            v-if="field.temporal || field.numeric"
            class="range"
            role="group"
            :aria-labelledby="title + field.name + '-label'"
          >
            <template
              v-for="bound in bounds"
              :key="bound"
            >
              <span
                v-if="bound === 'to'"
                aria-hidden="true"
              >..</span>
              <SearchDateInput
                v-if="field.temporal"
                :id="title + field.name + (bound === 'from' ? '' : '-to')"
                v-model="(values[field.name] as FilterRange)[bound]"
                :label="locale.gettext(bound === 'from' ? 'From' : 'To')"
                :locale="locale"
                :type="field.temporal"
                :date-pattern="datePattern"
                :locale-date-format="localeDateFormat"
                :time-pattern="field.format"
                @change="bound === 'from' && ((values[field.name] as FilterRange).to = $event)"
              />
              <input
                v-else
                :id="title + field.name + (bound === 'from' ? '' : '-to')"
                :value="(values[field.name] as FilterRange)[bound]"
                class="sao-input"
                type="number"
                step="any"
                :aria-label="locale.gettext(bound === 'from' ? 'From' : 'To')"
                :placeholder="locale.gettext(bound === 'from' ? 'From' : 'To')"
                @input="setNumericBound($event, field.name, bound)"
                @change="bound === 'from' && ((values[field.name] as FilterRange).to = (values[field.name] as FilterRange).from)"
              >
            </template>
          </span>
          <select
            v-else-if="field.selectionWidget"
            :id="title + field.name"
            v-model="values[field.name]"
            class="sao-input"
            multiple
            :size="field.choices.length || 1"
            @mousedown="toggleChoice($event, field.name)"
          >
            <option
              v-for="choice in field.choices"
              :key="choice"
              :value="choice"
            >
              {{ choice }}
            </option>
          </select>
          <select
            v-else-if="field.type === 'boolean'"
            :id="title + field.name"
            v-model="values[field.name]"
            class="sao-input"
          >
            <option value="" />
            <option :value="locale.gettext('True')">
              {{ locale.gettext('True') }}
            </option>
            <option :value="locale.gettext('False')">
              {{ locale.gettext('False') }}
            </option>
          </select>
          <input
            v-else
            :id="title + field.name"
            v-model="values[field.name]"
            class="sao-input"
            type="text"
            dir="auto"
          >
        </template>
      </template>
      <div class="actions">
        <button
          class="sao-button"
          type="button"
          @click="modal?.close()"
        >
          {{ locale.gettext('Close') }}
        </button>
        <button
          class="sao-button"
          type="submit"
        >
          {{ locale.gettext('Find') }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.sao-dialog {
  inline-size: min(46rem, calc(100% - 2rem));
}

.filters {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: .75rem;
  text-align: start;
}

.range, .actions {
  display: flex;
  flex-wrap: wrap;
  gap: .5rem;
  min-inline-size: 0;
}

.range input {
  min-inline-size: 0;
  max-inline-size: 100%;
}

.filters > label {
  overflow-wrap: anywhere;
}

@media (max-width: 600px) {
  .filters {
    grid-template-columns: minmax(0, 1fr);
  }
}

.actions {
  grid-column: 1 / -1;
  justify-content: end;
}

.related-heading {
  grid-column: 1 / -1;
  margin: 0;
  padding-block-start: 0.5rem;
  border-block-start: 1px solid var(--sao-border);
  color: var(--sao-muted);
  font-size: 0.875rem;
}
</style>
