<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Boolean).
import { computed, ref, watch } from 'vue'
import { useFormContext } from '../context'
import { scalarField } from './common'
import type { ScalarWidgetProps } from './common'

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))

const clientValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  return Boolean(adapter.value?.get(props.record))
})
const draft = ref(clientValue.value)
watch(clientValue, value => {
  if (draft.value !== value) draft.value = value
})

async function commit(): Promise<void> {
  if (!adapter.value || props.state.readonly) return
  await adapter.value.setClient(props.record, draft.value)
}

function modified(): boolean {
  if (!adapter.value) return false
  return clientValue.value !== draft.value
}

function guardReadonly(event: { preventDefault(): void }): void {
  if (props.state.readonly) event.preventDefault()
}

defineExpose({ commit, modified })
</script>

<template>
  <div class="form-boolean">
    <div
      class="input-group input-group-sm"
      style="width: 100%"
    >
      <input
        :id="controlId"
        v-model="draft"
        type="checkbox"
        class="form-control input-sm mousetrap"
        :name="field.name"
        :readonly="state.readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        @click="guardReadonly"
        @change="void commit()"
      >
    </div>
  </div>
</template>
