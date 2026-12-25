<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed } from 'vue'
import type { ViewRendererRegistry, ViewScreen } from './registry'
import type { ViewDescriptor } from './schema'

const props = defineProps<{
  view: ViewDescriptor | null
  screen: ViewScreen
  renderers: ViewRendererRegistry
}>()

const renderer = computed(() => props.view ? props.renderers[props.view.type] : undefined)
</script>

<template>
  <component
    :is="renderer"
    v-if="view && renderer"
    :key="JSON.stringify([view.type, view.id])"
    :view="view"
    :screen="screen"
  />
  <slot
    v-else-if="view"
    name="unregistered"
    :view="view"
  />
</template>
