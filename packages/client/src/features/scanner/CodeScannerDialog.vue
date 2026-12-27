<script setup lang="ts">
/* global HTMLElement, document, setTimeout, clearTimeout */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import SaoIcon from '../../shell/SaoIcon.vue'
import '../../window/window.css'
import type { CodeScannerController } from './controller'
import './scanner.css'

const props = withDefaults(defineProps<{
  controller: CodeScannerController
  locale?: Locale
}>(), { locale: () => english })
const emit = defineEmits<{ closed: [] }>()

const modal = useTemplateRef('modal')
const input = useTemplateRef('input')
const revision = ref(0)
let restoreFocus: HTMLElement | null = null
let focusTimer: ReturnType<typeof setTimeout> | undefined

const unsubscribe = props.controller.subscribe(() => {
  revision.value += 1
  if (props.controller.closed) void closeNative()
  else void focusInput()
})

async function focusInput(): Promise<void> {
  await nextTick()
  if (!props.controller.closed && modal.value?.open) input.value?.focus()
}

function keepFocus(): void {
  if (props.controller.submitting) return
  if (focusTimer) clearTimeout(focusTimer)
  focusTimer = setTimeout(() => {
    if (props.controller.closed) return
    const active = document.activeElement
    if (active instanceof HTMLElement && modal.value?.contains(active)) return
    input.value?.focus()
  }, 1)
}

async function closeNative(): Promise<void> {
  await nextTick()
  if (modal.value?.open) modal.value.close()
}

function close(): void {
  props.controller.close()
}

async function open(): Promise<void> {
  restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  await nextTick()
  if (!modal.value?.open) modal.value?.showModal()
  await focusInput()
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
  if (focusTimer) clearTimeout(focusTimer)
  if (!props.controller.closed) props.controller.close()
})
</script>

<template>
  <dialog
    ref="modal"
    class="sao-dialog sao-window-dialog sao-scanner-dialog"
    :aria-label="locale.gettext('Code Scanner')"
    @cancel.prevent="close"
    @close="restore"
  >
    <form
      :data-revision="revision"
      @submit.prevent="void controller.submit()"
    >
      <div class="sao-scanner-heading">
        <h2>{{ locale.gettext('Code Scanner') }}</h2>
        <button
          type="button"
          class="sao-button sao-scanner-sound"
          :class="{ 'sao-scanner-sound--active': controller.soundEnabled }"
          :title="locale.gettext('Toggle Sound')"
          :aria-label="locale.gettext('Toggle Sound')"
          :aria-pressed="controller.soundEnabled"
          @click="controller.toggleSound()"
        >
          <SaoIcon :name="controller.soundEnabled ? 'tryton-sound-on' : 'tryton-sound-off'" />
        </button>
      </div>
      <input
        ref="input"
        class="sao-input sao-scanner-input"
        type="text"
        :value="controller.input"
        :aria-label="locale.gettext('Code')"
        :placeholder="locale.gettext('Code')"
        @input="controller.setInput(($event.target as HTMLInputElement).value)"
        @blur="keepFocus"
      >
      <div class="sao-dialog-actions">
        <button
          class="sao-button"
          data-variant="link"
          type="button"
          @click="close"
        >
          <SaoIcon name="tryton-close" />
          {{ locale.gettext('Close') }}
        </button>
        <button
          class="sao-button"
          data-variant="primary"
          type="submit"
          :disabled="controller.submitting"
        >
          <SaoIcon name="tryton-ok" />
          {{ locale.gettext('OK') }}
        </button>
      </div>
    </form>
  </dialog>
</template>
