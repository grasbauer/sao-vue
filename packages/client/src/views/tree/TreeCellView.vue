<script setup lang="ts">
/* global Event, HTMLInputElement, HTMLElement, KeyboardEvent */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, provide, ref, watch } from 'vue'
import type { DataRecord } from '@sao-vue/sdk'
import { FORM_CONTEXT_KEY } from '../form/context'
import type { FormContext } from '../form/context'
import type { FormViewController } from '../form/controller'
import { evaluateFieldWidgetState } from '../form/state'
import { scalarFormWidgetRegistry } from '../form/widgets'
import type { FormField } from '../schema'
import { BinaryTreeColumn, Many2OneTreeColumn, ReferenceTreeColumn } from './columns'
import type { TreeCellState, TreeColumn } from './columns'
import { treeEditorFor } from './editors'

const props = defineProps<{
  column: TreeColumn
  record: DataRecord
  revision: number
  editable?: boolean
  active?: boolean
}>()

const emit = defineEmits<{
  'editor-key': [event: KeyboardEvent]
}>()

const state = ref<TreeCellState | null>(null)
const widgetRef = ref<{ commit?: () => void | Promise<void> } | null>(null)

async function render() {
  state.value = await props.column.render(props.record)
}

async function toggleBoolean(event: Event) {
  if (!props.editable) return
  const input = event.target as HTMLInputElement
  await props.column.field?.setClient(props.record, input.checked)
  await render()
}

function openRecord() {
  if (props.column instanceof Many2OneTreeColumn || props.column instanceof ReferenceTreeColumn) {
    props.column.open(props.record)
  }
}

function saveBinary() {
  if (props.column instanceof BinaryTreeColumn) void props.column.saveAs(props.record)
}

const imageStyle = computed(() => {
  const height = Number(props.column.attributes.height ?? 100)
  const width = Number(props.column.attributes.width ?? 300)
  return {
    maxHeight: `${Number.isFinite(height) ? height : 100}px`,
    maxWidth: `${Number.isFinite(width) ? width : 300}px`,
  }
})

const isBinary = computed(() => props.column instanceof BinaryTreeColumn)

const editorNode = computed<FormField>(() => ({
  type: 'field',
  name: props.column.name,
  excluded: false,
  attributes: {
    ...props.column.attributes,
    widget: props.column.attributes.widget ?? 'char',
  },
}))

const editorReadonly = computed(() => !props.editable)

const editorState = computed(() => {
  void props.revision
  const field = props.column.field
  if (field) field.setState(props.record)
  return evaluateFieldWidgetState(editorNode.value, props.record, editorReadonly.value)
})

const editorComponent = computed(() => treeEditorFor(props.column.attributes.widget ?? 'char'))

const treeFormController = {
  get revision() { return props.revision },
  get displayVersion() { return props.revision },
  get record() { return props.record },
  idPrefix: `sao-tree-editor-${props.column.name}`,
  get screenReadonly() { return editorReadonly.value },
  async display() {},
} as unknown as FormViewController

provide<FormContext>(FORM_CONTEXT_KEY, {
  controller: treeFormController,
  mnemonics: {
    byLabelNode: new Map(),
    byFieldNode: new Map(),
  },
  widgets: scalarFormWidgetRegistry,
  ports: {},
})

async function forwardEditorKey(event: KeyboardEvent) {
  if (!['Tab', 'ArrowUp', 'ArrowDown', 'Escape', 'Enter'].includes(event.key)) return
  if ((event.currentTarget as HTMLElement | null)?.querySelector('.dropdown-menu')) return
  event.preventDefault()
  event.stopPropagation()
  await widgetRef.value?.commit?.()
  emit('editor-key', event)
}

watch(() => [props.record, props.revision], render, { immediate: true })
</script>

<template>
  <span
    v-if="active && editorComponent"
    class="widget-editable"
    @keydown="forwardEditorKey"
  >
    <component
      :is="editorComponent"
      ref="widgetRef"
      :field="editorNode"
      :record="record"
      :state="editorState"
    />
  </span>
  <span
    v-else-if="state && !state.invisible"
    :class="column.className"
    :title="state.title"
    tabindex="0"
  >
    <input
      v-if="state.kind === 'boolean'"
      type="checkbox"
      :checked="state.checked"
      :disabled="!editable || state.readonly"
      @click.stop
      @change="toggleBoolean"
    >
    <a
      v-else-if="state.kind === 'link'"
      class="tree-relation-link"
      href="#"
      @click.prevent.stop="openRecord"
    >{{ state.text }}</a>
    <img
      v-else-if="state.kind === 'image'"
      class="column-image-value"
      :src="state.image ?? undefined"
      :style="imageStyle"
      alt=""
    >
    <span
      v-else-if="state.kind === 'progress'"
      class="tree-progress"
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="state.progress"
    >
      <span
        class="tree-progress-bar"
        :style="{ width: `${state.progress ?? 0}%` }"
      >{{ state.text }}</span>
    </span>
    <template v-else>
      <span>{{ state.text }}</span>
      <button
        v-if="isBinary && state.text"
        type="button"
        class="btn btn-default btn-sm tree-binary-save"
        title="Save As..."
        @click.stop="saveBinary"
      >
        ⬇
      </button>
    </template>
  </span>
</template>

<style scoped>
.tree-relation-link {
  color: var(--sao-info);
  text-decoration: none;
}
.tree-relation-link:hover,
.tree-relation-link:focus-visible {
  color: var(--sao-text);
  text-decoration: underline;
}
</style>
