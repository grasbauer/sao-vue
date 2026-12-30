<script setup lang="ts">
/* global MouseEvent, Element */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import type { ViewScreen, WidgetRendererRegistry } from '../registry'
import type { ListFormView } from '../schema'
import SaoForm from '../form/FormView.vue'
import type { FormActionPorts } from '../form/state'
import { ListFormViewController } from './controller'
import type { ListFormEntry } from './controller'

const props = withDefaults(defineProps<{
  view: ListFormView
  screen: ViewScreen
  controller?: ListFormViewController
  ports?: FormActionPorts
  widgets?: WidgetRendererRegistry
}>(), {
  controller: undefined,
  ports: () => ({}),
  widgets: () => ({}),
})

const controller = props.controller ?? new ListFormViewController(props.view, props.screen, props.ports)
const rootRef = useTemplateRef('rootRef')
let unsubscribe: (() => void) | undefined

const entries = computed(() => {
  void controller.revision
  return controller.entries
})

function entryClasses(entry: ListFormEntry) {
  void controller.revision
  return {
    'list-form-item': true,
    'list-group-item': true,
    'list-group-item-selected': entry.record ? controller.isSelected(entry.record) : false,
    disabled: entry.record ? controller.isDisabled(entry.record) : false,
  }
}

function clickRow(index: number, event: MouseEvent) {
  const entry = controller.entries[index]
  if (!entry?.record) return
  if (controller.shouldIgnoreRowClick(event.target as Element | null, entry.record)) return
  void controller.selectRow(index, {
    shift: event.shiftKey,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
  })
}

onMounted(() => {
  controller.setRootElement(rootRef.value ?? null)
  void controller.display()
  unsubscribe = props.screen.subscribe?.(() => void controller.display())
})

onBeforeUnmount(() => {
  unsubscribe?.()
  controller.setRootElement(null)
})

defineExpose({
  controller,
  display: (state?: Parameters<ListFormViewController['display']>[0]) => controller.display(state),
  commit: () => controller.commit(),
  focus: (newRecord?: boolean, resetView?: boolean) => controller.focus(newRecord, resetView),
  reset: () => controller.reset(),
})
</script>

<template>
  <ul
    ref="rootRef"
    class="list-group list-form"
  >
    <li
      v-for="(entry, index) in entries"
      :key="index"
      :class="entryClasses(entry)"
      @click="clickRow(index, $event)"
    >
      <SaoForm
        :view="view"
        :screen="entry.screen"
        :controller="entry.controller"
        :ports="ports"
        :widgets="widgets"
      />
    </li>
  </ul>
</template>

<style scoped>
.list-form {
  list-style: none;
  margin: 0;
  overflow: auto;
  padding: 0;
}

.list-form-item {
  border: 1px solid var(--sao-border, #ddd);
  cursor: default;
  padding: 0.5rem;
}

.list-form-item + .list-form-item {
  border-top: 0;
}

.list-group-item-selected {
  background: var(--sao-selection, #eaf2ff);
}

.list-form-item.disabled {
  opacity: 0.55;
}
</style>
