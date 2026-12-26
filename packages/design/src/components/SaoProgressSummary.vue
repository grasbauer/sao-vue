<script setup lang="ts">
import SaoProgressBar from './SaoProgressBar.vue'

defineProps<{
  value: number
  max: number
  text: string
  label?: string
}>()
</script>

<template>
  <div class="sao-progress-summary">
    <SaoProgressBar
      :label="label"
      :max="max"
      :value="value"
      small
    />
    <span>{{ text }}</span>
  </div>
</template>
