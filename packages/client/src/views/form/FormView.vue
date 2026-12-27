<script setup lang="ts">
/* global Event, HTMLElement, MouseEvent */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, onMounted, provide, shallowRef, useSlots, useTemplateRef, watch } from 'vue'
import { CodeScannerController } from '../../features/scanner/controller'
import CodeScannerDialog from '../../features/scanner/CodeScannerDialog.vue'
import { english } from '@sao-vue/sdk'
import SaoIcon from '../../shell/SaoIcon.vue'
import type { IconName } from '../../shell/assets'
import type { ViewScreen, WidgetRendererRegistry } from '../registry'
import { FORM_CONTEXT_KEY } from './context'
import { FormViewController } from './controller'
import FormContainer from './FormContainer.vue'
import { collectFormMnemonics } from './state'
import type { FormActionPorts, FormDescriptor } from './state'
import { scalarFormWidgets } from './widgets'
import './form.css'

const props = withDefaults(defineProps<{
  view: FormDescriptor
  screen: ViewScreen
  widgets?: WidgetRendererRegistry
  controller?: FormViewController
  ports?: FormActionPorts
}>(), {
  widgets: () => ({}),
  controller: undefined,
  ports: () => ({}),
})

const slots = useSlots()
const rootRef = useTemplateRef('rootRef')
const activeController = props.controller ?? new FormViewController(props.view, props.screen, props.ports)
const mnemonics = collectFormMnemonics(props.view, activeController.idPrefix)
const scanner = shallowRef<CodeScannerController>()
const scanState = computed(() => activeController.scanButtonState())
const scanLabel = computed(() => activeController.ports.gettext?.('Scan') ?? 'Scan')
const locale = activeController.ports.locale ?? english
const invalidEntries = computed(() => activeController.invalidFieldEntries())
function openScanner(): void {
  const mode = activeController.scanCodeMode
  if (!mode || scanState.value.disabled) return
  scanner.value?.close()
  scanner.value = new CodeScannerController(
    code => activeController.scanCode(code),
    mode === 'loop',
    {
      locale: activeController.ports.locale,
      warning: (message, title) => activeController.ports.warning?.(message, title),
      error: error => activeController.ports.error?.(error),
    },
  )
}

function closeScanner(): void {
  scanner.value = undefined
}

const effectiveWidgets: WidgetRendererRegistry = {
  ...props.widgets,
  form: {
    ...scalarFormWidgets,
    ...props.widgets.form,
  },
}

provide(FORM_CONTEXT_KEY, {
  controller: activeController,
  mnemonics,
  widgets: effectiveWidgets,
  ports: activeController.ports,
  fieldSlot: slots.field,
})

watch(
  () => [props.screen.currentRecord, props.screen.readonly, props.screen.screenReadonly],
  () => {
    void activeController.display()
  },
  { immediate: true },
)

let unsubscribeScreen: (() => void) | undefined

function markPointerFocus(event: MouseEvent): void {
  const target = event.target
  if (event.detail <= 0 || !(target instanceof HTMLElement)) return
  const control = target.closest('input[readonly], textarea[readonly], .form-richtext__editor[aria-readonly="true"]')
  if (control && control === target.ownerDocument.activeElement) {
    control.setAttribute('data-pointer-focused', '')
  }
}

function clearPointerFocus(event: Event): void {
  if (event.target instanceof HTMLElement) event.target.removeAttribute('data-pointer-focused')
}

onMounted(() => {
  activeController.setRootElement(rootRef.value)
  unsubscribeScreen = props.screen.subscribe?.(() => {
    void activeController.display()
  })
})

onBeforeUnmount(() => {
  unsubscribeScreen?.()
  unsubscribeScreen = undefined
  scanner.value?.close()
  activeController.setRootElement(null)
})

defineExpose({
  controller: activeController,
  display: () => activeController.display(),
  commit: () => activeController.commit(),
  focus: (newRecord?: boolean, resetView?: boolean) => activeController.focus(newRecord, resetView),
  reset: () => activeController.reset(),
})
</script>

<template>
  <div
    ref="rootRef"
    class="form sao-form"
    @click.capture="markPointerFocus"
    @focusout.capture="clearPointerFocus"
    @keydown.capture="clearPointerFocus"
  >
    <div
      v-if="invalidEntries.length"
      class="form-validation-strip"
      role="alert"
    >
      <strong>{{ locale.ngettext(
        '%1 field needs attention before saving:',
        '%1 fields need attention before saving:',
        invalidEntries.length,
        invalidEntries.length,
      ) }}</strong>
      <button
        v-for="entry in invalidEntries"
        :key="entry.name"
        type="button"
        class="form-validation-chip"
        :disabled="!entry.jumpable"
        @click="void activeController.focusField(entry.name)"
      >
        {{ entry.label }} ({{ locale.gettext(entry.reason) }})
      </button>
    </div>
    <FormContainer
      :columns="view.columns"
      :children="view.children"
    />
    <div
      v-if="activeController.scanCodeMode && !scanState.invisible"
      class="btn-code-scanner"
    >
      <button
        type="button"
        class="sao-button"
        data-variant="primary"
        :disabled="scanState.disabled"
        :title="scanLabel"
        @click="openScanner"
      >
        <SaoIcon :name="scanState.icon as IconName" />
        {{ scanLabel }}
      </button>
    </div>
    <Teleport to="body">
      <CodeScannerDialog
        v-if="scanner"
        :key="scanner.instanceId"
        :controller="scanner"
        @closed="closeScanner"
      />
    </Teleport>
  </div>
</template>
