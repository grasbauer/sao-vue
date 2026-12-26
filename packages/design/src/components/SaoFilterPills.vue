<script setup lang="ts">
import SaoButton from './SaoButton.vue'

defineProps<{
  options: string[]
  modelValue: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()
</script>

<template>
  <div class="sao-filter-pills">
    <SaoButton
      v-for="option in options"
      :key="option"
      :aria-pressed="option === modelValue ? 'true' : 'false'"
      @click="emit('update:modelValue', option)"
    >
      {{ option }}
    </SaoButton>
  </div>
</template>
