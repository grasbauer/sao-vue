<script setup lang="ts">
/* global document, Event, HTMLElement, window */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.RichText).
import { computed, onMounted, useTemplateRef, watch } from 'vue'
import { sanitizeHtml } from '../../../security/html-sanitizer'
import { useFormContext } from '../context'
import { bc47, scalarField } from './common'
import type { ScalarWidgetProps } from './common'
import { normalizeRichText } from './richtext'
import RichTextToolbar from './RichTextToolbar.vue'
import TranslationEditor from './TranslationEditor.vue'

const props = defineProps<ScalarWidgetProps>()
const { controller, ports } = useFormContext()

const editorRef = useTemplateRef<HTMLElement>('editorRef')
const rootRef = useTemplateRef<HTMLElement>('rootRef')

const adapter = computed(() => scalarField(props.record, props.field))
const rtl = computed(() => document.documentElement.dir === 'rtl')
const translatable = computed(() => Boolean(props.field.attributes.translate))
const toolbar = computed(() => Number.parseInt(String(props.field.attributes.toolbar ?? '1'), 10) !== 0)

function gettext(message: string): string {
  return ports.gettext?.(message) ?? message
}

const clientValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  const value = adapter.value?.getClient(props.record)
  return value === null || value === undefined ? '' : String(value)
})

const spellLanguage = computed(() => {
  void controller.revision
  const spell = props.field.attributes.spell
  if (!spell) return undefined
  const evaluated = props.record.exprEval(spell)
  return typeof evaluated === 'string' && evaluated ? bc47(evaluated) : undefined
})

function normalizedMarkup(content: string | null | undefined): string {
  return normalizeRichText(sanitizeHtml(content || ''), rtl.value)
}

function syncEditor(): void {
  const editor = editorRef.value
  if (!editor) return
  const html = sanitizeHtml(clientValue.value)
  if (editor.innerHTML !== html) editor.innerHTML = html
}

onMounted(syncEditor)
watch(clientValue, () => syncEditor(), { flush: 'post' })

function editorHtml(): string {
  return editorRef.value?.innerHTML ?? ''
}

function getValue(): string {
  return normalizedMarkup(editorHtml())
}

async function commit(): Promise<void> {
  if (!adapter.value || props.state.readonly) return
  const value = getValue()
  const previousValue = adapter.value.getClient(props.record)
  const previousText = previousValue === null || previousValue === undefined ? '' : String(previousValue)
  const unchanged = value === normalizedMarkup(previousText)
  await adapter.value.setClient(props.record, unchanged ? previousValue : value)
}

function modified(): boolean {
  if (!adapter.value) return false
  return normalizedMarkup(clientValue.value) !== getValue()
}

function focusout(): void {
  window.setTimeout(() => {
    const root = rootRef.value
    if (root && !root.contains(document.activeElement)) void commit()
  }, 0)
}

function selectionInEditor(): boolean {
  const editor = editorRef.value
  const selection = window.getSelection()
  if (!editor || !selection || selection.rangeCount === 0) return false
  return Boolean(
    selection.anchorNode && editor.contains(selection.anchorNode)
    && selection.focusNode && editor.contains(selection.focusNode),
  )
}

function applyCommand(command: string, value?: string): void {
  if (props.state.readonly || !selectionInEditor()) return
  const execCommand = document.execCommand.bind(document) as (
    commandId: string, showUI?: boolean, value?: unknown
  ) => boolean
  execCommand('styleWithCSS', false, false)
  execCommand(command, false, value)
  editorRef.value?.dispatchEvent(new Event('input', { bubbles: true }))
}

defineExpose({ commit, modified })
</script>

<template>
  <div
    ref="rootRef"
    class="form-richtext panel panel-default"
    @focusout="focusout"
  >
    <div
      v-if="toolbar"
      class="panel-heading form-richtext__heading"
    >
      <RichTextToolbar
        variant="form"
        :rtl="rtl"
        :readonly="state.readonly"
        :gettext="gettext"
        @command="applyCommand"
      />
    </div>
    <div class="panel-body form-richtext__body">
      <div class="input-group">
        <div
          :id="controlId"
          ref="editorRef"
          class="richtext mousetrap form-richtext__editor"
          :contenteditable="!state.readonly"
          :name="field.name"
          :lang="spellLanguage"
          :spellcheck="spellLanguage ? 'true' : undefined"
          :aria-labelledby="labelId"
          :aria-invalid="state.invalid || undefined"
          :aria-readonly="state.readonly || undefined"
          :accesskey="accesskey"
          role="textbox"
          aria-multiline="true"
          tabindex="0"
        />
        <TranslationEditor
          v-if="translatable"
          v-bind="props"
          multiline
          html
        />
      </div>
    </div>
  </div>
</template>
