<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Selection).
import { computed, ref, watch } from 'vue'
import { useFormContext } from '../context'
import { scalarField } from './common'
import type { ScalarWidgetProps } from './common'
import { selectionKey, useSelectionOptions } from './selection'

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))
const { options, helps } = useSelectionOptions(props, adapter, controller)

const selectedValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  return adapter.value?.get(props.record)
})
const selectedKey = computed(() => selectionKey(selectedValue.value))
const draftKey = ref(selectedKey.value)
watch(selectedKey, value => {
  if (draftKey.value !== value) draftKey.value = value
})

function parseKey(key: string): unknown {
  try {
    return JSON.parse(key)
  } catch {
    return null
  }
}

const title = computed(() => {
  const value = selectedValue.value
  const help = helps.value[String(value)]
  const base = typeof props.field.attributes.help === 'string' ? props.field.attributes.help : ''
  if (base && typeof help === 'string' && help) return `${base}\n${help}`
  return typeof help === 'string' && help ? help : base || undefined
})

async function commit(): Promise<void> {
  if (!adapter.value || props.state.readonly) return
  await adapter.value.setClient(props.record, parseKey(draftKey.value))
}

function modified(): boolean {
  if (!adapter.value) return false
  return adapter.value.get(props.record) !== parseKey(draftKey.value)
}

defineExpose({ commit, modified })
</script>

<template>
  <div class="form-selection">
    <div
      class="input-group input-group-sm"
      style="width: 100%"
    >
      <select
        :id="controlId"
        v-model="draftKey"
        class="form-control input-sm mousetrap sao-input"
        :name="field.name"
        :disabled="state.readonly"
        :required="state.required"
        :title="title"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        @change="void commit()"
      >
        <option
          v-for="option in options"
          :key="selectionKey(option.value)"
          :value="selectionKey(option.value)"
          :disabled="option.disabled || undefined"
          :title="typeof helps[String(option.value)] === 'string' ? String(helps[String(option.value)]) : undefined"
        >
          {{ option.label }}
        </option>
      </select>
    </div>
  </div>
</template>
