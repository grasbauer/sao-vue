<script setup lang="ts">
withDefaults(defineProps<{
  type?: 'button' | 'submit' | 'reset'
}>(), {
  type: 'button',
})
</script>

<template>
  <button
    class="sao-button"
    :type="type"
  >
    <slot />
  </button>
</template>
