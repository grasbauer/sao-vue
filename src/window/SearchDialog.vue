<script setup lang="ts">
/* global HTMLElement, document */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { DataRecord } from '../data'
import { applicationError } from './common'
import type { SearchWindowController } from './search'
import DialogHeader from './DialogHeader.vue'
import SaoIcon from '../shell/SaoIcon.vue'
import './window.css'

const props = withDefaults(defineProps<{
  controller: SearchWindowController
  locale?: Locale
  canCreate?: boolean
}>(), {
  locale: () => english,
  canCreate: true,
})
const emit = defineEmits<{
  closed: [controller: SearchWindowController]
  error: [error: unknown]
}>()

const modal = useTemplateRef('modal')
const entry = useTemplateRef('entry')
const text = ref('')
const loading = ref(true)
const errorText = ref('')
const revision = ref(0)
const selected = ref<readonly number[]>([])
let restoreFocus: HTMLElement | null = null

const screen = props.controller.screen
const records = computed(() => {
  void revision.value
  return screen.records
})
const selectionMultiple = computed(() => props.controller.selectionMultiple)
const selectedRecords = computed(() => records.value.filter(record => selected.value.includes(record.id)))
const page = computed(() => {
  void revision.value
  return screen.page
})
const range = computed(() => {
  const { ids, offset, count } = page.value
  if (!ids.length) return props.locale.gettext('0 of 0')
  const format = new Intl.NumberFormat(props.locale.language)
  return props.locale.gettext('%1–%2 of %3', format.format(offset + 1),
    format.format(offset + ids.length), format.format(count))
})

const unsubscribeScreen = screen.subscribe(() => {
  revision.value += 1
})
const unsubscribeController = props.controller.subscribe(() => {
  revision.value += 1
  if (props.controller.destroyed) void closeDialog()
})

function failed(error: unknown): void {
  errorText.value = applicationError(error, props.locale).title
  emit('error', error)
}

async function loadNames(): Promise<void> {
  const missing = screen.records.filter(record => typeof record.values.rec_name !== 'string')
  if (!missing.length) return
  const rows = await screen.model.read(missing.map(record => record.id), ['rec_name'], screen.context)
  for (const row of rows) {
    const record = screen.group.get(Number(row.id))
    if (record) await record.set(row, false, false)
  }
}

async function refresh(value = text.value): Promise<void> {
  loading.value = true
  errorText.value = ''
  try {
    await props.controller.find(value)
    await loadNames()
    selected.value = !selectionMultiple.value && screen.records.length ? [screen.records[0].id] : []
    revision.value += 1
  } catch (error) {
    failed(error)
  } finally {
    loading.value = false
  }
}

async function goPage(direction: 'next' | 'previous'): Promise<void> {
  loading.value = true
  errorText.value = ''
  try {
    await screen.search({ page: direction, text: text.value })
    await loadNames()
    if (!selectionMultiple.value && !screen.records.some(record => selected.value.includes(record.id))) {
      selected.value = screen.records.length ? [screen.records[0].id] : []
    }
    revision.value += 1
  } catch (error) {
    failed(error)
  } finally {
    loading.value = false
  }
}

async function closeDialog(): Promise<void> {
  await nextTick()
  if (modal.value?.open) modal.value.close()
}

async function openDialog(): Promise<void> {
  restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  await nextTick()
  if (!modal.value?.open) modal.value?.showModal()
  try {
    await props.controller.open()
    await loadNames()
    if (!selectionMultiple.value && screen.records.length) selected.value = [screen.records[0].id]
    await nextTick()
    if (!modal.value?.open) modal.value?.showModal()
    await nextTick()
    entry.value?.focus()
  } catch (error) {
    failed(error)
  } finally {
    loading.value = false
  }
}

function choose(record: DataRecord): void {
  if (selectionMultiple.value) {
    selected.value = selected.value.includes(record.id)
      ? selected.value.filter(id => id !== record.id)
      : [...selected.value, record.id]
  } else {
    selected.value = [record.id]
  }
}

function submit(): void {
  void props.controller.response('RESPONSE_OK', selectedRecords.value, text.value)
}

function cancel(): void {
  void props.controller.response('RESPONSE_CANCEL', selectedRecords.value, text.value)
}

function create(): void {
  void props.controller.response('RESPONSE_ACCEPT', selectedRecords.value, text.value)
}

function restore(): void {
  const target = restoreFocus
  restoreFocus = null
  if (target?.isConnected) target.focus()
  emit('closed', props.controller)
}

onMounted(openDialog)
onBeforeUnmount(() => {
  unsubscribeScreen()
  unsubscribeController()
  if (!props.controller.destroyed) props.controller.destroy()
})
</script>

<template>
  <dialog
    ref="modal"
    class="sao-dialog sao-window-dialog sao-window-search"
    :aria-label="controller.dialogTitle"
    @cancel.prevent="cancel"
    @close="restore"
  >
    <form
      class="sao-window-search__content"
      @submit.prevent.stop="submit"
    >
      <DialogHeader
        :title="controller.dialogTitle"
        :breadcrumb="controller.breadcrumbText"
        :escape-label="locale.gettext('Esc')"
      />
      <div class="sao-window-search__toolbar">
        <input
          ref="entry"
          v-model="text"
          class="sao-input"
          type="search"
          dir="auto"
          autocomplete="off"
          :aria-label="locale.gettext('Search')"
          :placeholder="locale.gettext('Search records…')"
          :readonly="loading"
        >
        <button
          class="sao-button"
          type="button"
          :disabled="loading"
          @click="void refresh()"
        >
          {{ locale.gettext('Find') }}
        </button>
      </div>

      <div class="sao-window-search__results">
        <p v-if="loading">
          {{ locale.gettext('Loading') }}
        </p>
        <p
          v-else-if="errorText"
          class="sao-alert sao-alert--danger"
          role="alert"
        >
          {{ errorText }}
        </p>
        <table
          v-else
          class="sao-record-table"
        >
          <thead>
            <tr>
              <th
                v-if="selectionMultiple"
                scope="col"
                :aria-label="locale.gettext('Selection')"
              />
              <th scope="col">
                {{ locale.gettext('Name') }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="record in records"
              :key="record.id"
              :aria-selected="selected.includes(record.id)"
              :class="{ 'sao-record-table--selected': selected.includes(record.id) }"
              tabindex="0"
              @click="choose(record)"
              @dblclick="props.controller.activate(selectedRecords)"
              @keydown.enter.prevent="choose(record)"
            >
              <td v-if="selectionMultiple">
                <input
                  type="checkbox"
                  :checked="selected.includes(record.id)"
                  :aria-label="String(record.values.rec_name ?? record.id)"
                  tabindex="-1"
                  @click.stop="choose(record)"
                >
              </td>
              <td>{{ String(record.values.rec_name ?? record.id) }}</td>
            </tr>
            <tr v-if="!records.length">
              <td :colspan="selectionMultiple ? 2 : 1">
                {{ locale.gettext('No records found') }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div
        v-if="page.hasPrevious || page.hasNext"
        class="sao-window-search__pager"
      >
        <span role="status">{{ range }}</span>
        <button
          class="sao-button sao-button--icon"
          type="button"
          :disabled="loading || !page.hasPrevious"
          :title="locale.gettext('Previous')"
          :aria-label="locale.gettext('Previous')"
          @click="void goPage('previous')"
        >
          <SaoIcon name="tryton-back" />
        </button>
        <button
          class="sao-button sao-button--icon"
          type="button"
          :disabled="loading || !page.hasNext"
          :title="locale.gettext('Next')"
          :aria-label="locale.gettext('Next')"
          @click="void goPage('next')"
        >
          <SaoIcon name="tryton-forward" />
        </button>
      </div>

      <div class="sao-dialog-actions">
        <button
          v-if="controller.allowNew && canCreate"
          class="sao-button sao-window-search__new"
          type="button"
          @click="create"
        >
          {{ locale.gettext('New') }}
        </button>
        <button
          class="sao-button sao-button--link"
          type="button"
          @click="cancel"
        >
          {{ locale.gettext('Cancel') }}
        </button>
        <button
          class="sao-button sao-button--primary"
          type="submit"
          :disabled="loading"
        >
          {{ controller.actionLabel }}
        </button>
      </div>
    </form>
  </dialog>
</template>
