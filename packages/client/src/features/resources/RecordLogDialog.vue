<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, ref, useId } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import FormDialog from '../../window/FormDialog.vue'
import type { RecordLogController } from './logs'

const props = withDefaults(defineProps<{
  controller: RecordLogController
  locale?: Locale
}>(), {
  locale: () => english,
})

const emit = defineEmits<{
  closed: []
  error: [error: unknown]
}>()

const idPrefix = useId()
const revision = ref(0)
const unsubscribe = props.controller.subscribe(() => {
  revision.value += 1
})
onBeforeUnmount(() => unsubscribe())

const info = computed(() => {
  void revision.value
  return props.controller.info
})
const error = computed(() => {
  void revision.value
  return props.controller.error
})
</script>

<template>
  <FormDialog
    class="sao-log-dialog"
    :controller="controller"
    :locale="locale"
    @closed="emit('closed')"
    @error="error => emit('error', error)"
  >
    <template #content-start>
      <p
        v-if="error"
        role="alert"
      >
        {{ error }}
      </p>
      <table
        v-if="info"
        class="sao-log-metadata"
      >
        <tbody>
          <tr>
            <td>
              <label :id="`${idPrefix}-model`">{{ locale.gettext('Model:') }}</label>
            </td>
            <td>
              <input
                class="form-control input-sm"
                readonly
                :value="info.model"
                :aria-labelledby="`${idPrefix}-model`"
              >
            </td>
            <td>
              <label :id="`${idPrefix}-id`">{{ locale.gettext('ID:') }}</label>
            </td>
            <td>
              <input
                class="form-control input-sm"
                data-align="end"
                readonly
                :value="info.id"
                :aria-labelledby="`${idPrefix}-id`"
              >
            </td>
          </tr>
          <tr v-if="info.module">
            <td>
              <label :id="`${idPrefix}-module`">{{ locale.gettext('Module:') }}</label>
            </td>
            <td>
              <input
                class="form-control input-sm"
                readonly
                :value="info.module"
                :aria-labelledby="`${idPrefix}-module`"
              >
            </td>
            <td>
              <label :id="`${idPrefix}-xml-id`">{{ locale.gettext('XML ID:') }}</label>
            </td>
            <td>
              <input
                class="form-control input-sm"
                readonly
                :value="info.xmlId"
                :aria-labelledby="`${idPrefix}-xml-id`"
              >
            </td>
          </tr>
          <tr>
            <td>
              <label :id="`${idPrefix}-created-by`">{{ locale.gettext('Created by:') }}</label>
            </td>
            <td>
              <input
                class="form-control input-sm"
                readonly
                :value="info.createdBy"
                :aria-labelledby="`${idPrefix}-created-by`"
              >
            </td>
            <td>
              <label :id="`${idPrefix}-created-at`">{{ locale.gettext('Created at:') }}</label>
            </td>
            <td>
              <input
                class="form-control input-sm"
                readonly
                :value="info.createdAt"
                :aria-labelledby="`${idPrefix}-created-at`"
              >
            </td>
          </tr>
          <tr>
            <td>
              <label :id="`${idPrefix}-modified-by`">{{ locale.gettext('Last Modified by:') }}</label>
            </td>
            <td>
              <input
                class="form-control input-sm"
                readonly
                :value="info.modifiedBy"
                :aria-labelledby="`${idPrefix}-modified-by`"
              >
            </td>
            <td>
              <label :id="`${idPrefix}-modified-at`">{{ locale.gettext('Last Modified at:') }}</label>
            </td>
            <td>
              <input
                class="form-control input-sm"
                readonly
                :value="info.modifiedAt"
                :aria-labelledby="`${idPrefix}-modified-at`"
              >
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </FormDialog>
</template>

<style scoped>
.sao-log-dialog {
  inline-size: calc(100vw - 3.75rem);
  max-inline-size: calc(100vw - 2rem);
}

.sao-log-dialog :deep(main) {
  min-block-size: 0;
}

.sao-log-metadata {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) max-content minmax(0, 1fr);
  column-gap: 0.5rem;
  inline-size: 100%;
  margin-block-end: 0.75rem;
  border-collapse: collapse;
}

.sao-log-metadata tbody,
.sao-log-metadata tr {
  display: contents;
}

.sao-log-metadata td {
  padding: 0.15rem 0.25rem;
  vertical-align: middle;
}

.sao-log-metadata td:has(> label) {
  justify-self: end;
  inline-size: max-content;
  text-align: end;
  white-space: nowrap;
}

.sao-log-metadata input {
  inline-size: 100%;
  max-inline-size: 100%;
}

.sao-log-metadata input[data-align='end'] {
  text-align: end;
}
</style>
