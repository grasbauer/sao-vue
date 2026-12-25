<script setup lang="ts">
/* global document, Event, HTMLElement, HTMLInputElement, MouseEvent, window */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.RichText).
import { computed, onMounted, useTemplateRef, watch } from 'vue'
import { sanitizeHtml } from '../../../security/html-sanitizer'
import { iconUrl } from '../../../shell/assets'
import type { IconName } from '../../../shell/assets'
import { useFormContext } from '../context'
import { bc47, scalarField } from './common'
import type { ScalarWidgetProps } from './common'
import {
  normalizeRichText,
  richTextAlignmentCommands,
  richTextSelections,
  richTextStyleCommands,
} from './richtext'
import TranslationEditor from './TranslationEditor.vue'

const props = defineProps<ScalarWidgetProps>()
const { controller, ports } = useFormContext()

const editorRef = useTemplateRef<HTMLElement>('editorRef')
const rootRef = useTemplateRef<HTMLElement>('rootRef')

const adapter = computed(() => scalarField(props.record, props.field))
const rtl = computed(() => document.documentElement.dir === 'rtl')
const alignmentCommands = computed(() => richTextAlignmentCommands(rtl.value))
const translatable = computed(() => Boolean(props.field.attributes.translate))
const toolbar = computed(() => Number.parseInt(String(props.field.attributes.toolbar ?? '1'), 10) !== 0)

function gettext(message: string): string {
  return ports.gettext?.(message) ?? message
}

function icon(name: string): string | undefined {
  return iconUrl(`tryton-format-${name}` as IconName)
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

function toggleDropdown(event: MouseEvent): void {
  if (props.state.readonly) event.preventDefault()
}

function applySelection(command: string, value: string | number, event: MouseEvent): void {
  applyCommand(command, String(value))
  ;(event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open')
}

function applyColor(event: Event): void {
  applyCommand('foreColor', (event.target as HTMLInputElement).value)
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
      <div
        class="btn-toolbar form-richtext__toolbar"
        role="toolbar"
      >
        <div
          class="btn-group"
          role="group"
        >
          <button
            v-for="spec in richTextStyleCommands"
            :key="spec.command"
            type="button"
            class="btn btn-default"
            :title="gettext(spec.label)"
            :aria-label="gettext(spec.label)"
            :disabled="state.readonly"
            @mousedown.prevent
            @click="applyCommand(spec.command)"
          >
            <img
              class="icon"
              :src="icon(spec.icon)"
              alt=""
              aria-hidden="true"
            >
          </button>
        </div>
        <details
          v-for="selection in richTextSelections"
          :key="selection.command"
          class="btn-group form-richtext__dropdown"
          data-sao-dropdown="true"
        >
          <summary
            class="btn btn-default dropdown-toggle"
            :aria-disabled="state.readonly || undefined"
            @mousedown.prevent
            @click="toggleDropdown"
          >
            {{ gettext(selection.heading) }}
            <span class="caret" />
          </summary>
          <div
            class="dropdown-menu form-richtext__menu"
            role="menu"
          >
            <button
              v-for="option in selection.options"
              :key="String(option)"
              type="button"
              role="menuitem"
              :disabled="state.readonly"
              @mousedown.prevent
              @click="applySelection(selection.command, option, $event)"
            >
              {{ option }}
            </button>
          </div>
        </details>
        <div
          class="btn-group"
          role="group"
        >
          <button
            v-for="spec in alignmentCommands"
            :key="spec.command"
            type="button"
            class="btn btn-default"
            :title="gettext(spec.label)"
            :aria-label="gettext(spec.label)"
            :disabled="state.readonly"
            @mousedown.prevent
            @click="applyCommand(spec.command)"
          >
            <img
              class="icon"
              :src="icon(spec.icon)"
              alt=""
              aria-hidden="true"
            >
          </button>
        </div>
        <input
          class="btn btn-default form-richtext__color"
          type="color"
          value="#000000"
          :disabled="state.readonly"
          :aria-label="gettext('Text color')"
          @mousedown.prevent
          @focusin="applyColor"
          @change="applyColor"
        >
      </div>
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
