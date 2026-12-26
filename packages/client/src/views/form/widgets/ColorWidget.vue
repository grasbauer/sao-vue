<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Color).
import { computed } from 'vue'
import { useFormContext } from '../context'
import { evalNumberAttribute, scalarField, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'

const props = defineProps<ScalarWidgetProps>()
const { controller, ports } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))

const clientValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  const value = adapter.value?.getClient(props.record)
  return value === null || value === undefined ? '' : String(value)
})
const draft = useSyncedDraft(clientValue)

const inputSize = computed(() => {
  void controller.revision
  return evalNumberAttribute(props.record, props.field.attributes.size)
})
const groupStyle = computed(() => ({
  width: inputSize.value ? `${inputSize.value + 5}ch` : '100%',
}))
const pickerValue = computed(() => /^#[0-9a-fA-F]{6}$/.test(draft.value) ? draft.value : '#000000')
const pickerTitle = computed(() => {
  const label = typeof props.field.attributes.string === 'string' ? props.field.attributes.string : props.field.name
  const message = ports.gettext?.('Select a color for "%1"') ?? 'Select a color for "%1"'
  return message.replace('%1', label)
})

function colorChanged(event: { readonly target: unknown }): void {
  draft.value = (event.target as { value: string }).value
  void commit()
}

async function commit(): Promise<void> {
  if (!adapter.value || props.state.readonly) return
  await adapter.value.setClient(props.record, draft.value)
}

function modified(): boolean {
  if (!adapter.value) return false
  return clientValue.value !== draft.value
}

defineExpose({ commit, modified })
</script>

<template>
  <div class="form-color">
    <div
      class="input-group input-group-sm"
      :style="groupStyle"
    >
      <input
        :id="controlId"
        v-model="draft.value"
        type="text"
        class="form-control input-sm mousetrap sao-input"
        :name="field.name"
        :maxlength="inputSize ?? undefined"
        :size="inputSize ?? undefined"
        :readonly="state.readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        @change="void commit()"
      >
      <span class="input-group-btn">
        <input
          type="color"
          class="btn btn-default btn-sm form-color__picker"
          :value="pickerValue"
          :title="pickerTitle"
          :disabled="state.readonly"
          tabindex="-1"
          @change="colorChanged"
        >
      </span>
    </div>
  </div>
</template>
