<script setup lang="ts">
import { computed } from 'vue'
import { iconUrl } from './assets'
import type { IconName } from './assets'

const props = withDefaults(defineProps<{
  name: IconName
  label?: string
  mirror?: boolean
}>(), { label: '' })

const url = computed(() => iconUrl(props.name))
</script>

<template>
  <img
    v-if="url"
    class="sao-icon"
    :class="{ 'sao-icon--mirror': mirror }"
    :src="url"
    :alt="label"
    width="24"
    height="24"
  >
</template>
