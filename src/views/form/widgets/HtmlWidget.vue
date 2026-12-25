<script setup lang="ts">
/* global HTMLDialogElement, MouseEvent, window */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.HTML).
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { iconUrl } from '../../../shell/assets'
import { useFormContext } from '../context'
import type { ScalarWidgetProps } from './common'

interface TranslationLanguage {
  readonly id: number
  readonly code: string
  readonly name: string
}

const props = defineProps<ScalarWidgetProps>()
const { ports } = useFormContext()

const dialogRef = useTemplateRef<HTMLDialogElement>('dialogRef')
const languages = ref<TranslationLanguage[]>([])
const selecting = ref(false)
const error = ref('')

const translatable = computed(() => Boolean(props.field.attributes.translate))
const label = computed(() => String(props.field.attributes.string ?? ''))

function gettext(message: string): string {
  return ports.gettext?.(message) ?? message
}

function database(): string {
  const session = props.record.model.session as typeof props.record.model.session & {
    database?: string
    current?: { database?: string }
  }
  return session.database ?? session.current?.database ?? ''
}

function language(): string {
  const contextLanguage = props.record.model.session.context.language
  if (typeof contextLanguage === 'string' && contextLanguage) return contextLanguage
  const recordLanguage = props.record.getContext().language
  return typeof recordLanguage === 'string' && recordLanguage ? recordLanguage : 'en'
}

function uri(selectedLanguage?: string): string {
  if (!props.record || props.record.id < 0) return ''
  const base = `${database()}/r/base/html/${props.record.model.name}/${props.record.id}/${props.field.name}`
  return `${base}?language=${encodeURIComponent(selectedLanguage || language())}&title=${encodeURIComponent('Tryton')}`
}

const href = computed(() => translatable.value ? undefined : uri())

async function chooseTranslation(event: MouseEvent): Promise<void> {
  if (!translatable.value) return
  event.preventDefault()
  error.value = ''
  try {
    const ids = await props.record.model.session.call({
      method: 'model.ir.lang.search',
      params: [[['translatable', '=', true]]],
      context: {},
    })
    if (!Array.isArray(ids) || !ids.length) {
      error.value = gettext('No other language available.')
      return
    }
    const result = await props.record.model.session.call({
      method: 'model.ir.lang.read',
      params: [ids, ['code', 'name']],
      context: {},
    })
    languages.value = (Array.isArray(result) ? result : []).map(item => {
      const row = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {}
      return { id: Number(row.id), code: String(row.code ?? ''), name: String(row.name ?? '') }
    }).filter(item => item.id && item.code)
    selecting.value = true
    await nextTick()
    try {
      dialogRef.value?.showModal?.()
    } catch {
      dialogRef.value?.setAttribute('open', '')
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : gettext('Error')
  }
}

function close(): void {
  selecting.value = false
  try {
    dialogRef.value?.close?.()
  } catch {
    dialogRef.value?.removeAttribute('open')
  }
}

function openLanguage(code: string): void {
  const target = uri(code)
  close()
  if (target) window.open(target, '_blank', 'noreferrer,noopener')
}
</script>

<template>
  <div class="form-html">
    <a
      v-show="!state.readonly"
      class="btn btn-link form-html__link"
      :href="href"
      target="_blank"
      rel="noreferrer noopener"
      @click="void chooseTranslation($event)"
    >
      <img
        v-if="translatable"
        class="icon"
        :src="iconUrl('tryton-translate')"
        alt=""
        aria-hidden="true"
      >
      {{ label }}
    </a>
    <span
      v-if="error"
      class="form-html__error"
      role="alert"
    >{{ error }}</span>
    <dialog
      v-if="selecting"
      ref="dialogRef"
      class="sao-dialog form-html__dialog"
      @close="selecting = false"
    >
      <h2>{{ gettext('Choose a language') }}</h2>
      <div class="form-html__languages">
        <button
          v-for="item in languages"
          :key="item.id"
          type="button"
          class="btn btn-default"
          @click="openLanguage(item.code)"
        >
          {{ item.name }}
        </button>
      </div>
      <div class="actions">
        <button
          type="button"
          class="btn btn-link"
          @click="close"
        >
          {{ gettext('Cancel') }}
        </button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.form-html__languages {
  display: grid;
  gap: 0.375rem;
  margin-block: 0.75rem;
}

.actions {
  display: flex;
  justify-content: flex-end;
}

.form-html__error {
  color: var(--sao-danger, #e74842);
}

.icon {
  inline-size: 1em;
  block-size: 1em;
  margin-inline-end: 0.25rem;
}
</style>
