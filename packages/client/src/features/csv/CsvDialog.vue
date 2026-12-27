<script setup lang="ts">
/* global HTMLElement, document, File, MouseEvent, KeyboardEvent, Event, HTMLInputElement */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import SaoInfoBar from '../../window/SaoInfoBar.vue'
import '../../window/window.css'
import CsvFieldList from './CsvFieldList.vue'
import { CsvExportController, CsvImportController } from './controller'
import type { ExportFieldNode, ImportFieldNode } from './model'
import './csv.css'

const props = withDefaults(defineProps<{
  controller: CsvImportController | CsvExportController
  locale?: Locale
}>(), {
  locale: () => english,
})
const emit = defineEmits<{ closed: [] }>()

type CsvNode = ImportFieldNode | ExportFieldNode

const modal = useTemplateRef('modal')
const revision = ref(0)
const loading = ref(true)
const file = shallowRef<File>()
const availableSelection = ref<readonly string[]>([])
const chosenSelection = ref<readonly string[]>([])
const expandedKeys = ref<readonly string[]>([])
const draggedIndex = ref<number>()
let restoreFocus: HTMLElement | null = null

const isImport = computed(() => props.controller instanceof CsvImportController)
const importController = computed(() => isImport.value ? props.controller as CsvImportController : undefined)
const exportController = computed(() => !isImport.value ? props.controller as CsvExportController : undefined)
const title = computed(() => {
  void revision.value
  return props.controller.title
})
const rootFields = computed(() => {
  void revision.value
  return props.controller.rootFields
})
const selectedFields = computed(() => {
  void revision.value
  return [...props.controller.selectedFields]
})
const busy = computed(() => {
  void revision.value
  return props.controller.busy || loading.value
})
const exportUrl = computed(() => {
  void revision.value
  return exportController.value?.exportUrl()
})

const unsubscribe = props.controller.subscribe(() => {
  revision.value += 1
  if (props.controller.closed) void closeNative()
})

function keyOf(node: CsvNode): string {
  return 'field' in node ? node.field : node.path
}

function selectAvailable(node: CsvNode, event: MouseEvent | KeyboardEvent): void {
  const key = keyOf(node)
  const current = new Set(availableSelection.value)
  if ((event.ctrlKey || event.metaKey) && 'ctrlKey' in event) {
    if (current.has(key)) current.delete(key)
    else current.add(key)
  } else {
    current.clear()
    current.add(key)
  }
  availableSelection.value = [...current]
}

function selectChosen(path: string, event: MouseEvent | KeyboardEvent): void {
  const current = new Set(chosenSelection.value)
  if ((event.ctrlKey || event.metaKey) && 'ctrlKey' in event) {
    if (current.has(path)) current.delete(path)
    else current.add(path)
  } else {
    current.clear()
    current.add(path)
  }
  chosenSelection.value = [...current]
}

function addSelected(): void {
  for (const key of availableSelection.value) {
    const node = props.controller.fieldsIndex[key]
    if (!node) continue
    props.controller.addSelected(key, 'field' in node ? node.name : node.longString)
  }
}

function removeSelected(): void {
  props.controller.removeSelected(chosenSelection.value)
  chosenSelection.value = []
}

function clearSelected(): void {
  props.controller.clearSelected()
  chosenSelection.value = []
}

function expand(node: CsvNode): void {
  const key = keyOf(node)
  if (expandedKeys.value.includes(key)) {
    expandedKeys.value = expandedKeys.value.filter(item => item !== key)
    return
  }
  expandedKeys.value = [...expandedKeys.value, key]
  if (importController.value) void importController.value.expand(node as ImportFieldNode)
  else void exportController.value?.expand(node as ExportFieldNode)
}

function updateFile(event: Event): void {
  file.value = (event.target as HTMLInputElement).files?.[0]
}

function autodetect(): void {
  void importController.value?.autodetect(file.value)
}

function moveSelected(target: number): void {
  const source = draggedIndex.value
  if (source === undefined) return
  props.controller.moveSelected(source, target)
  draggedIndex.value = undefined
}

function removeFocused(path: string): void {
  props.controller.removeSelected(
    chosenSelection.value.includes(path) ? chosenSelection.value : [path])
  chosenSelection.value = []
}

async function closeNative(): Promise<void> {
  await nextTick()
  if (modal.value?.open) modal.value.close()
}

function close(): void {
  props.controller.close()
}

async function submit(): Promise<void> {
  if (busy.value) return
  if (importController.value) {
    const count = await importController.value.importFile(file.value)
    if (count !== undefined) close()
  } else {
    await exportController.value?.exportCsv()
  }
}

async function open(): Promise<void> {
  restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  await nextTick()
  if (!modal.value?.open) modal.value?.showModal()
  try {
    await props.controller.open()
    await nextTick()
    if (!modal.value?.open) modal.value?.showModal()
    const selector = importController.value
      ? 'input[type=file]'
      : '.sao-csv-template-list button'
    modal.value?.querySelector<HTMLElement>(selector)?.focus()
  } catch (error) {
    props.controller.infoBar.add(error instanceof Error ? error.message : String(error), 'danger')
  } finally {
    loading.value = false
  }
}

function restore(): void {
  const target = restoreFocus
  restoreFocus = null
  if (target?.isConnected) target.focus()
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
    class="sao-dialog sao-window-dialog sao-csv-dialog"
    :aria-label="title"
    @cancel.prevent="close"
    @close="restore"
  >
    <form
      novalidate
      @submit.prevent="void submit()"
    >
      <h2>{{ title }}</h2>
      <SaoInfoBar
        :info-bar="controller.infoBar"
        :locale="locale"
      />

      <div class="sao-csv-columns">
        <section
          class="sao-csv-panel"
          :aria-label="locale.gettext('All Fields')"
        >
          <h3>{{ locale.gettext('All Fields') }}</h3>
          <div class="sao-csv-panel__body">
            <CsvFieldList
              :key="revision"
              :nodes="rootFields"
              :selected="availableSelection"
              :expanded="expandedKeys"
              :locale="locale"
              @select="selectAvailable"
              @expand="expand"
            />
          </div>
        </section>

        <div class="sao-csv-actions">
          <button
            class="sao-button"
            type="button"
            :disabled="!availableSelection.length"
            @click="addSelected"
          >
            {{ locale.gettext('Add') }}
          </button>
          <button
            class="sao-button"
            type="button"
            :disabled="!chosenSelection.length"
            @click="removeSelected"
          >
            {{ locale.gettext('Remove') }}
          </button>
          <button
            class="sao-button"
            type="button"
            :disabled="!selectedFields.length"
            @click="clearSelected"
          >
            {{ locale.gettext('Clear') }}
          </button>
          <button
            v-if="importController"
            class="sao-button"
            type="button"
            @click="autodetect"
          >
            {{ locale.gettext('Auto-Detect') }}
          </button>
          <template v-if="exportController">
            <button
              class="sao-button"
              type="button"
              :disabled="!selectedFields.length"
              @click="void exportController.saveTemplate()"
            >
              {{ locale.gettext('Save Export') }}
            </button>
            <a
              v-if="exportUrl"
              class="sao-button"
              target="_blank"
              rel="noreferrer noopener"
              :href="exportUrl"
            >{{ locale.gettext('URL Export') }}</a>
            <button
              class="sao-button"
              type="button"
              :disabled="exportController.selectedTemplate === null"
              @click="void exportController.deleteTemplate()"
            >
              {{ locale.gettext('Delete Export') }}
            </button>
            <section
              class="sao-csv-panel sao-csv-panel--templates"
              :aria-label="locale.gettext('Predefined Exports')"
            >
              <h3>{{ locale.gettext('Predefined Exports') }}</h3>
              <ul class="sao-csv-template-list">
                <li
                  v-for="template in exportController.predefinedExports"
                  :key="template.id"
                >
                  <button
                    type="button"
                    :class="{ 'sao-csv-field--selected': exportController.selectedTemplate === template.id }"
                    @click="void exportController.selectTemplate(
                      exportController.selectedTemplate === template.id ? null : template.id)"
                  >
                    {{ template.name }}
                  </button>
                </li>
              </ul>
            </section>
          </template>
        </div>

        <section
          class="sao-csv-panel"
          :aria-label="locale.gettext('Fields Selected')"
        >
          <h3>{{ locale.gettext('Fields Selected') }}</h3>
          <ul class="sao-csv-panel__body sao-csv-selected-list">
            <li
              v-for="(field, index) in selectedFields"
              :key="field.path"
              class="sao-csv-field"
              :class="{ 'sao-csv-field--selected': chosenSelection.includes(field.path) }"
              draggable="true"
              tabindex="0"
              @click="selectChosen(field.path, $event)"
              @keydown.space.prevent="selectChosen(field.path, $event)"
              @keydown.enter.prevent="selectChosen(field.path, $event)"
              @keydown.delete.prevent="removeFocused(field.path)"
              @dragstart="draggedIndex = index"
              @dragover.prevent
              @drop.prevent="moveSelected(index)"
            >
              <span class="sao-csv-field__drag">⋮⋮</span>
              <span>{{ field.label }}</span>
            </li>
          </ul>
        </section>
      </div>

      <div class="sao-csv-chooser">
        <template v-if="importController">
          <label class="sao-dialog-field">
            <span>{{ locale.gettext('File to Import') }}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              @change="updateFile"
            >
          </label>
        </template>
        <template v-else-if="exportController">
          <label class="sao-dialog-field">
            <span>{{ locale.gettext('Export:') }}</span>
            <select
              class="sao-input"
              :value="exportController.recordsScope"
              @change="exportController.setRecordsScope(($event.target as HTMLSelectElement).value as 'selected' | 'listed')"
            >
              <option value="selected">
                {{ locale.gettext('Selected Records') }}
              </option>
              <option value="listed">
                {{ locale.gettext('Listed Records') }}
              </option>
            </select>
          </label>
          <label
            v-if="exportController.recordsScope === 'listed' && !exportController.screenIsTree"
            class="sao-dialog-checkbox"
          >
            <input
              type="checkbox"
              :checked="exportController.ignoreSearchLimit"
              @change="exportController.setIgnoreSearchLimit(($event.target as HTMLInputElement).checked)"
            >
            {{ locale.gettext('Ignore search limit') }}
          </label>
        </template>
      </div>

      <details class="sao-csv-parameters">
        <summary>{{ locale.gettext('CSV Parameters') }}</summary>
        <label class="sao-dialog-field">
          <span>{{ locale.gettext('Delimiter:') }}</span>
          <input
            class="sao-input"
            type="text"
            size="1"
            maxlength="1"
            :value="controller.dialect.delimiter"
            @change="controller.setDialect({ delimiter: ($event.target as HTMLInputElement).value })"
          >
        </label>
        <label class="sao-dialog-field">
          <span>{{ locale.gettext('Quote Char:') }}</span>
          <input
            class="sao-input"
            type="text"
            size="1"
            maxlength="1"
            :value="controller.dialect.quoteChar"
            @change="controller.setDialect({ quoteChar: ($event.target as HTMLInputElement).value })"
          >
        </label>
        <template v-if="importController">
          <label class="sao-dialog-field">
            <span>{{ locale.gettext('Encoding:') }}</span>
            <select
              class="sao-input"
              :value="controller.dialect.encoding"
              @change="controller.setDialect({ encoding: ($event.target as HTMLSelectElement).value })"
            >
              <option
                v-for="encoding in controller.encodings"
                :key="encoding"
                :value="encoding"
              >{{ encoding }}</option>
            </select>
          </label>
          <label class="sao-dialog-field">
            <span>{{ locale.gettext('Lines to Skip:') }}</span>
            <input
              class="sao-input"
              type="number"
              min="0"
              step="1"
              :value="importController.linesToSkip"
              @change="importController.setLinesToSkip(Number(($event.target as HTMLInputElement).value))"
            >
          </label>
        </template>
        <template v-else-if="exportController">
          <label class="sao-dialog-checkbox">
            <input
              type="checkbox"
              :checked="exportController.useLocaleFormat"
              @change="exportController.setLocaleFormat(($event.target as HTMLInputElement).checked)"
            >
            {{ locale.gettext('Use locale format') }}
          </label>
          <label class="sao-dialog-checkbox">
            <input
              type="checkbox"
              :checked="exportController.addFieldNames"
              @change="exportController.setAddFieldNames(($event.target as HTMLInputElement).checked)"
            >
            {{ locale.gettext('Add Field Names') }}
          </label>
        </template>
      </details>

      <div class="sao-dialog-actions">
        <button
          class="sao-button"
          data-variant="link"
          type="button"
          @click="close"
        >
          {{ locale.gettext(isImport ? 'Cancel' : 'Close') }}
        </button>
        <button
          class="sao-button"
          data-variant="primary"
          type="submit"
          :disabled="busy"
        >
          {{ locale.gettext(isImport ? 'Import' : 'Save As...') }}
        </button>
      </div>
    </form>
  </dialog>
</template>
