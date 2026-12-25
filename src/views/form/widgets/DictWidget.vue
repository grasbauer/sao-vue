<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Dict).
import { computed, reactive, ref, useId, watch } from 'vue'
import { Decimal } from '../../../core/values/decimal'
import { DateOnly, DateTime } from '../../../core/values/temporal'
import { formatDate, formatDateTime, parseDate, parseDateTime } from '../../../core/values/temporal-format'
import type { DataRecordLike, FieldAdapter } from '../../../data/types'
import { evaluateDomain } from '../../../domain'
import type { Domain } from '../../../domain'
import { Decoder } from '../../../domain/pyson'
import { stringifyRpc } from '../../../protocol/codec'
import type { RpcObject, RpcValue } from '../../../protocol/codec'
import { iconUrl } from '../../../shell/assets'
import { useFormContext } from '../context'
import { recordLanguage, scalarField } from './common'
import type { ScalarWidgetProps } from './common'

interface DictAdapter extends FieldAdapter {
  readonly keys: Record<string, RpcObject>
  addKeys(keys: readonly string[], record: DataRecordLike): Promise<void>
  addNewKeys(ids: readonly number[], record: DataRecordLike): Promise<string[]>
}

interface CompletionRow {
  readonly id: number
  readonly name: string
}

const props = defineProps<ScalarWidgetProps>()
const { controller, ports } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field) as unknown as DictAdapter | undefined)
const schemaModel = computed(() => String(props.field.attributes.schema_model ?? adapter.value?.description.schema_model ?? ''))
const drafts = reactive<Record<string, unknown>>({})
const schemaVersion = ref(0)
const searchText = ref('')
const completions = ref<CompletionRow[]>([])
const pickerOpen = ref(false)
const pickerSelected = ref<number[]>([])
const adding = ref(false)
const completionId = useId()
const pickerTitleId = useId()
let syncEpoch = 0

function gettext(message: string): string {
  return ports.gettext?.(message) ?? message
}

function objectValue(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? { ...value as Record<string, unknown> }
    : {}
}

const clientValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  return objectValue(adapter.value?.getClient(props.record))
})

function keySchema(key: string): RpcObject | undefined {
  void schemaVersion.value
  return adapter.value?.keys[key]
}

function keyType(key: string): string {
  const type = keySchema(key)?.type
  return typeof type === 'string' ? type : 'char'
}

function sequence(key: string): number {
  const value = keySchema(key)?.sequence
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

const orderedKeys = computed(() => {
  void schemaVersion.value
  return Object.keys(clientValue.value)
    .filter(key => keySchema(key))
    .sort((first, second) => sequence(first) - sequence(second) || first.localeCompare(second))
})

function locale(): string {
  return recordLanguage(props.record)
}

function temporalText(type: string, value: unknown): string {
  if (type === 'date') {
    if (value instanceof DateOnly) return formatDate('%x', value, locale())
    if (value instanceof DateTime) return formatDateTime('%x', value, locale())
    return ''
  }
  if (value instanceof DateTime) return formatDateTime('%x %X', value, locale())
  if (value instanceof DateOnly) return formatDate('%x', value, locale())
  return ''
}

function draftValue(key: string, value: unknown): unknown {
  switch (keyType(key)) {
    case 'boolean': return Boolean(value)
    case 'selection': return JSON.stringify(value ?? null)
    case 'multiselection': return Array.isArray(value) ? value.map(item => JSON.stringify(item)) : []
    case 'date':
    case 'datetime': return temporalText(keyType(key), value)
    case 'integer':
    case 'float':
    case 'numeric': return value === null || value === undefined ? '' : String(value)
    default: return value === null || value === undefined ? '' : String(value)
  }
}

function parsedJson(value: unknown): unknown {
  try {
    return JSON.parse(String(value))
  } catch {
    return null
  }
}

function canonicalValue(key: string, draft: unknown): unknown {
  switch (keyType(key)) {
    case 'boolean': return Boolean(draft)
    case 'selection': return parsedJson(draft)
    case 'multiselection': {
      const selected = Array.isArray(draft) ? draft : []
      return selected.length ? selected.map(parsedJson) : null
    }
    case 'integer': {
      if (draft === '' || draft === null || draft === undefined) return null
      const value = Number.parseInt(String(draft), 10)
      return Number.isNaN(value) ? null : value
    }
    case 'float': {
      if (draft === '' || draft === null || draft === undefined) return null
      const value = Number(draft)
      return Number.isNaN(value) ? null : value
    }
    case 'numeric': {
      if (draft === '' || draft === null || draft === undefined) return null
      try {
        const value = new Decimal(String(draft).trim() || '0')
        return Number.isNaN(Number(value.toString())) ? null : value
      } catch {
        return null
      }
    }
    case 'date':
      return parseDate('%x', String(draft ?? ''), { locale: locale() })
    case 'datetime':
      return parseDateTime('%x %X', String(draft ?? ''), { locale: locale() })
    default: return String(draft ?? '')
  }
}

function canonicalObject(): Record<string, unknown> {
  const value: Record<string, unknown> = {}
  for (const key of orderedKeys.value) {
    value[key] = canonicalValue(key, drafts[key])
  }
  return value
}

function sortedObject(value: Record<string, unknown>): RpcObject {
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key] as RpcValue]))
}

async function syncDrafts(value: Record<string, unknown>): Promise<void> {
  const field = adapter.value
  if (!field) return
  const epoch = ++syncEpoch
  const unknown = Object.keys(value).filter(key => !field.keys[key])
  if (unknown.length) {
    try {
      await field.addKeys(unknown, props.record)
    } catch {
      // Keys whose schema can not be loaded are hidden, as in the upstream widget.
    }
    if (epoch !== syncEpoch) return
    schemaVersion.value += 1
  }
  for (const key of Object.keys(drafts)) {
    if (!Object.hasOwn(value, key)) delete drafts[key]
  }
  for (const [key, item] of Object.entries(value)) {
    if (field.keys[key]) drafts[key] = draftValue(key, item)
  }
  schemaVersion.value += 1
}

watch(clientValue, value => {
  void syncDrafts(value)
}, { immediate: true })

function selectionChoices(key: string): readonly (readonly [string, string, string | undefined])[] {
  const schema = keySchema(key)
  const selection = Array.isArray(schema?.selection) ? schema.selection : []
  const prepared = selection.map(item => {
    const pair = Array.isArray(item) ? item : [null, '']
    return [JSON.stringify(pair[0] ?? null), String(pair[1] ?? ''), undefined] as const
  })
  const sort = schema?.sort === undefined || schema.sort === true || schema.sort === 1 || schema.sort === '1'
  if (sort) {
    return [...prepared].sort((first, second) => first[1].localeCompare(second[1]))
  }
  return prepared
}

function optionHelp(key: string, encoded: string): string | undefined {
  const schema = keySchema(key)
  const helpSelection = schema?.help_selection
  if (helpSelection === null || typeof helpSelection !== 'object' || Array.isArray(helpSelection)) return undefined
  const value = parsedJson(encoded)
  const help = (helpSelection as Record<string, unknown>)[String(value)]
  return typeof help === 'string' ? help : undefined
}

function domainInvalid(key: string): boolean {
  void controller.revision
  void controller.displayVersion
  void schemaVersion.value
  const schema = keySchema(key)
  const encoded = schema?.domain
  if (!encoded) return false
  try {
    const decoded = typeof encoded === 'string' ? new Decoder().decode(encoded) : encoded
    if (!Array.isArray(decoded)) return false
    return !evaluateDomain(decoded as Domain, canonicalObject())
  } catch {
    return true
  }
}

async function commit(): Promise<void> {
  const field = adapter.value
  if (!field || props.state.readonly) return
  await field.setClient(props.record, sortedObject(canonicalObject()))
}

function updateDraft(key: string, value: unknown): void {
  drafts[key] = value
}

async function changeDraft(key: string, value: unknown): Promise<void> {
  updateDraft(key, value)
  await commit()
}

function canonicalForCompare(value: Record<string, unknown>): string {
  return stringifyRpc(sortedObject(value))
}

function modified(): boolean {
  const current: Record<string, unknown> = {}
  const pending: Record<string, unknown> = {}
  for (const key of orderedKeys.value) {
    current[key] = clientValue.value[key]
    pending[key] = canonicalValue(key, drafts[key])
  }
  return canonicalForCompare(current) !== canonicalForCompare(pending)
}

function flagAttribute(name: string): boolean {
  const value = props.field.attributes[name]
  if (value === undefined) return true
  if (typeof value === 'string') return Boolean(Number.parseInt(value, 10))
  return Boolean(value)
}

const canCreate = computed(() => flagAttribute('create'))
const canDelete = computed(() => flagAttribute('delete'))

async function remove(key: string): Promise<void> {
  if (props.state.readonly || !canDelete.value) return
  delete drafts[key]
  const value: Record<string, unknown> = {}
  for (const remaining of orderedKeys.value) {
    if (remaining !== key) value[remaining] = canonicalValue(remaining, drafts[remaining])
  }
  await adapter.value?.setClient(props.record, sortedObject(value))
}

async function addIds(ids: readonly number[]): Promise<void> {
  const field = adapter.value
  if (!field || props.state.readonly || !ids.length) return
  adding.value = true
  try {
    const names = await field.addNewKeys(ids, props.record)
    schemaVersion.value += 1
    const value = { ...clientValue.value, ...canonicalObject() }
    for (const name of names) {
      if (!Object.hasOwn(value, name)) value[name] = null
    }
    await field.setClient(props.record, sortedObject(value))
    searchText.value = ''
    pickerSelected.value = []
    pickerOpen.value = false
  } finally {
    adding.value = false
  }
}

async function updateCompletions(): Promise<void> {
  const field = adapter.value
  const text = searchText.value
  if (!field || !text || !schemaModel.value || props.state.readonly) {
    completions.value = []
    return
  }
  try {
    const result = await props.record.model.session.call({
      method: `model.${schemaModel.value}.autocomplete`,
      params: [text, field.getDomain(props.record) as unknown as RpcValue, 100, field.getSearchOrder(props.record) as RpcValue],
      context: field.getSearchContext(props.record),
    })
    completions.value = (Array.isArray(result) ? result : []).flatMap(item => {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) return []
      const row = item as RpcObject
      return typeof row.id === 'number' && typeof row.name === 'string'
        ? [{ id: row.id, name: row.name }]
        : []
    })
  } catch {
    completions.value = []
  }
}

function completionChanged(): void {
  const match = completions.value.find(row => row.name === searchText.value)
  if (match) void addIds([match.id])
}

function openPicker(): void {
  pickerSelected.value = []
  pickerOpen.value = true
  void updateCompletions()
}

defineExpose({ commit, modified })
</script>

<template>
  <div class="form-dict panel panel-default">
    <div class="form-dict-heading panel-heading">
      <label class="form-dict-string">{{ field.attributes.string ?? field.name }}</label>
    </div>
    <div class="form-dict-body panel-body form-horizontal">
      <div class="form-dict-container">
        <div
          v-for="key in orderedKeys"
          :key="key"
          class="dict-row"
        >
          <div class="dict-label control-label">
            <label :for="`${controlId || controller.idPrefix}-${key}`">{{ keySchema(key)?.string ?? key }}:</label>
          </div>
          <div
            class="dict-entry"
            :class="[`dict-${keyType(key)}`, { 'has-error': domainInvalid(key) }]"
            :data-key="key"
            :title="typeof keySchema(key)?.help === 'string' ? String(keySchema(key)?.help) : undefined"
          >
            <div class="input-group input-group-sm">
              <input
                v-if="keyType(key) === 'boolean'"
                :id="`${controlId || controller.idPrefix}-${key}`"
                type="checkbox"
                class="form-control input-sm mousetrap"
                :name="key"
                :checked="Boolean(drafts[key])"
                :disabled="state.readonly"
                @change="void changeDraft(key, ($event.target as HTMLInputElement).checked)"
              >
              <select
                v-else-if="keyType(key) === 'selection'"
                :id="`${controlId || controller.idPrefix}-${key}`"
                class="form-control input-sm mousetrap"
                :name="key"
                :disabled="state.readonly"
                :value="String(drafts[key] ?? 'null')"
                @change="void changeDraft(key, ($event.target as HTMLSelectElement).value)"
              >
                <option value="null" />
                <option
                  v-for="choice in selectionChoices(key)"
                  :key="choice[0]"
                  :value="choice[0]"
                  :title="optionHelp(key, choice[0])"
                >
                  {{ choice[1] }}
                </option>
              </select>
              <select
                v-else-if="keyType(key) === 'multiselection'"
                :id="`${controlId || controller.idPrefix}-${key}`"
                class="form-control input-sm mousetrap"
                :name="key"
                multiple
                :disabled="state.readonly"
                @change="void changeDraft(key, Array.from(($event.target as HTMLSelectElement).selectedOptions, option => option.value))"
              >
                <option
                  v-for="choice in selectionChoices(key)"
                  :key="choice[0]"
                  :value="choice[0]"
                  :title="optionHelp(key, choice[0])"
                  :selected="Array.isArray(drafts[key]) && (drafts[key] as unknown[]).includes(choice[0])"
                >
                  {{ choice[1] }}
                </option>
              </select>
              <input
                v-else-if="keyType(key) === 'integer' || keyType(key) === 'float' || keyType(key) === 'numeric'"
                :id="`${controlId || controller.idPrefix}-${key}`"
                type="number"
                class="form-control input-sm mousetrap"
                :name="key"
                :value="String(drafts[key] ?? '')"
                :step="keyType(key) === 'integer' ? '1' : 'any'"
                :readonly="state.readonly"
                @input="updateDraft(key, ($event.target as HTMLInputElement).value)"
                @change="void commit()"
              >
              <input
                v-else
                :id="`${controlId || controller.idPrefix}-${key}`"
                type="text"
                class="form-control input-sm mousetrap"
                :name="key"
                :value="String(drafts[key] ?? '')"
                :readonly="state.readonly"
                @input="updateDraft(key, ($event.target as HTMLInputElement).value)"
                @change="void commit()"
              >
              <input
                v-if="keyType(key) === 'color'"
                type="color"
                class="btn btn-default btn-sm dict-color-picker"
                :title="gettext('Select a color')"
                :value="String(drafts[key] || '#000000')"
                :disabled="state.readonly"
                @change="void changeDraft(key, ($event.target as HTMLInputElement).value)"
              >
              <div class="input-group-btn">
                <button
                  type="button"
                  class="btn btn-default dict-remove"
                  :aria-label="gettext('Remove')"
                  :title="gettext('Remove')"
                  :disabled="state.readonly || !canDelete"
                  @click="void remove(key)"
                >
                  <img
                    :src="iconUrl('tryton-remove')"
                    alt=""
                    aria-hidden="true"
                  >
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="dict-row dict-search-row">
        <div class="input-group input-group-sm">
          <input
            v-model="searchText"
            type="text"
            class="form-control input-sm"
            :placeholder="gettext('Search')"
            :name="field.name"
            :list="completionId"
            :disabled="state.readonly"
            @input="void updateCompletions()"
            @change="completionChanged"
          >
          <datalist :id="completionId">
            <option
              v-for="completion in completions"
              :key="completion.id"
              :value="completion.name"
            />
          </datalist>
          <div class="input-group-btn">
            <button
              type="button"
              class="btn btn-default btn-sm dict-add"
              :aria-label="gettext('Add')"
              :title="gettext('Add')"
              :disabled="state.readonly || !canCreate"
              @click="openPicker"
            >
              <img
                :src="iconUrl('tryton-add')"
                alt=""
                aria-hidden="true"
              >
            </button>
          </div>
        </div>
      </div>
    </div>
    <dialog
      v-if="pickerOpen"
      class="sao-dialog dict-key-picker"
      :aria-labelledby="pickerTitleId"
      open
    >
      <h2 :id="pickerTitleId">
        {{ field.attributes.string ?? gettext('Search') }}
      </h2>
      <form @submit.prevent="void addIds(pickerSelected)">
        <div class="input-group input-group-sm dict-picker-search">
          <input
            v-model="searchText"
            type="text"
            class="form-control input-sm"
            :placeholder="gettext('Search')"
            @input="void updateCompletions()"
          >
        </div>
        <div class="dict-picker-results">
          <label
            v-for="completion in completions"
            :key="completion.id"
            class="dict-picker-result"
          >
            <input
              v-model="pickerSelected"
              type="checkbox"
              :value="completion.id"
            >
            {{ completion.name }}
          </label>
        </div>
        <div class="actions">
          <button
            type="button"
            class="btn btn-link"
            @click="pickerOpen = false"
          >
            {{ gettext('Cancel') }}
          </button>
          <button
            type="submit"
            class="btn btn-primary"
            :disabled="adding || pickerSelected.length === 0"
          >
            {{ gettext('OK') }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.form-dict {
  width: 100%;
  border: 1px solid var(--sao-border, #ddd);
  border-radius: 0.25rem;
}

.form-dict-heading {
  padding: 0.375rem 0.5rem;
  background: var(--sao-menu-surface, #f8f8f8);
}

.form-dict-body {
  padding: 0.5rem;
}

.dict-row {
  display: grid;
  grid-template-columns: minmax(8rem, 1fr) 4fr;
  align-items: center;
  gap: 0.5rem;
  margin-block-end: 0.375rem;
}

.dict-search-row {
  display: block;
}

.form-dict .dict-entry.has-error input,
.form-dict .dict-entry.has-error select {
  border-color: var(--sao-danger, #e74842);
}

.input-group {
  display: flex;
  align-items: stretch;
}

.input-group > input,
.input-group > select {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.input-group > input[type='checkbox'] {
  flex: 0 0 auto;
  align-self: center;
}

.dict-color-picker {
  flex: 0 0 2.5rem;
  padding: 0;
}

.input-group-btn {
  display: inline-flex;
}

.dict-entry img,
.dict-search-row img {
  inline-size: 1em;
  block-size: 1em;
}

.dict-key-picker {
  inline-size: min(38rem, calc(100% - 2rem));
}

.dict-picker-results {
  display: grid;
  max-block-size: 18rem;
  overflow: auto;
  margin-block: 0.75rem;
}

.dict-picker-result {
  display: flex;
  align-items: center;
  gap: 0.375rem;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
</style>
