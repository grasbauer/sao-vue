<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Password).
import { computed, ref } from 'vue'
import { useFormContext } from '../context'
import { evalNumberAttribute, scalarField, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'

const props = defineProps<ScalarWidgetProps>()
const { controller, ports } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))
const visible = ref(false)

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
const buttonLabel = computed(() => visible.value
  ? ports.gettext?.('Hide') ?? 'Hide'
  : ports.gettext?.('Show') ?? 'Show')

function toggleVisibility(): void {
  visible.value = !visible.value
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
  <div class="form-password">
    <div
      class="input-group input-group-sm"
      :style="groupStyle"
    >
      <input
        :id="controlId"
        v-model="draft.value"
        :type="visible ? 'text' : 'password'"
        class="form-control input-sm mousetrap sao-input"
        :name="field.name"
        :autocomplete="visible ? 'off' : undefined"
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
        <button
          type="button"
          class="btn btn-default btn-sm form-control"
          :title="buttonLabel"
          :disabled="state.readonly"
          @click="toggleVisibility"
        >{{ buttonLabel }}</button>
      </span>
    </div>
  </div>
</template>
