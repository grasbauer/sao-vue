<script setup lang="ts">
withDefaults(defineProps<{
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'
}>(), {
  tone: 'neutral',
})
</script>

<template>
  <span
    class="sao-status-badge"
    :data-tone="tone"
  >
    <slot />
  </span>
</template>
