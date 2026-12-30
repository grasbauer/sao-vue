<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Text).
import { computed } from 'vue'
import { useFormContext } from '../context'
import { bc47, normalizeNewlines, scalarField, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'
import TranslationEditor from './TranslationEditor.vue'

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))

const clientValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  const value = adapter.value?.getClient(props.record)
  return normalizeNewlines(value === null || value === undefined ? '' : String(value))
})
const draft = useSyncedDraft(clientValue)

const spellLanguage = computed(() => {
  void controller.revision
  const spell = props.field.attributes.spell
  if (!spell) return undefined
  const evaluated = props.record.exprEval(spell)
  return typeof evaluated === 'string' && evaluated ? bc47(evaluated) : undefined
})
const translatable = computed(() => Boolean(props.field.attributes.translate))

async function commit(): Promise<void> {
  if (!adapter.value || props.state.readonly) return
  const value = normalizeNewlines(draft.value || '')
  const previous = adapter.value.getClient(props.record)
  const unchanged = value === normalizeNewlines(previous === null || previous === undefined ? '' : String(previous))
  await adapter.value.setClient(props.record, unchanged ? previous : value)
}

function modified(): boolean {
  if (!adapter.value) return false
  return clientValue.value !== normalizeNewlines(draft.value)
}

defineExpose({ commit, modified })
</script>

<template>
  <div class="form-text">
    <div class="input-group">
      <textarea
        :id="controlId"
        v-model="draft.value"
        class="form-control input-sm mousetrap sao-input"
        :name="field.name"
        :readonly="state.readonly"
        :required="state.required"
        :lang="spellLanguage"
        :spellcheck="spellLanguage ? 'true' : undefined"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        @change="void commit()"
      />
      <TranslationEditor
        v-if="translatable"
        v-bind="props"
        multiline
      />
    </div>
  </div>
</template>
