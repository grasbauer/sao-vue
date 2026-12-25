<script setup lang="ts">
/* global HTMLElement, HTMLInputElement, HTMLSelectElement, document, File, Event, MouseEvent */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import SaoIcon from '../../shell/SaoIcon.vue'
import type { IconName } from '../../shell/assets'
import {
  richTextAlignmentCommands,
  richTextSelections,
  richTextStyleCommands,
} from '../../views/form/widgets/richtext'
import SaoInfoBar from '../../window/SaoInfoBar.vue'
import '../../window/window.css'
import type { EmailComposeController, EmailCompletion } from './controller'
import './email.css'

const props = withDefaults(defineProps<{
  controller: EmailComposeController
  locale?: Locale
}>(), { locale: () => english })
const emit = defineEmits<{ closed: [] }>()

const modal = useTemplateRef('modal')
const bodyElement = useTemplateRef('bodyElement')
const revision = ref(0)
const loading = ref(true)
const completions = ref<Record<'to' | 'cc' | 'bcc', EmailCompletion[]>>({ to: [], cc: [], bcc: [] })
const fileRows = ref<{ id: number; fileIndex?: number }[]>([{ id: 0 }])
const rtl = computed(() => props.controller.options.rtl ?? props.locale.direction === 'rtl')
const alignmentCommands = computed(() => richTextAlignmentCommands(rtl.value))
let nextFileRow = 1
let restoreFocus: HTMLElement | null = null

const unsubscribe = props.controller.subscribe(() => {
  revision.value += 1
  syncBody()
  if (props.controller.closed) void closeNative()
})

function syncBody(): void {
  const element = bodyElement.value
  if (element && element.innerHTML !== props.controller.body) {
    element.innerHTML = props.controller.body
  }
}

watch(bodyElement, syncBody)

function updateBody(): void {
  props.controller.setField('body', bodyElement.value?.innerHTML ?? '')
}

function richText(command: string, value?: string): void {
  const execCommand = document.execCommand.bind(document) as (
    commandId: string, showUI?: boolean, value?: unknown
  ) => boolean
  execCommand('styleWithCSS', false, false)
  execCommand(command, false, value)
  updateBody()
}

function applySelection(command: string, value: string | number, event: MouseEvent): void {
  richText(command, String(value))
  ;(event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open')
}

function applyColor(event: Event): void {
  richText('foreColor', (event.target as HTMLInputElement).value)
}

async function updateCompletion(field: 'to' | 'cc' | 'bcc', event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const text = input.value
  props.controller.setField(field, text)
  const atEnd = input.selectionStart === text.length
  const entries = await props.controller.completeEmail(text, atEnd)
  if (input.value === text && props.controller[field] === text) {
    completions.value = { ...completions.value, [field]: entries }
  }
}

function updateAttachments(event: Event): void {
  const selected = new Set(Array.from((event.target as HTMLSelectElement).selectedOptions)
    .map(option => Number(option.value)))
  for (const attachment of props.controller.attachments) {
    props.controller.toggleAttachment(attachment.id, selected.has(attachment.id))
  }
}

function updateFile(row: { id: number; fileIndex?: number }, event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] as File | undefined
  if (!file) return
  if (row.fileIndex === undefined) {
    props.controller.addFile(file)
    row.fileIndex = props.controller.files.length - 1
    fileRows.value = [...fileRows.value, { id: nextFileRow++ }]
  } else {
    props.controller.replaceFile(row.fileIndex, file)
  }
}

function removeFile(row: { id: number; fileIndex?: number }): void {
  if (row.fileIndex !== undefined) props.controller.removeFile(row.fileIndex)
  fileRows.value = fileRows.value.filter(item => item.id !== row.id)
  for (const item of fileRows.value) {
    if (item.fileIndex !== undefined && row.fileIndex !== undefined && item.fileIndex > row.fileIndex) {
      item.fileIndex -= 1
    }
  }
}

async function closeNative(): Promise<void> {
  await nextTick()
  if (modal.value?.open) modal.value.close()
}

function close(): void {
  props.controller.close()
}

async function submit(): Promise<void> {
  updateBody()
  await props.controller.send()
}

async function open(): Promise<void> {
  restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  await nextTick()
  if (!modal.value?.open) modal.value?.showModal()
  try {
    await props.controller.open()
    await nextTick()
    syncBody()
    if (!modal.value?.open) modal.value?.showModal()
  } finally {
    loading.value = false
  }
}

function restore(): void {
  const fallback = props.controller.options.focusOnClose?.()
  const target = fallback ?? (restoreFocus?.isConnected ? restoreFocus : null)
  restoreFocus = null
  target?.focus()
  emit('closed')
}

onMounted(open)
onBeforeUnmount(() => {
  unsubscribe()
  if (!props.controller.closed) props.controller.close()
})
</script>

<template>
  <dialog
    ref="modal"
    class="sao-dialog sao-window-dialog sao-email-dialog"
    :aria-label="controller.heading"
    @cancel.prevent="close"
    @close="restore"
  >
    <form
      :data-revision="revision"
      @submit.prevent="void submit()"
    >
      <h2>{{ controller.heading }}</h2>
      <SaoInfoBar
        :info-bar="controller.infoBar"
        :locale="locale"
      />

      <div class="sao-email-fields">
        <label
          v-for="field in (['to', 'cc', 'bcc'] as const)"
          :key="field"
          class="sao-dialog-field"
        >
          <span>{{ locale.gettext(field === 'to' ? 'To:' : field === 'cc' ? 'Cc:' : 'Bcc:') }}</span>
          <input
            class="sao-input"
            type="text"
            :name="field"
            :required="field === 'to'"
            :value="controller[field]"
            :list="`sao-email-${field}-completion`"
            @input="void updateCompletion(field, $event)"
          >
          <datalist :id="`sao-email-${field}-completion`">
            <option
              v-for="entry in completions[field]"
              :key="entry.value"
              :value="entry.value"
              :label="entry.label"
            >
              {{ entry.label }}
            </option>
          </datalist>
        </label>
        <label class="sao-dialog-field">
          <span>{{ locale.gettext('Subject:') }}</span>
          <input
            class="sao-input"
            type="text"
            name="subject"
            required
            :value="controller.subject"
            @input="controller.setField('subject', ($event.target as HTMLInputElement).value)"
          >
        </label>
      </div>

      <section class="sao-email-body-editor">
        <div
          class="sao-email-toolbar"
          role="toolbar"
          :aria-label="locale.gettext('Formatting')"
        >
          <div
            class="sao-email-toolbar-group"
            role="group"
          >
            <button
              v-for="spec in richTextStyleCommands"
              :key="spec.command"
              type="button"
              class="sao-button"
              :title="locale.gettext(spec.label)"
              :aria-label="locale.gettext(spec.label)"
              @mousedown.prevent
              @click="richText(spec.command)"
            >
              <SaoIcon :name="`tryton-format-${spec.icon}` as IconName" />
            </button>
          </div>
          <details
            v-for="selection in richTextSelections"
            :key="selection.command"
            class="sao-email-toolbar-dropdown"
            data-sao-dropdown="true"
          >
            <summary
              class="sao-button"
              @mousedown.prevent
            >
              {{ locale.gettext(selection.heading) }}
            </summary>
            <div
              class="sao-email-toolbar-menu"
              role="menu"
            >
              <button
                v-for="option in selection.options"
                :key="String(option)"
                type="button"
                role="menuitem"
                @mousedown.prevent
                @click="applySelection(selection.command, option, $event)"
              >
                {{ option }}
              </button>
            </div>
          </details>
          <div
            class="sao-email-toolbar-group"
            role="group"
          >
            <button
              v-for="spec in alignmentCommands"
              :key="spec.command"
              type="button"
              class="sao-button"
              :title="locale.gettext(spec.label)"
              :aria-label="locale.gettext(spec.label)"
              @mousedown.prevent
              @click="richText(spec.command)"
            >
              <SaoIcon :name="`tryton-format-${spec.icon}` as IconName" />
            </button>
          </div>
          <input
            class="sao-email-color"
            type="color"
            value="#000000"
            :aria-label="locale.gettext('Text color')"
            @mousedown.prevent
            @focusin="applyColor"
            @change="applyColor"
          >
        </div>
        <div
          ref="bodyElement"
          class="sao-email-body"
          contenteditable="true"
          spellcheck="true"
          :aria-label="locale.gettext('Body')"
          @input="updateBody"
        />
      </section>

      <div class="sao-email-columns">
        <section class="sao-email-column">
          <h3>{{ locale.gettext('Reports') }}</h3>
          <label
            v-for="report in controller.reports"
            :key="report.id"
            class="sao-dialog-checkbox"
          >
            <input
              type="checkbox"
              :checked="controller.selectedReports.has(report.id)"
              @change="controller.toggleReport(report.id, ($event.target as HTMLInputElement).checked)"
            >
            {{ locale.gettext(report.name || String(report.id)) }}
          </label>
          <p v-if="!controller.reports.length">
            {{ locale.gettext('No reports') }}
          </p>
        </section>
        <section class="sao-email-column">
          <h3>{{ locale.gettext('Attachments') }}</h3>
          <select
            class="sao-input sao-email-attachments"
            multiple
            @change="updateAttachments"
          >
            <option
              v-for="attachment in controller.attachments"
              :key="attachment.id"
              :value="attachment.id"
              :selected="controller.selectedAttachments.has(attachment.id)"
            >
              {{ attachment.name }}
            </option>
          </select>
        </section>
        <section class="sao-email-column">
          <h3>{{ locale.gettext('Files') }}</h3>
          <div
            v-for="row in fileRows"
            :key="row.id"
            class="sao-email-file"
          >
            <input
              type="file"
              @change="updateFile(row, $event)"
              @cancel="$event.stopPropagation()"
            >
            <button
              v-if="row.fileIndex !== undefined"
              type="button"
              class="sao-button sao-button--link"
              :aria-label="locale.gettext('Remove File')"
              @click="removeFile(row)"
            >
              ×
            </button>
          </div>
        </section>
      </div>

      <div class="sao-dialog-actions">
        <button
          class="sao-button sao-button--link"
          type="button"
          :disabled="controller.busy"
          @click="close"
        >
          <SaoIcon name="tryton-cancel" />
          {{ locale.gettext('Cancel') }}
        </button>
        <button
          class="sao-button sao-button--primary"
          type="submit"
          :disabled="controller.busy || loading"
        >
          <SaoIcon name="tryton-send" />
          {{ locale.gettext('Send') }}
        </button>
      </div>
    </form>
  </dialog>
</template>
