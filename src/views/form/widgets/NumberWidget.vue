<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Integer and Sao.View.Form.Float).
import { computed, nextTick, ref, watchEffect } from 'vue'
import type { DataRecordLike } from '../../../data/types'
import { useFormContext } from '../context'
import { recordLanguage, scalarField, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'

type Digits = readonly [integer: number | null, fraction: number | null]
type FieldSymbol = readonly [symbol: string, position: number]

interface NumericAdapter {
  get(record: DataRecordLike): unknown
  getClient(record: DataRecordLike, factor?: number, grouping?: boolean): unknown
  setClient(record: DataRecordLike, value: unknown, forceChange?: boolean, factor?: number): void | Promise<void>
  digits?(record: DataRecordLike, factor?: number): Digits | undefined
  loadDigits?(record: DataRecordLike, factor?: number): Promise<Digits | undefined>
  getSymbol?(record: DataRecordLike, symbol: string): Promise<FieldSymbol>
  convert?(value: unknown): unknown
}

const props = defineProps<ScalarWidgetProps>()
const { controller } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field) as unknown as NumericAdapter | undefined)
interface NumberInputElement {
  focus(): void
  checkValidity(): boolean
}

const formattedInput = ref<NumberInputElement | null>(null)
const numberInput = ref<NumberInputElement | null>(null)
const editing = ref(false)

const factor = computed(() => Number(props.field.attributes.factor || 1))
const grouping = computed(() => Boolean(Number(props.field.attributes.grouping ?? 1)))
const widgetType = computed(() => {
  const widget = typeof props.field.attributes.widget === 'string' ? props.field.attributes.widget : ''
  const type = widget === 'numeric' ? 'float' : widget === 'timestamp' ? 'datetime' : widget
  return type || String(scalarField(props.record, props.field)?.description.type ?? '')
})
const isInteger = computed(() => widgetType.value === 'integer')

const digits = computed(() => {
  void controller.revision
  void controller.displayVersion
  return adapter.value?.digits?.(props.record, factor.value)
})

watchEffect(() => {
  void controller.revision
  void controller.displayVersion
  void adapter.value?.loadDigits?.(props.record, factor.value)
})

function numericValue(value: unknown): number {
  if (typeof value === 'number') return value
  if (value && typeof value === 'object' && 'toString' in value) return Number(String(value))
  return Number(value)
}

const clientRawValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  const field = adapter.value
  if (!field) return ''
  const value = field.get(props.record)
  if (value === null || value === undefined) return ''
  if (factor.value === 1 && typeof value === 'object' && 'kind' in value) return String(value)
  const multiplied = numericValue(value) * factor.value
  const precision = digits.value?.[1]
  if (precision !== undefined && precision !== null) {
    return multiplied.toFixed(Math.max(0, Math.min(100, precision)))
  }
  return String(multiplied)
})

const formattedValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  const value = adapter.value?.getClient(props.record, factor.value, grouping.value)
  return value === null || value === undefined ? '' : String(value)
})

const rawDraft = useSyncedDraft(clientRawValue)
const formattedDraft = useSyncedDraft(formattedValue)

const width = computed(() => {
  if (isInteger.value) return Number(props.field.attributes.width || 8)
  const fallback: readonly [number, number] = [16, 2]
  const current: Digits = digits.value ?? [null, null]
  return current.reduce<number>((total, value, index) => total + (value ?? fallback[index]), 0)
})

const step = computed(() => {
  if (isInteger.value) return '1'
  const fraction = digits.value?.[1]
  return fraction !== undefined && fraction !== null
    ? Math.pow(10, -fraction).toFixed(Math.max(0, fraction))
    : 'any'
})

const maximum = computed(() => {
  if (isInteger.value) return undefined
  const current = digits.value
  if (!current || current[0] === null) return undefined
  let max = '9'.repeat(current[0])
  if (current[1] !== null) max += `.${'9'.repeat(current[1])}`
  else max += '1'
  return max
})

const minimum = computed(() => maximum.value ? `-${maximum.value}` : undefined)

const symbol = ref<FieldSymbol>(['', 1])
let symbolEpoch = 0
watchEffect(() => {
  void controller.revision
  void controller.displayVersion
  const epoch = ++symbolEpoch
  const name = props.field.attributes.symbol
  const field = adapter.value
  if (typeof name !== 'string' || !name || !field?.getSymbol) {
    symbol.value = ['', 1]
    return
  }
  void field.getSymbol(props.record, name).then(result => {
    if (epoch === symbolEpoch) symbol.value = result
  }, () => {
    if (epoch === symbolEpoch) symbol.value = ['', 1]
  })
})

const startSymbol = computed(() => symbol.value[1] < 0.5 ? symbol.value[0] : '')
const endSymbol = computed(() => symbol.value[1] >= 0.5 ? symbol.value[0] : '')

function convert(value: unknown): unknown {
  const field = adapter.value
  if (field?.convert) return field.convert(value)
  if (value === '' || value === null || value === undefined) return null
  const number = isInteger.value ? parseInt(String(value), 10) : Number(value)
  return Number.isNaN(number) ? null : number
}

function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'object' && 'kind' in value) return String(value)
  return JSON.stringify(value) ?? String(value)
}

async function startEditing(): Promise<void> {
  if (props.state.readonly) return
  editing.value = true
  await nextTick()
  numberInput.value?.focus()
}

function finishEditing(): void {
  if (!numberInput.value || numberInput.value.checkValidity()) {
    editing.value = false
  }
}

async function commit(): Promise<void> {
  const field = adapter.value
  if (!field || props.state.readonly) return
  await field.setClient(props.record, rawDraft.value, undefined, factor.value)
}

function modified(): boolean {
  if (!adapter.value) return false
  return canonical(convert(clientRawValue.value)) !== canonical(convert(rawDraft.value))
}

defineExpose({ commit, modified })
</script>

<template>
  <div :class="isInteger ? 'form-integer' : 'form-float'">
    <div
      class="input-group input-group-sm"
      :style="{ width: `${width + 5}ch` }"
    >
      <span
        v-if="startSymbol"
        class="input-group-addon symbol symbol-start"
      >{{ startSymbol }}</span>
      <input
        v-show="!editing"
        :id="controlId"
        ref="formattedInput"
        v-model="formattedDraft.value"
        type="text"
        class="form-control input-sm mousetrap sao-input form-number__text"
        :name="field.name"
        :style="{ width: `${width}ch` }"
        :readonly="state.readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        :lang="recordLanguage(record)"
        @focusin="void startEditing()"
      >
      <input
        v-show="editing"
        ref="numberInput"
        v-model="rawDraft.value"
        type="number"
        class="form-control input-sm mousetrap sao-input form-number__input"
        :name="field.name"
        :style="{ width: `${width + 5}ch` }"
        :step="step"
        :max="maximum"
        :min="minimum"
        :readonly="state.readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :lang="recordLanguage(record)"
        @change="void commit()"
        @focusout="finishEditing"
      >
      <span
        v-if="endSymbol"
        class="input-group-addon symbol symbol-end"
      >{{ endSymbol }}</span>
    </div>
  </div>
</template>
