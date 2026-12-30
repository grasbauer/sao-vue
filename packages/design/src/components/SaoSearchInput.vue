<script setup lang="ts">
defineOptions({ inheritAttrs: false })

withDefaults(defineProps<{
  label: string
  modelValue?: string
  placeholder?: string
}>(), {
  modelValue: '',
  placeholder: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

function onInput(event: { target: unknown }): void {
  emit('update:modelValue', (event.target as { value: string }).value)
}
</script>

<template>
  <input
    v-bind="$attrs"
    class="sao-input"
    :aria-label="label"
    :placeholder="placeholder"
    type="search"
    :value="modelValue"
    @input="onInput"
  >
</template>
