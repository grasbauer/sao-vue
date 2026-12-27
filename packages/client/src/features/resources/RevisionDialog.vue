<script setup lang="ts">
/* global HTMLElement, document */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { nextTick, onMounted, ref, useTemplateRef } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import { DateTime } from '@sao-vue/sdk'
import { formatRevision } from './revision'
import type { RevisionEntry } from './revision'

const props = withDefaults(defineProps<{
  revisions: readonly RevisionEntry[]
  current?: DateTime | null
  locale?: Locale
  datePattern?: string
}>(), {
  locale: () => english,
  current: null,
  datePattern: '%x',
})

const emit = defineEmits<{
  choose: [revision: DateTime | null]
  closed: []
}>()

const modal = useTemplateRef('modal')
const selected = ref('')
const restoreFocus = ref<HTMLElement | null>(null)

function chooseValue(value: string) {
  if (!value) return null
  const epoch = Number.parseInt(value, 10)
  return Number.isFinite(epoch) ? DateTime.fromEpochMilliseconds(epoch) : null
}

function confirm() {
  emit('choose', chooseValue(selected.value))
  close()
}

function cancel() {
  emit('choose', null)
  close()
}

function close() {
  if (modal.value?.open) modal.value.close()
}

function restore() {
  restoreFocus.value?.focus()
  emit('closed')
}

onMounted(async () => {
  restoreFocus.value = document.activeElement instanceof HTMLElement ? document.activeElement : null
  selected.value = props.current ? String(props.current.valueOf()) : ''
  await nextTick()
  modal.value?.showModal()
})
</script>

<template>
  <dialog
    ref="modal"
    class="sao-dialog sao-revision-dialog"
    :aria-label="locale.gettext('Revision')"
    @cancel.prevent="cancel"
    @close="restore"
  >
    <form
      method="dialog"
      @submit.prevent="confirm"
    >
      <h2>{{ locale.gettext('Revision') }}</h2>
      <label for="sao-revision-select">{{ locale.gettext('Revision') }}</label>
      <select
        id="sao-revision-select"
        v-model="selected"
        class="sao-input"
      >
        <option value="" />
        <option
          v-for="revision in revisions"
          :key="revision.at.valueOf()"
          :value="String(revision.at.valueOf())"
        >
          {{ formatRevision(revision, datePattern, locale.language) }}
        </option>
      </select>
      <div class="sao-dialog-actions">
        <button
          class="sao-button"
          data-variant="link"
          type="button"
          @click="cancel"
        >
          {{ locale.gettext('Cancel') }}
        </button>
        <button
          class="sao-button"
          data-variant="primary"
          type="submit"
        >
          {{ locale.gettext('OK') }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
form {
  display: grid;
  gap: 0.75rem;
  min-inline-size: min(28rem, calc(100vw - 4rem));
}

.sao-dialog-actions {
  display: flex;
  gap: 0.5rem;
  justify-content: end;
}
</style>
