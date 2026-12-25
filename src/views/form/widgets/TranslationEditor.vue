<script setup lang="ts">
/* global document, Event, HTMLElement */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (TranslateDialog and TranslateMixin).
import { nextTick, reactive, ref, useId, useTemplateRef } from 'vue'
import type { DataRecordLike } from '../../../data/types'
import type { RpcObject, RpcValue } from '../../../protocol/codec'
import { iconUrl } from '../../../shell/assets'
import { sanitizeHtml } from '../../../security/html-sanitizer'
import { useFormContext } from '../context'
import { normalizeRichText } from './richtext'
import type { ScalarWidgetProps } from './common'

interface TranslationLanguage {
  readonly id: number
  readonly code: string
  readonly name: string
}

interface TranslationRow {
  value: string
  editing: boolean
  fuzzy: boolean
  loading: boolean
}

const props = defineProps<ScalarWidgetProps & { multiline?: boolean; html?: boolean }>()
const { controller, ports } = useFormContext()

const dialog = useTemplateRef('dialog')
const titleId = useId()
const open = ref(false)
const loading = ref(false)
const writing = ref(false)
const error = ref('')
const languages = ref<TranslationLanguage[]>([])
const rows = reactive<Record<number, TranslationRow>>({})
let loadEpoch = 0

function gettext(message: string): string {
  return ports.gettext?.(message) ?? message
}

function setHtmlEditor(element: unknown, languageId: number): void {
  if (!(element instanceof HTMLElement) || element.dataset.saoHtmlInitialized) return
  const value = rows[languageId]?.value ?? ''
  element.innerHTML = sanitizeHtml(value)
  element.dataset.saoHtmlInitialized = 'true'
}

function updateHtmlEditor(event: Event, languageId: number): void {
  rows[languageId].value = (event.target as HTMLElement).innerHTML
}

function asObject(value: RpcValue | undefined): RpcObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as RpcObject
    : {}
}

function fieldValue(result: RpcValue | undefined): string {
  const row = Array.isArray(result) ? asObject(result[0]) : {}
  const value = row[props.field.name]
  return value === null || value === undefined ? '' : String(value)
}

async function readLanguage(language: TranslationLanguage, fuzzy: boolean): Promise<string> {
  const result = await props.record.model.session.call({
    method: `model.${props.record.model.name}.read`,
    params: [[props.record.id], [props.field.name]],
    context: { language: language.code, ...(fuzzy ? { fuzzy_translation: true } : {}) },
  })
  return fieldValue(result)
}

async function loadRows(epoch: number): Promise<void> {
  await Promise.all(languages.value.map(async language => {
    const row = rows[language.id]
    if (!row) return
    try {
      const [value, fuzzyValue] = await Promise.all([
        readLanguage(language, false),
        readLanguage(language, true),
      ])
      if (epoch !== loadEpoch) return
      row.value = fuzzyValue
      row.fuzzy = value !== fuzzyValue
    } finally {
      if (epoch === loadEpoch) row.loading = false
    }
  }))
}

async function translate(): Promise<void> {
  error.value = ''
  if (props.record.id < 0 || props.record.modified) {
    error.value = gettext('You need to save the record before adding translations.')
    return
  }
  const epoch = ++loadEpoch
  loading.value = true
  try {
    const ids = await props.record.model.session.call({
      method: 'model.ir.lang.search',
      params: [[['translatable', '=', true]]],
      context: {},
    })
    if (!Array.isArray(ids) || ids.length === 0) {
      error.value = gettext('No other language available.')
      return
    }
    const result = await props.record.model.session.call({
      method: 'model.ir.lang.read',
      params: [ids, ['code', 'name']],
      context: {},
    })
    languages.value = (Array.isArray(result) ? result : []).map(item => {
      const row = asObject(item)
      return { id: Number(row.id), code: String(row.code ?? ''), name: String(row.name ?? '') }
    }).filter(language => language.id && language.code)
    for (const language of languages.value) {
      rows[language.id] = { value: '', editing: false, fuzzy: false, loading: true }
    }
    await loadRows(epoch)
    if (epoch !== loadEpoch) return
    if (props.record.modified) {
      error.value = gettext('You need to save the record before adding translations.')
      return
    }
    open.value = true
    await nextTick()
    try {
      dialog.value?.showModal?.()
    } catch {
      dialog.value?.setAttribute('open', '')
    }
    if (dialog.value && !dialog.value.open) dialog.value.setAttribute('open', '')
  } finally {
    loading.value = false
  }
}

function close(): void {
  loadEpoch += 1
  open.value = false
  try {
    dialog.value?.close?.()
  } catch {
    dialog.value?.removeAttribute('open')
  }
}

async function write(): Promise<void> {
  if (writing.value) return
  writing.value = true
  error.value = ''
  try {
    await Promise.all(languages.value.map(async language => {
      const row = rows[language.id]
      if (!row?.editing) return
      await props.record.model.session.call({
        method: `model.${props.record.model.name}.write`,
        params: [[props.record.id], { [props.field.name]: props.html ? normalizeRichText(sanitizeHtml(row.value), document.documentElement.dir === 'rtl') : row.value }],
        context: { language: language.code, fuzzy_translation: false },
      })
    }))
    const record = props.record as DataRecordLike & { cancel?: () => void }
    record.cancel?.()
    close()
    await controller.display()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : gettext('Error')
  } finally {
    writing.value = false
  }
}
</script>

<template>
  <button
    type="button"
    class="btn btn-link form-translate__button"
    :aria-label="gettext('Translate')"
    :title="gettext('Translate')"
    :disabled="state.readonly || loading"
    @click="void translate()"
  >
    <img
      class="icon"
      :src="iconUrl('tryton-translate')"
      alt=""
      aria-hidden="true"
    >
  </button>
  <span
    v-if="error && !open"
    class="form-translate__error"
    role="alert"
  >{{ error }}</span>
  <dialog
    v-if="open"
    ref="dialog"
    class="sao-dialog form-translate-dialog"
    :aria-labelledby="titleId"
    @close="open = false"
  >
    <h2 :id="titleId">
      {{ gettext('Translate') }}
    </h2>
    <form
      class="form-horizontal"
      @submit.prevent="void write()"
    >
      <div
        v-for="language in languages"
        :key="language.id"
        class="form-group form-translate-dialog__row"
      >
        <label :for="`${titleId}-${language.id}`">{{ language.name }}</label>
        <div class="input-group">
          <div
            v-if="html"
            :id="`${titleId}-${language.id}`"
            :ref="element => setHtmlEditor(element, language.id)"
            class="form-control form-translate__html"
            :name="field.name"
            :data-lang-id="language.id"
            :contenteditable="rows[language.id].editing"
            :aria-readonly="!rows[language.id].editing || undefined"
            role="textbox"
            aria-multiline="true"
            @input="updateHtmlEditor($event, language.id)"
          />
          <textarea
            v-else-if="multiline"
            :id="`${titleId}-${language.id}`"
            v-model="rows[language.id].value"
            class="form-control"
            :name="field.name"
            :data-lang-id="language.id"
            :readonly="!rows[language.id].editing"
          />
          <input
            v-else
            :id="`${titleId}-${language.id}`"
            v-model="rows[language.id].value"
            type="text"
            class="form-control"
            :name="field.name"
            :data-lang-id="language.id"
            :readonly="!rows[language.id].editing"
          >
          <span class="input-group-addon">
            <button
              type="button"
              class="btn btn-default"
              :class="{ active: rows[language.id].editing }"
              :disabled="state.readonly"
              @click="rows[language.id].editing = !rows[language.id].editing"
            >{{ gettext('Edit') }}</button>
            <span
              v-if="rows[language.id].fuzzy"
              class="label label-warning"
            >{{ gettext('Fuzzy') }}</span>
          </span>
        </div>
      </div>
      <p
        v-if="error"
        class="form-translate__error"
        role="alert"
      >
        {{ error }}
      </p>
      <div class="actions">
        <button
          class="btn btn-link"
          type="button"
          :title="gettext('Cancel')"
          @click="close"
        >
          {{ gettext('Cancel') }}
        </button>
        <button
          class="btn btn-primary"
          type="submit"
          :title="gettext('OK')"
          :disabled="writing"
        >
          {{ gettext('OK') }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.form-translate-dialog {
  inline-size: min(48rem, calc(100% - 2rem));
}

.form-translate-dialog__row {
  display: grid;
  grid-template-columns: minmax(7rem, 1fr) 4fr;
  align-items: start;
  gap: 0.5rem;
  margin-block-end: 0.75rem;
}

.form-translate-dialog textarea,
.form-translate-dialog .form-translate__html {
  min-block-size: 5rem;
}

.form-translate-dialog .form-translate__html {
  flex: 1 1 auto;
  overflow: auto;
  background: var(--sao-surface, #fff);
}

.input-group {
  display: flex;
  align-items: stretch;
}

.input-group > input,
.input-group > textarea,
.input-group > .form-translate__html {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.input-group-addon {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding-inline-start: 0.375rem;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}

.icon {
  inline-size: 1em;
  block-size: 1em;
}

.form-translate__error {
  color: var(--sao-danger, #e74842);
}
</style>
