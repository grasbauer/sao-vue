<script setup lang="ts">
defineProps<{
  primary: string
  secondary?: string
}>()
</script>

<template>
  <section class="sao-summary-bar">
    <strong>{{ primary }}</strong>
    <span v-if="secondary">· {{ secondary }}</span>
  </section>
</template>
