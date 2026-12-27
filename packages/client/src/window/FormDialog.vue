<script setup lang="ts">
/* global HTMLElement, document */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watchEffect } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import { SaoForm, FormViewController } from '../views/form'
import type { TreeViewController } from '../views/tree/controller'
import type { FormActionPorts, FormDescriptor } from '../views/form'
import type { WidgetRendererRegistry } from '../views/registry'
import type { TreeView } from '../views/schema'
import type { FormWindowController, FormWindowViewAdapter } from './form'
import { iconUrl } from '../shell/assets'
import SaoInfoBar from './SaoInfoBar.vue'
import DialogHeader from './DialogHeader.vue'
import './window.css'

const SaoTree = defineAsyncComponent(() => import('../views/tree/TreeView.vue'))

function asTreeController(controller: unknown): TreeViewController | undefined {
  return controller !== null && typeof controller === 'object'
    && (controller as { isTreeViewController?: unknown }).isTreeViewController === true
    ? controller as TreeViewController
    : undefined
}

const props = withDefaults(defineProps<{
  controller: FormWindowController
  locale?: Locale
  widgets?: WidgetRendererRegistry
  formPorts?: FormActionPorts
}>(), {
  locale: () => english,
  widgets: () => ({}),
  formPorts: () => ({}),
})
const emit = defineEmits<{
  closed: [controller: FormWindowController]
  error: [error: unknown]
}>()

const modal = useTemplateRef('modal')
const revision = ref(0)
const formController = shallowRef<FormViewController>()
const loading = ref(true)
const addText = ref('')
let restoreFocus: HTMLElement | null = null
let closeEmitted = false

const screen = props.controller.screen
const locale = computed(() => props.locale)

const unsubscribeScreen = screen.subscribe(() => {
  revision.value += 1
})
const unsubscribeController = props.controller.subscribe(() => {
  revision.value += 1
  if (props.controller.destroyed) void closeAndNotify()
})

const descriptor = computed(() => {
  void revision.value
  return screen.currentView
})
const currentRecord = computed(() => {
  void revision.value
  return screen.currentRecord
})
const readonly = computed(() => {
  void revision.value
  return screen.group.readonly
})
const access = computed(() => props.controller.access?.get(screen.model.name) ?? {
  read: true,
  write: true,
  create: true,
  delete: true,
})
const title = computed(() => {
  void revision.value
  return props.controller.title || props.controller.modelName
})
const canAddAndNew = computed(() => {
  void revision.value
  return props.controller.canAddAndNew
})

watchEffect(() => {
  const view = descriptor.value
  if ((view?.type === 'form' || view?.type === 'list-form') && formController.value?.view !== view) {
    formController.value = new FormViewController(view as FormDescriptor, screen, props.formPorts)
  } else if (!view || (view.type !== 'form' && view.type !== 'list-form')) {
    formController.value = undefined
  }
})

const treeController = computed(() => {
  void revision.value
  return asTreeController(screen.currentViewController)
})
const positionLabel = computed(() => {
  void revision.value
  return props.controller.positionLabel
})
const hasPrevious = computed(() => {
  void revision.value
  return screen.hasPrevious
})
const hasNext = computed(() => {
  void revision.value
  return screen.hasNext
})
const hasDeletableSelection = computed(() => {
  void revision.value
  return screen.selectedRecords.some(record => !record.deleted && !record.removed)
})
const hasRestorableSelection = computed(() => {
  void revision.value
  return screen.selectedRecords.some(record => record.deleted || record.removed)
})

const adapter: FormWindowViewAdapter = {
  get fields() {
    return formController.value?.fields
  },
  async commit() {
    await formController.value?.commit()
  },
  async display() {
    if (formController.value) await formController.value.display()
    else await screen.display()
  },
  async focus(newRecord = false, resetView = false) {
    if (formController.value) await formController.value.focus(newRecord, resetView)
    else await screen.focus(newRecord, resetView)
  },
}

function emitClosed(): void {
  if (closeEmitted) return
  closeEmitted = true
  emit('closed', props.controller)
}

async function closeDialog(): Promise<boolean> {
  await nextTick()
  const open = Boolean(modal.value?.open)
  if (open) modal.value?.close()
  return open
}

async function closeAndNotify(): Promise<void> {
  if (!await closeDialog()) emitClosed()
}

async function openDialog(): Promise<void> {
  restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  try {
    await props.controller.open()
    if (props.controller.destroyed) {
      await closeAndNotify()
      return
    }
    await nextTick()
    if (!modal.value?.open) modal.value?.showModal()
    await adapter.display?.()
    loading.value = false
    await nextTick()
    await adapter.focus?.(false, true)
  } catch (error) {
    emit('error', error)
    await closeAndNotify()
  } finally {
    loading.value = false
  }
}

function save(): void {
  if (loading.value) return
  void props.controller.response('RESPONSE_OK', adapter)
}

function cancel(): void {
  void props.controller.response('RESPONSE_CANCEL', adapter)
}

function saveAndNew(): void {
  if (loading.value) return
  void props.controller.response('RESPONSE_ACCEPT', adapter)
}

function restore(): void {
  const target = restoreFocus
  restoreFocus = null
  if (target?.isConnected) target.focus()
  emitClosed()
}

async function addRecords(): Promise<void> {
  await props.controller.add(addText.value)
  addText.value = ''
  revision.value += 1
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
    class="sao-dialog sao-window-dialog sao-window-form"
    :aria-label="title"
    @cancel.prevent="cancel"
    @close="restore"
  >
    <form
      class="sao-window-form__content"
      novalidate
      @submit.prevent="save"
    >
      <DialogHeader
        :title="title"
        :breadcrumb="controller.breadcrumbText"
        :escape-label="locale.gettext('Esc')"
      />

      <slot name="content-start" />

      <div
        v-if="controller.viewType === 'tree'"
        class="sao-window-toolbar"
        role="toolbar"
        :aria-label="locale.gettext('Records')"
      >
        <button
          class="sao-button"
          type="button"
          :disabled="positionLabel.startsWith('_') || screen.numberOfViews < 2"
          :title="locale.gettext('Switch')"
          :aria-label="locale.gettext('Switch')"
          @click="void controller.switchView()"
        >
          <img
            class="sao-window-toolbar__icon"
            :src="iconUrl('tryton-switch')"
            alt=""
            aria-hidden="true"
          >
        </button>
        <button
          class="sao-button"
          type="button"
          :disabled="!hasPrevious"
          :title="locale.gettext('Previous')"
          :aria-label="locale.gettext('Previous')"
          @click="void controller.previous()"
        >
          <img
            class="sao-window-toolbar__icon"
            :src="iconUrl('tryton-back')"
            alt=""
            aria-hidden="true"
          >
        </button>
        <span
          class="sao-record-position"
          :title="positionLabel"
        >{{ positionLabel }}</span>
        <button
          class="sao-button"
          type="button"
          :disabled="!hasNext"
          :title="locale.gettext('Next')"
          :aria-label="locale.gettext('Next')"
          @click="void controller.next()"
        >
          <img
            class="sao-window-toolbar__icon"
            :src="iconUrl('tryton-forward')"
            alt=""
            aria-hidden="true"
          >
        </button>
        <template v-if="controller.domain && controller.hasSearchPort">
          <input
            v-model="addText"
            class="sao-input"
            type="search"
            :aria-label="locale.gettext('Add')"
            :disabled="readonly || !access.read"
            @keydown.enter.prevent="void addRecords()"
          >
          <button
            class="sao-button"
            type="button"
            :disabled="readonly || !access.read"
            :title="locale.gettext('Add')"
            :aria-label="locale.gettext('Add')"
            @click="void addRecords()"
          >
            <img
              class="sao-window-toolbar__icon"
              :src="iconUrl('tryton-add')"
              alt=""
              aria-hidden="true"
            >
          </button>
          <button
            class="sao-button"
            type="button"
            :disabled="readonly || !currentRecord || !access.write || !access.read"
            :title="locale.gettext('Remove')"
            :aria-label="locale.gettext('Remove')"
            @click="void controller.remove(true)"
          >
            <img
              class="sao-window-toolbar__icon"
              :src="iconUrl('tryton-remove')"
              alt=""
              aria-hidden="true"
            >
          </button>
        </template>
        <button
          class="sao-button"
          type="button"
          :disabled="readonly || !access.create"
          :title="locale.gettext('New')"
          :aria-label="locale.gettext('New')"
          @click="void controller.newRecord()"
        >
          <img
            class="sao-window-toolbar__icon"
            :src="iconUrl('tryton-create')"
            alt=""
            aria-hidden="true"
          >
        </button>
        <button
          class="sao-button"
          type="button"
          :disabled="readonly || !access.delete || !hasDeletableSelection"
          :title="locale.gettext('Delete')"
          :aria-label="locale.gettext('Delete')"
          @click="void controller.remove(false)"
        >
          <img
            class="sao-window-toolbar__icon"
            :src="iconUrl('tryton-delete')"
            alt=""
            aria-hidden="true"
          >
        </button>
        <button
          class="sao-button"
          type="button"
          :disabled="readonly || !hasRestorableSelection"
          :title="locale.gettext('Undelete')"
          :aria-label="locale.gettext('Undelete')"
          @click="controller.unremove()"
        >
          <img
            class="sao-window-toolbar__icon"
            :src="iconUrl('tryton-undo')"
            alt=""
            aria-hidden="true"
          >
        </button>
      </div>

      <div class="sao-window-form__body">
        <p v-if="loading">
          {{ locale.gettext('Loading') }}
        </p>
        <SaoForm
          v-else-if="formController && descriptor && (descriptor.type === 'form' || descriptor.type === 'list-form')"
          :key="`${descriptor.type}:${descriptor.id}:${currentRecord?.id}`"
          :view="descriptor"
          :screen="screen"
          :controller="formController"
          :widgets="widgets"
          :ports="formPorts"
        />
        <SaoTree
          v-else-if="controller.viewType === 'tree' && descriptor?.type === 'tree'"
          :key="`tree:${descriptor.id}`"
          :view="descriptor as TreeView"
          :screen="screen"
          :controller="treeController"
        />
      </div>

      <SaoInfoBar
        :info-bar="controller.infoBar"
        :locale="locale"
      />

      <div class="sao-dialog-actions">
        <button
          v-if="controller.viewType === 'form' && !readonly"
          class="sao-button"
          data-variant="link"
          type="button"
          @click="cancel"
        >
          {{ controller.cancelLabel }}
        </button>
        <button
          v-if="canAddAndNew"
          class="sao-button"
          type="button"
          :disabled="loading"
          @click="saveAndNew"
        >
          {{ controller.acceptManyLabel }}
        </button>
        <button
          class="sao-button"
          data-variant="primary"
          type="submit"
          :disabled="loading"
        >
          {{ controller.acceptLabel }}
        </button>
      </div>
    </form>
  </dialog>
</template>
