<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { onBeforeUnmount, ref, watch } from 'vue'
import type { IconFactory } from './icons'

const props = defineProps<{
  factory: IconFactory
  name: string | null | undefined
  label?: string
}>()

const url = ref<string | null>(null)
let generation = 0
watch(() => [props.factory, props.name] as const, ([factory, name]) => {
  const current = ++generation
  url.value = null
  if (!name) return
  void factory.getIconUrl(name).then(resolved => {
    if (current === generation) url.value = resolved
  })
}, { immediate: true })
onBeforeUnmount(() => { generation += 1 })
</script>

<template>
  <img
    v-if="url"
    class="sao-icon"
    :src="url"
    :alt="label ?? ''"
    width="24"
    height="24"
  >
  <span
    v-else
    class="sao-icon"
    data-empty
    aria-hidden="true"
  />
</template>

<style scoped>
.sao-icon {
  block-size: 1.25rem;
  inline-size: 1.25rem;
  object-fit: contain;
  vertical-align: text-bottom;
}

.sao-icon[data-empty] {
  display: inline-block;
}
</style>
