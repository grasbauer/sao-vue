<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  value: number
  max?: number
  small?: boolean
  label?: string
}>(), {
  max: 100,
  small: false,
  label: 'Progress',
})

const percent = computed(() => {
  if (props.max <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((props.value / props.max) * 100)))
})
</script>

<template>
  <span
    class="sao-progress"
    :data-size="small ? 'small' : undefined"
    role="progressbar"
    :aria-label="label"
    :aria-valuemax="max"
    :aria-valuemin="0"
    :aria-valuenow="value"
  >
    <span :style="{ width: `${percent}%` }" />
  </span>
</template>
