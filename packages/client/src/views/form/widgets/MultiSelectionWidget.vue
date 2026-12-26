<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.MultiSelection).
import { computed, ref, watch } from 'vue'
import { useFormContext } from '../context'
import { scalarField } from './common'
import type { ScalarWidgetProps } from './common'
import { selectionKey, useSelectionOptions } from './selection'

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))
const { options, helps } = useSelectionOptions(props, adapter, controller, { nullable: false })

const selectedValues = computed(() => {
  void controller.revision
  void controller.displayVersion
  const value = adapter.value?.getEval(props.record) ?? adapter.value?.get(props.record)
  return Array.isArray(value) ? value : []
})
const selectedKeysText = computed(() => JSON.stringify(selectedValues.value.map(selectionKey)))
const draftKeys = ref<string[]>(JSON.parse(selectedKeysText.value) as string[])
watch(selectedKeysText, value => {
  const keys = JSON.parse(value) as string[]
  if (JSON.stringify(draftKeys.value) !== value) draftKeys.value = keys
})

function parseKey(key: string): unknown {
  try {
    return JSON.parse(key)
  } catch {
    return null
  }
}

function canonical(keys: readonly string[]): string {
  return JSON.stringify(keys.slice().sort())
}

function optionTitle(value: unknown): string | undefined {
  const help = helps.value[String(value)]
  if (typeof help !== 'string' || !help) return undefined
  const base = typeof props.field.attributes.help === 'string' ? props.field.attributes.help : ''
  return base ? `${base}\n${help}` : help
}

async function commit(): Promise<void> {
  if (!adapter.value || props.state.readonly) return
  await adapter.value.setClient(props.record, draftKeys.value.map(parseKey))
}

function modified(): boolean {
  if (!adapter.value) return false
  return canonical(selectedValues.value.map(selectionKey)) !== canonical(draftKeys.value)
}

function toggleOption(event: {
  readonly target: unknown
  preventDefault(): void
}): void {
  const target = event.target as { tagName?: string; value?: string } | null
  if (!target || target.tagName !== 'OPTION' || typeof target.value !== 'string') return
  event.preventDefault()
  const key = target.value
  const index = draftKeys.value.indexOf(key)
  if (index >= 0) draftKeys.value.splice(index, 1)
  else draftKeys.value.push(key)
  void commit()
}

function preventDefault(event: { preventDefault(): void }): void {
  event.preventDefault()
}

defineExpose({ commit, modified })
</script>

<template>
  <div class="form-multiselection">
    <div
      class="input-group input-group-sm"
      style="width: 100%"
    >
      <select
        :id="controlId"
        v-model="draftKeys"
        class="form-control input-sm mousetrap sao-input"
        :name="field.name"
        multiple
        :size="Math.max(2, options.length)"
        :disabled="state.readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        @mousedown="toggleOption"
        @mousemove="preventDefault"
        @change="void commit()"
      >
        <option
          v-for="option in options"
          :key="selectionKey(option.value)"
          :value="selectionKey(option.value)"
          :disabled="option.disabled || undefined"
          :title="optionTitle(option.value)"
        >
          {{ option.label }}
        </option>
      </select>
    </div>
  </div>
</template>
