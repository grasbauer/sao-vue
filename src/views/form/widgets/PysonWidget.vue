<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.PYSON).
import { computed } from 'vue'
import { Decoder, Encoder, stringify } from '../../../domain/pyson'
import { encodePysonSource } from '../../../domain/pyson/source'
import { iconUrl } from '../../../shell/assets'
import { useFormContext } from '../context'
import { evalNumberAttribute, recordLanguage, scalarField, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))
const encoder = new Encoder()
const decoder = new Decoder({}, true)

const encodedClientValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  const value = adapter.value?.getClient(props.record)
  return typeof value === 'string' ? value : ''
})

const clientValue = computed(() => {
  if (!encodedClientValue.value) return ''
  try {
    return stringify(decoder.decode(encodedClientValue.value)) ?? ''
  } catch {
    return ''
  }
})
const draft = useSyncedDraft(clientValue)

const inputSize = computed(() => {
  void controller.revision
  return evalNumberAttribute(props.record, props.field.attributes.size)
})

const encodedDraft = computed(() => encodePysonSource(draft.value, encoder))
const valid = computed(() => encodedDraft.value !== null)
const validationIcon = computed(() => iconUrl(valid.value ? 'tryton-ok' : 'tryton-error'))

async function commit(): Promise<void> {
  const field = adapter.value
  if (!field || props.state.readonly) return
  let value = encodedDraft.value
  const previous = field.getClient(props.record)
  if (value && typeof previous === 'string' && previous) {
    try {
      const canonical = encoder.encode(decoder.decode(previous))
      if (value === canonical) value = previous
    } catch {
      // Keep the newly encoded value when the stored value can not be decoded.
    }
  }
  await field.setClient(props.record, value)
}

function modified(): boolean {
  if (!adapter.value) return false
  return clientValue.value !== draft.value
}

defineExpose({ commit, modified })
</script>

<template>
  <div class="form-char form-pyson">
    <div
      class="input-group input-group-sm has-feedback"
      :style="{ width: inputSize ? `${inputSize + 5}ch` : '100%' }"
    >
      <input
        :id="controlId"
        v-model="draft.value"
        type="text"
        class="form-control input-sm mousetrap sao-input"
        :class="{ 'pyson-invalid': !valid }"
        :name="field.name"
        :maxlength="inputSize ?? undefined"
        :size="inputSize ?? undefined"
        :readonly="state.readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || !valid || undefined"
        :accesskey="accesskey"
        :lang="recordLanguage(record)"
        @change="void commit()"
      >
      <img
        class="icon form-control-feedback pyson-validation-icon"
        :src="validationIcon"
        :alt="valid ? '' : 'Invalid PYSON'"
        :data-valid="valid ? 'true' : 'false'"
      >
    </div>
  </div>
</template>
