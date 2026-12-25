<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Binary).
import { computed } from 'vue'
import { humanize } from '../../../core/values/humanize'
import { iconUrl } from '../../../shell/assets'
import { useFormContext } from '../context'
import { recordLanguage, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'
import { useBinaryWidget } from './binary'

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()
const binary = useBinaryWidget(props)

const filenameVisible = computed(() =>
  Boolean(binary.filenameAdapter.value && props.field.attributes.filename_visible),
)

const filenameValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  void binary.operationVersion.value
  const value = binary.filenameAdapter.value?.getClient(props.record)
  return typeof value === 'string' ? value : ''
})
const filenameDraft = useSyncedDraft(filenameValue)

const sizeText = computed(() => {
  const value = binary.size.value
  return value === null || value === undefined ? '' : humanize(value, 'B', recordLanguage(props.record))
})

async function commit(): Promise<void> {
  if (!filenameVisible.value || !binary.filenameAdapter.value || props.state.readonly) return
  await binary.filenameAdapter.value.setClient(props.record, filenameDraft.value || '')
}

function modified(): boolean {
  return filenameVisible.value && filenameValue.value !== filenameDraft.value
}

type FileInput = Parameters<typeof binary.uploadInput>[0]

async function selectFile(event: { target: unknown }): Promise<void> {
  await binary.uploadInput(event.target as FileInput)
}

async function keyPress(event: { key: string; preventDefault(): void; target: unknown }): Promise<void> {
  if (event.key === 'F3' && !props.state.readonly) {
    event.preventDefault()
    const input = (event.target as {
      parentElement?: { querySelector(selector: string): unknown } | null
    }).parentElement?.querySelector('input[type="file"]') as FileInput | null
    input?.click()
  } else if (event.key === 'F2') {
    event.preventDefault()
    await binary.saveAs()
  }
}

defineExpose({ commit, modified })
</script>

<template>
  <div class="form-binary">
    <div class="input-group input-group-sm">
      <span
        v-if="filenameVisible"
        v-show="binary.hasValue.value"
        class="input-group-btn"
      >
        <button
          class="btn btn-default form-binary__open"
          type="button"
          aria-label="Open..."
          title="Open..."
          @click="void binary.saveAs()"
        >
          <img
            :src="iconUrl('tryton-open')"
            alt=""
            aria-hidden="true"
          >
        </button>
      </span>
      <input
        v-if="filenameVisible"
        :id="controlId"
        v-model="filenameDraft.value"
        type="input"
        class="form-control input-sm form-binary__filename mousetrap sao-input"
        :readonly="state.readonly"
        :disabled="!record"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        @change="void commit()"
        @keydown="void keyPress($event)"
      >
      <input
        :id="filenameVisible ? undefined : controlId"
        type="input"
        class="form-control input-sm form-binary__size"
        :name="field.name"
        :value="sizeText"
        readonly
        :aria-labelledby="labelId"
        :accesskey="filenameVisible ? undefined : accesskey"
      >
      <span class="input-group-btn form-binary__toolbar">
        <button
          v-show="binary.hasValue.value"
          class="btn btn-default form-binary__save"
          type="button"
          aria-label="Save As"
          title="Save As..."
          @click="void binary.saveAs()"
        >
          <img
            :src="iconUrl('tryton-download')"
            alt=""
            aria-hidden="true"
          >
        </button>
        <label
          v-show="!binary.hasValue.value"
          class="btn btn-default input-file form-binary__select"
          :class="{ disabled: state.readonly || !record }"
          aria-label="Select"
          title="Select..."
          @dragover.prevent.stop
          @drop="void binary.dropFiles($event)"
        >
          <input
            type="file"
            :accept="binary.filters.value || undefined"
            :disabled="state.readonly || !record"
            @change="void selectFile($event)"
          >
          <img
            :src="iconUrl('tryton-search')"
            alt=""
            aria-hidden="true"
          >
        </label>
        <button
          v-show="binary.hasValue.value"
          class="btn btn-default form-binary__clear"
          type="button"
          aria-label="Clear"
          title="Clear"
          :disabled="state.readonly || !record"
          @click="void binary.clear()"
        >
          <img
            :src="iconUrl('tryton-clear')"
            alt=""
            aria-hidden="true"
          >
        </button>
      </span>
    </div>
  </div>
</template>
