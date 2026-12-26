<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, ref, watch } from 'vue'
import type { FormNode } from '../schema'
import { useFormContext } from './context'
import { evaluateImageState } from './state'

const props = defineProps<{
  node: FormNode
  widgetClasses?: readonly string[]
  help?: string
}>()

const { controller, ports } = useFormContext()

const asyncIconUrl = ref<string | undefined>(undefined)

const state = computed(() => {
  void controller.revision
  return evaluateImageState(props.node.attributes, controller.record)
})

let iconSeq = 0
watch(
  () => [props.node.attributes, controller.record, controller.revision] as const,
  async ([attrs, record]) => {
    if (!ports.getIconUrl || attrs.type === 'url' || attrs.type === 'color' || !record) {
      asyncIconUrl.value = undefined
      return
    }
    const seq = ++iconSeq
    let rawName: unknown = attrs.name
    if (typeof rawName === 'string' && Object.hasOwn(record.model.fields, rawName)) {
      rawName = record.model.fields[rawName].get(record)
    }
    const iconName = typeof rawName === 'string' ? rawName : ''
    const url = iconName ? await ports.getIconUrl(iconName) : undefined
    if (seq === iconSeq) asyncIconUrl.value = url
  },
  { immediate: true },
)

const resolvedSrc = computed(() => asyncIconUrl.value ?? state.value.src)
</script>

<template>
  <div
    v-show="!state.invisible"
    class="form-image_"
    :class="widgetClasses"
    :title="help"
  >
    <img
      class="center-block"
      :class="state.borderClass"
      :src="resolvedSrc"
      :width="`${state.size}px`"
      :height="`${state.size}px`"
      :style="state.backgroundColor ? { backgroundColor: state.backgroundColor } : undefined"
      alt=""
    >
  </div>
</template>
