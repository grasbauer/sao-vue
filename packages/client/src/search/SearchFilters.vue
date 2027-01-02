<script setup lang="ts">
/* global MouseEvent, Event, HTMLOptionElement, HTMLInputElement */
import { computed, nextTick, reactive, useId, useTemplateRef } from 'vue'
import type { DomainParser } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import DialogHeader from '../window/DialogHeader.vue'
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
    class="sao-dialog sao-dialog-sheet"
    :aria-labelledby="title"
  >
    <form
      class="filter-dialog-form"
      @submit.prevent="submit"
    >
      <DialogHeader
        :title="locale.gettext('Filters')"
        :title-id="title"
        :close-label="locale.gettext('Close dialog')"
        @close="modal?.close()"
      />
      <main class="filters">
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
              :class="{ 'range--temporal': field.temporal }"
              role="group"
              :aria-labelledby="title + field.name + '-label'"
            >
              <template
                v-for="bound in bounds"
                :key="bound"
              >
                <span
                  v-if="bound === 'to'"
                  class="range-divider"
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
      </main>
      <footer class="actions">
        <button
          type="button"
          @click="modal?.close()"
        >
          <span data-sheet-desktop>{{ locale.gettext('Close') }}</span>
          <span data-sheet-mobile>{{ locale.gettext('Cancel') }}</span>
        </button>
        <button
          class="filter-submit"
          type="submit"
        >
          {{ locale.gettext('Find') }}
        </button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.sao-dialog > .filter-dialog-form {
  padding: 0;
}

.filters {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: .75rem;
  padding: 1rem;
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
  color: var(--sao-muted, #666);
  font-size: 0.75rem;
  font-weight: 500;
}

.filters
  .sao-input:not([type='checkbox']):not([type='radio']):not([type='file']):not([type='button']):not([type='submit']) {
  border: 0;
  border-block-end: 1px solid var(--sao-border, #e4e4e7);
  border-radius: 0;
  box-shadow: none;
  background: transparent;
  padding-inline: 0;
}

.filters
  .sao-input:not([type='checkbox']):not([type='radio']):not([type='file']):not([type='button']):not([type='submit']):hover {
  border-block-end-color: var(--sao-muted, #71717a);
}

.filters
  .sao-input:not([type='checkbox']):not([type='radio']):not([type='file']):not([type='button']):not([type='submit']):is(:focus, :focus-within) {
  border-block-end-color: var(--sao-focus, #18181b);
  box-shadow: inset 0 -1px 0 var(--sao-focus, #18181b);
}

.actions {
  justify-content: end;
}

@media (min-width: 768px) {
  .sao-dialog {
    inline-size: min(46rem, calc(100% - 2rem));
  }

  .actions {
    padding: 0 1rem 1rem;
  }
}

@media (max-width: 767px) {
  .filters {
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    row-gap: 2px;
  }

  .filters > :not(label) {
    margin-block-end: 0.75rem;
  }

  .range--temporal {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .range--temporal .range-divider {
    display: none;
  }

  .filter-submit:not(:disabled) {
    border-color: transparent;
    background: var(--sao-primary);
    color: #fff;
  }

  .filter-submit:hover:not(:disabled) {
    background: color-mix(in srgb, var(--sao-primary) 85%, #000);
  }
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
