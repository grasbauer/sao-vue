<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Char).
import { computed } from 'vue'
import { useFormContext } from '../context'
import { evalNumberAttribute, recordLanguage, scalarField, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'
import TranslationEditor from './TranslationEditor.vue'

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

const inputSize = computed(() => {
  void controller.revision
  return evalNumberAttribute(props.record, props.field.attributes.size)
})

const groupStyle = computed(() => ({
  width: inputSize.value ? `${inputSize.value + 5}ch` : '100%',
}))

const autocomplete = computed(() => {
  const value = props.field.attributes.autocomplete
  if (Array.isArray(value)) return value.length > 0
  return Boolean(value && typeof value === 'object' && Object.keys(value).length)
})

const completionValues = computed(() => {
  void controller.revision
  void controller.displayVersion
  if (!autocomplete.value) return [] as unknown[]
  const autocompletion = (props.record as { autocompletion?: Record<string, unknown[]> }).autocompletion
  return autocompletion?.[props.field.name] ?? []
})

const datalistId = computed(() => `${props.controlId || `${controller.idPrefix}-${props.field.name}`}-completion`)
const translatable = computed(() => Boolean(props.field.attributes.translate))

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
  <div class="form-char">
    <div
      class="input-group input-group-sm"
      :style="groupStyle"
    >
      <input
        :id="controlId"
        v-model="draft.value"
        type="text"
        class="form-control input-sm mousetrap sao-input"
        :class="{ 'form-char--autocomplete': autocomplete }"
        :name="field.name"
        :list="autocomplete ? datalistId : undefined"
        :autocomplete="autocomplete ? 'off' : undefined"
        :maxlength="inputSize ?? undefined"
        :size="inputSize ?? undefined"
        :readonly="state.readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        :lang="recordLanguage(record)"
        @change="void commit()"
      >
      <TranslationEditor
        v-if="translatable"
        v-bind="props"
      />
    </div>
    <datalist
      v-if="autocomplete"
      :id="datalistId"
    >
      <option
        v-for="(value, index) in completionValues"
        :key="index"
        :value="String(value)"
      />
    </datalist>
  </div>
</template>
