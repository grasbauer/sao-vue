<script setup lang="ts">
defineProps<{
  title: string
  meta?: string
}>()
</script>

<template>
  <button
    class="sao-card"
    type="button"
  >
    <strong>{{ title }}</strong>
    <p v-if="meta">
      {{ meta }}
    </p>
    <slot />
    <footer v-if="$slots.counts">
      <slot name="counts" />
    </footer>
  </button>
</template>
