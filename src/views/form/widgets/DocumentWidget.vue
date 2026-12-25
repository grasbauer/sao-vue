<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Document).
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { createObjectUrl, guessMimetype, revokeObjectUrl } from '../../../core/files'
import { useFormContext } from '../context'
import type { ScalarWidgetProps } from './common'
import { useBinaryWidget } from './binary'

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()
const binary = useBinaryWidget(props)

const contentUrl = ref<string | undefined>(undefined)
const contentMimetype = ref<string | undefined>(undefined)
const contentKey = ref(0)
let objectUrl: string | undefined
let loadSequence = 0

const height = computed(() => {
  const value = Number(props.field.attributes.height)
  return Number.isFinite(value) && value > 0 ? value : undefined
})
const width = computed(() => {
  const value = Number(props.field.attributes.width)
  return Number.isFinite(value) && value > 0 ? value : undefined
})
const contentStyle = computed(() => ({
  height: height.value ? `${height.value}px` : undefined,
  width: width.value ? `${width.value}px` : undefined,
}))

const tag = computed(() => {
  const mimetype = contentMimetype.value
  if (mimetype?.startsWith('image/')) return 'img'
  if (mimetype === 'application/pdf') return 'object'
  return 'iframe'
})

function revokeCurrent(): void {
  revokeObjectUrl(objectUrl)
  objectUrl = undefined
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
    const data = field?.getData ? await field.getData(props.record) : field?.get(props.record)
    if (sequence !== loadSequence) return

    revokeCurrent()
    if (!data) {
      contentUrl.value = undefined
      contentMimetype.value = undefined
      contentKey.value += 1
      return
    }

    const filenameValue = binary.filenameAdapter.value?.getClient(props.record)
    let mimetype = guessMimetype(filenameValue)
    if (mimetype === 'application/octet-binary') mimetype = ''
    contentMimetype.value = mimetype || undefined
    const url = createObjectUrl(data as Parameters<typeof createObjectUrl>[0], mimetype || undefined)
    objectUrl = url
    contentUrl.value = url
    contentKey.value += 1
  },
  { immediate: true },
)

function loaded(): void {
  revokeCurrent()
}

onBeforeUnmount(revokeCurrent)
</script>

<template>
  <div class="form-document">
    <img
      v-if="tag === 'img'"
      :key="contentKey"
      class="center-block form-document__content"
      :src="contentUrl"
      :style="contentStyle"
      alt=""
      @load="loaded"
    >
    <object
      v-else-if="tag === 'object'"
      :key="contentKey"
      class="center-block form-document__content"
      :data="contentUrl"
      :type="contentMimetype"
      :style="contentStyle"
      @load="loaded"
    />
    <iframe
      v-else
      :key="contentKey"
      class="center-block form-document__content"
      :src="contentUrl"
      sandbox=""
      :style="contentStyle"
      @load="loaded"
    />
  </div>
</template>
