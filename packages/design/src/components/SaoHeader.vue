<script setup lang="ts">
withDefaults(defineProps<{
  title: string
  subtitle?: string
  compact?: boolean
}>(), {
  subtitle: undefined,
  compact: false,
})
</script>

<template>
  <header
    class="sao-header"
    :data-compact="compact || undefined"
  >
    <hgroup>
      <h1>{{ title }}</h1>
      <p v-if="subtitle">
        {{ subtitle }}
      </p>
    </hgroup>
    <div v-if="$slots.actions">
      <slot name="actions" />
    </div>
  </header>
</template>
