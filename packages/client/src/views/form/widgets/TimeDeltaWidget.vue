<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.TimeDelta).
import { computed } from 'vue'
import { useFormContext } from '../context'
import { scalarField, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))

const clientValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  const value = adapter.value?.getClient(props.record)
  return value === null || value === undefined ? '' : String(value)
})
const draft = useSyncedDraft(clientValue)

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
  <div class="form-timedelta">
    <input
      :id="controlId"
      v-model="draft.value"
      type="text"
      class="form-control input-sm mousetrap sao-input"
      :name="field.name"
      :readonly="state.readonly"
      :required="state.required"
      :aria-labelledby="labelId"
      :aria-invalid="state.invalid || undefined"
      :accesskey="accesskey"
      @change="void commit()"
    >
  </div>
</template>
