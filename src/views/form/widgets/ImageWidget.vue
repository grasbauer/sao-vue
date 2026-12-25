<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Image).
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { imageMaxSize, imageUrl, revokeObjectUrl, transparentImageUrl } from '../../../core/files'
import { iconUrl } from '../../../shell/assets'
import { useFormContext } from '../context'
import type { ScalarWidgetProps } from './common'
import { useBinaryWidget } from './binary'

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()
const binary = useBinaryWidget(
  props,
  'image/png,image/jpeg,image/gif,.png,.jpg,.gif,.tif,.xpm',
)

const previewUrl = ref(transparentImageUrl)
const previewError = ref(false)
let objectUrl: string | undefined
let loadSequence = 0

const height = computed(() => Number(props.field.attributes.height) || 100)
const width = computed(() => Number(props.field.attributes.width) || 300)
const borderClass = computed(() => {
  if (props.field.attributes.border === 'rounded') return 'img-rounded'
  if (props.field.attributes.border === 'circle') return 'img-circle'
  return undefined
})

function replacePreview(url: string): void {
  if (objectUrl && objectUrl !== url) revokeObjectUrl(objectUrl)
  objectUrl = url.startsWith('blob:') ? url : undefined
  previewUrl.value = url
}

watch(
  () => [
    props.record,
    controller.revision,
    controller.displayVersion,
    binary.operationVersion.value,
  ] as const,
  async () => {
    const sequence = ++loadSequence
    const field = binary.adapter.value
    if (!field) {
      replacePreview(transparentImageUrl)
      return
    }
    const value = field.getClient(props.record)
    let data: unknown = null
    if (value && !(typeof value === 'number' && value > imageMaxSize)) {
      data = field.getData ? await field.getData(props.record) : value
    }
    if (sequence !== loadSequence) return
    previewError.value = false
    replacePreview(imageUrl(data as Uint8Array | string | null | undefined))
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  revokeObjectUrl(objectUrl)
})

type FileInput = Parameters<typeof binary.uploadInput>[0]
type BinaryDragEvent = Parameters<typeof binary.dropFiles>[0]

async function selectFile(event: { target: unknown }): Promise<void> {
  await binary.uploadInput(event.target as FileInput)
}

async function drop(event: BinaryDragEvent): Promise<void> {
  if (props.state.readonly) return
  await binary.dropFiles(event)
}

function previewFailed(): void {
  previewError.value = true
}
</script>

<template>
  <div
    class="form-image thumbnail"
    @dragover.prevent.stop
    @drop="void drop($event)"
  >
    <img
      class="center-block form-image__preview"
      :class="borderClass"
      :src="previewUrl"
      :style="{ maxHeight: `${height}px`, maxWidth: `${width}px`, height: 'auto', width: 'auto' }"
      alt=""
      @error="previewFailed"
    >
    <div
      v-if="!field.attributes.readonly"
      class="text-center caption"
    >
      <div
        class="btn-group form-image__toolbar"
        role="group"
      >
        <button
          v-show="binary.hasValue.value"
          class="btn btn-default form-image__save"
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
          class="btn btn-default input-file form-image__select"
          :class="{ disabled: state.readonly || !record }"
          aria-label="Select"
          title="Select..."
          @dragover.prevent.stop
          @drop="void drop($event)"
        >
          <input
            type="file"
            :accept="binary.filters.value"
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
          class="btn btn-default form-image__clear"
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
      </div>
    </div>
    <span
      v-if="previewError"
      class="form-image__preview-error"
      aria-hidden="true"
    />
  </div>
</template>
