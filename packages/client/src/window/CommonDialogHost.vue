<script setup lang="ts">
/* global HTMLElement, document */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import SaoIcon from '../shell/SaoIcon.vue'
import type { IconName } from '../shell/assets'
import type { ActiveCommonDialog, CommonDialogResult, CommonDialogs } from './common'
import DialogHeader from './DialogHeader.vue'
import './window.css'

const props = withDefaults(defineProps<{
  dialogs: CommonDialogs
  locale?: Locale
  bugUrl?: string
}>(), {
  locale: () => english,
  bugUrl: 'https://bugs.tryton.org/',
})

const revision = ref(0)
const modal = useTemplateRef('modal')
const answer = ref('')
const always = ref(false)
const titleId = useId()
const active = computed(() => {
  void revision.value
  return props.dialogs.active[0]
})
const request = computed(() => active.value?.request)
const headerTitle = computed(() => {
  switch (request.value?.kind) {
    case 'warning':
    case 'user-warning': return request.value.title
    case 'concurrency': return props.locale.gettext('Concurrency Warning')
    case 'error': return props.locale.gettext('Application Error')
    case 'ask': return props.locale.gettext('Question')
    case 'sur':
    case 'sur-3b': return props.locale.gettext('Confirmation')
    default: return props.locale.gettext('Information')
  }
})
let restoreFocus: HTMLElement | null = null

const unsubscribe = props.dialogs.subscribe(() => {
  revision.value += 1
})
onBeforeUnmount(unsubscribe)

function closeNative(): void {
  if (modal.value?.open) modal.value.close()
}

function close(value?: CommonDialogResult): void {
  const current = active.value
  if (!current) return
  closeNative()
  props.dialogs.close(current, value)
}

function cancel(): void {
  const current = active.value
  if (!current) return
  if (current.request.kind === 'message') {
    close('ok')
    return
  }
  closeNative()
  props.dialogs.cancel(current)
}

function submitPrimary(): void {
  if (!request.value) return
  switch (request.value.kind) {
    case 'ask':
      close(answer.value)
      break
    case 'user-warning':
      close(always.value ? 'always' : 'ok')
      break
    case 'sur':
    case 'sur-3b':
    case 'message':
    case 'warning':
      close('ok')
      break
    case 'concurrency':
      close()
      break
    case 'error':
      close()
      break
  }
}

async function compare(activeDialog: ActiveCommonDialog): Promise<void> {
  if (activeDialog.request.kind !== 'concurrency') return
  const concurrency = activeDialog.request
  closeNative()
  props.dialogs.close(activeDialog, undefined, true)
  await props.dialogs.compare(concurrency)
}

watch(active, async current => {
  if (!current) return
  restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  answer.value = ''
  always.value = false
  await nextTick()
  const element = modal.value
  if (!element || element.open) return
  element.showModal()
  await nextTick()
  const input = element.querySelector<HTMLElement>('input, select, textarea')
  const primary = element.querySelector<HTMLElement>('[data-variant="primary"]')
  ;(input ?? primary)?.focus()
}, { flush: 'post' })

function alertIcon(kind: string): IconName {
  if (kind === 'error') return 'tryton-error'
  if (['warning', 'user-warning', 'concurrency'].includes(kind)) return 'tryton-warning'
  return 'tryton-info'
}

function restore() {
  const target = restoreFocus
  restoreFocus = null
  if (target?.isConnected) target.focus()
}
</script>

<template>
  <dialog
    v-if="active && request"
    ref="modal"
    class="sao-dialog sao-dialog-sheet sao-common-dialog"
    :class="`sao-common-dialog--${request.kind}`"
    :aria-labelledby="titleId"
    @cancel.prevent="cancel"
    @close="restore"
  >
    <form @submit.prevent="submitPrimary">
      <DialogHeader
        :title="headerTitle"
        :title-id="titleId"
        :tone="request.kind === 'error' ? 'danger' : ['warning', 'user-warning'].includes(request.kind) ? 'warning' : undefined"
        :escape-label="locale.gettext('Esc')"
        :close-label="locale.gettext('Close dialog')"
        @close="cancel"
      />

      <label
        v-if="request.kind === 'ask'"
        class="sao-dialog-field sao-dialog-sheet__body"
      >
        <span>{{ request.question }}</span>
        <input
          v-model="answer"
          :name="request.name"
          :type="request.visibility ? 'text' : 'password'"
          class="sao-input"
          dir="auto"
        >
      </label>
      <div
        v-else
        class="sao-message sao-dialog-sheet__body"
        :class="{
          'sao-message--warning': ['warning', 'user-warning', 'concurrency'].includes(request.kind),
          'sao-message--danger': request.kind === 'error',
        }"
        role="alert"
      >
        <SaoIcon
          class="sao-message__icon"
          :name="alertIcon(request.kind)"
        />
        <div class="sao-message__body">
          <h3 v-if="request.kind === 'error'">
            {{ request.title }}
          </h3>
          <p
            v-if="('message' in request && request.message) || request.kind === 'concurrency'"
            class="sao-pre-wrap"
          >
            <template v-if="'message' in request">
              {{ request.message }}
            </template>
            <template v-else>
              {{ locale.gettext('This record has been modified while you were editing it.') }}
            </template>
          </p>
          <template v-if="request.kind === 'concurrency'">
            <p>{{ locale.gettext('Choose:') }}</p>
            <ul>
              <li>{{ locale.gettext('"Cancel" to cancel saving;') }}</li>
              <li>{{ locale.gettext('"Compare" to see the modified version;') }}</li>
              <li>{{ locale.gettext('"Write Anyway" to save your current version.') }}</li>
            </ul>
          </template>
          <details v-if="request.kind === 'error' && request.details">
            <summary>{{ locale.gettext('Details') }}</summary>
            <pre>{{ request.details }}</pre>
          </details>
          <template v-if="request.kind === 'user-warning'">
            <label class="sao-dialog-checkbox">
              <input
                v-model="always"
                type="checkbox"
              >
              {{ locale.gettext('Always ignore this warning.') }}
            </label>
            <p>{{ locale.gettext('Do you want to proceed?') }}</p>
          </template>
        </div>
      </div>

      <div class="sao-dialog-actions sao-dialog-sheet__footer">
        <a
          v-if="request.kind === 'error'"
          class="sao-button"
          data-variant="link"
          :href="bugUrl"
          target="_blank"
          rel="noreferrer noopener"
        >{{ locale.gettext('Report Bug') }}</a>
        <button
          v-if="request.kind !== 'error'"
          class="sao-button"
          data-variant="link"
          :data-sheet-mobile="request.kind === 'message' || request.kind === 'warning' ? '' : undefined"
          type="button"
          @click="cancel"
        >
          {{ locale.gettext(request.kind === 'user-warning' ? 'No' : 'Cancel') }}
        </button>
        <button
          v-if="request.kind === 'sur-3b'"
          class="sao-button"
          type="button"
          @click="close('ko')"
        >
          {{ locale.gettext('No') }}
        </button>
        <button
          v-if="request.kind === 'concurrency' && active"
          class="sao-button"
          type="button"
          @click="void compare(active)"
        >
          {{ locale.gettext('Compare') }}
        </button>
        <button
          class="sao-button"
          data-variant="primary"
          type="submit"
        >
          <template v-if="request.kind === 'concurrency'">
            {{ locale.gettext('Write Anyway') }}
          </template>
          <template v-else-if="request.kind === 'error'">
            {{ locale.gettext('Close') }}
          </template>
          <template v-else-if="request.kind === 'user-warning' || request.kind === 'sur-3b'">
            {{ locale.gettext('Yes') }}
          </template>
          <template v-else>
            {{ locale.gettext('OK') }}
          </template>
        </button>
      </div>
    </form>
  </dialog>
</template>
