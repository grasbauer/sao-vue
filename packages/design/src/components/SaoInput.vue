<script setup lang="ts">
defineOptions({ inheritAttrs: false })

withDefaults(defineProps<{
  modelValue?: string | number
  numeric?: boolean
  type?: string
}>(), {
  modelValue: '',
  numeric: false,
  type: 'text',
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
    :data-numeric="numeric || undefined"
    :inputmode="numeric ? 'decimal' : undefined"
    :type="type"
    :value="modelValue"
    @input="onInput"
  >
</template>
