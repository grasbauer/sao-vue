<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import type { VNode } from 'vue'
import { resolveWidget } from '../registry'
import type { FormField } from '../schema'
import { useFormContext } from './context'
import { evaluateFieldWidgetState } from './state'

const props = defineProps<{
  node: FormField
  widgetClasses?: readonly string[]
  help?: string
}>()

const { controller, mnemonics, widgets, fieldSlot } = useFormContext()

const rootRef = useTemplateRef('rootRef')
const widgetRef = useTemplateRef('widgetRef')
let unregister: (() => void) | undefined

interface WidgetExpose {
  commit?(): void | Promise<void>
  modified?(): boolean
}

function exposedWidget(): WidgetExpose | undefined {
  return widgetRef.value as unknown as WidgetExpose | undefined
}

onMounted(() => {
  unregister = controller.registerWidget({
    name: props.node.name,
    element: () => rootRef.value,
    commit: () => exposedWidget()?.commit?.(),
    modified: () => exposedWidget()?.modified?.() ?? false,
  })
})

onBeforeUnmount(() => {
  unregister?.()
})

const state = computed(() => {
  void controller.revision
  return evaluateFieldWidgetState(props.node, controller.record, controller.screenReadonly)
})

const mnemonic = computed(() => mnemonics.byFieldNode.get(props.node))

const widgetComponent = computed(() =>
  resolveWidget(widgets, 'form', props.node.attributes.widget),
)

const displayValue = computed(() => {
  void controller.revision
  const record = controller.record
  if (!record || !Object.hasOwn(record.model.fields, props.node.name)) return ''
  const raw = record.model.fields[props.node.name].getClient(record)
  return raw === null || raw === undefined ? '' : String(raw)
})

const wrapperStyle = computed(() => {
  const style: Record<string, string> = {}
  const { height, width } = props.node.attributes
  if (typeof height === 'number' && Number.isFinite(height)) {
    style.minHeight = `${height}px`
  }
  if (typeof width === 'number' && Number.isFinite(width)) {
    style.minWidth = `${width}px`
  }
  return style
})

const SlotRenderer = () => {
  if (!fieldSlot) return null
  const rendered = fieldSlot({
    field: props.node,
    record: controller.record,
    state: state.value,
    labelId: mnemonic.value?.labelId,
    controlId: mnemonic.value?.controlId,
    accesskey: mnemonic.value?.accesskey,
  }) as VNode[] | VNode
  return rendered
}
</script>

<template>
  <div
    v-show="!state.invisible"
    ref="rootRef"
    class="form-field"
    :class="[
      widgetClasses,
      {
        readonly: state.readonly,
        required: !state.readonly && state.required,
        'has-error': state.invalid,
        'has-warning': state.modified,
      },
    ]"
    :style="wrapperStyle"
    :title="help"
    :data-field-name="node.name"
    :data-widget="node.attributes.widget || ''"
  >
    <component
      :is="widgetComponent"
      v-if="widgetComponent && controller.record"
      ref="widgetRef"
      :field="node"
      :record="controller.record"
      :state="state"
      :label-id="mnemonic?.labelId"
      :control-id="mnemonic?.controlId"
      :accesskey="mnemonic?.accesskey"
    />
    <SlotRenderer v-else-if="fieldSlot" />
    <input
      v-else
      :id="mnemonic?.controlId"
      type="text"
      class="sao-input form-field__input"
      :name="node.name"
      :value="displayValue"
      :readonly="state.readonly"
      :required="state.required"
      :aria-labelledby="mnemonic?.labelId"
      :aria-invalid="state.invalid || undefined"
      :accesskey="mnemonic?.accesskey"
    >
    <span
      v-if="mnemonic?.accesskey"
      :data-accesskey="mnemonic.accesskey"
    />
  </div>
</template>
