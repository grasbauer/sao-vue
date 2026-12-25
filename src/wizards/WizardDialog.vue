<script setup lang="ts">
/* global HTMLElement, document */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { FormActionPorts } from '../views/form'
import type { WidgetRendererRegistry } from '../views/registry'
import type { FormNode } from '../views/schema'
import WizardContent from './WizardContent.vue'
import type { WizardDialogController } from './wizard'

const props = withDefaults(defineProps<{
  controller: WizardDialogController
  locale?: Locale
  widgets?: WidgetRendererRegistry
  formPorts?: FormActionPorts
}>(), {
  locale: () => english,
  widgets: () => ({}),
  formPorts: () => ({}),
})
const emit = defineEmits<{ closed: [] }>()

const modal = useTemplateRef('modal')
const revision = ref(0)
let restoreFocus: HTMLElement | null = null

const expandingWidgets = new Set([
  'text', 'richtext', 'one2many', 'many2many', 'multiselection', 'binary', 'document', 'dict',
])

function hasExpandingWidget(nodes: readonly FormNode[]): boolean {
  for (const node of nodes) {
    if (node.type === 'field' && expandingWidgets.has(String(node.attributes.widget ?? ''))) return true
    if ('children' in node && hasExpandingWidget(node.children as readonly FormNode[])) return true
  }
  return false
}

const large = computed(() => {
  void revision.value
  const view = props.controller.screen?.currentView
  if (!view) return false
  if (view.type !== 'form' && view.type !== 'list-form') return true
  return hasExpandingWidget(view.children)
})

async function closeDialog(): Promise<void> {
  await nextTick()
  if (modal.value?.open) modal.value.close()
}

async function openDialog(): Promise<void> {
  await nextTick()
  if (!props.controller.destroyed && props.controller.screen && !modal.value?.open) modal.value?.showModal()
}

const unsubscribe = props.controller.subscribe(() => {
  revision.value += 1
  if (props.controller.destroyed) void closeDialog()
  else void openDialog()
})

onMounted(async () => {
  restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  await openDialog()
})

onBeforeUnmount(() => {
  unsubscribe()
  if (restoreFocus?.isConnected) restoreFocus.focus()
})

function cancel(): void {
  props.controller.requestClose()
}

function closed(): void {
  emit('closed')
}
</script>

<template>
  <dialog
    ref="modal"
    class="sao-dialog sao-window-dialog sao-wizard-dialog"
    :class="{ 'sao-wizard-dialog--large': large }"
    :aria-label="controller.name"
    @cancel.prevent="cancel"
    @close="closed"
  >
    <WizardContent
      :controller="controller"
      :locale="locale"
      :widgets="widgets"
      :form-ports="formPorts"
    />
  </dialog>
</template>
