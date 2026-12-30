<script setup lang="ts">
/* global MouseEvent, Event, HTMLInputElement, KeyboardEvent, Element, DragEvent, HTMLElement, Node, document, window, IntersectionObserver, ResizeObserver */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DataRecord } from '@sao-vue/sdk'
import type { ViewScreen } from '../registry'
import type { TreeView as TreeDescriptor } from '../schema'
import TreeAffixView from './TreeAffixView.vue'
import TreeCellView from './TreeCellView.vue'
import {
  SELECTION_NONE,
  SELECTION_MULTIPLE,
  TreeViewController,
} from './controller'
import type { TreeRow } from './controller'
import {
  ButtonTreeColumn,
  TreeColumn,
} from './columns'
import type { AnyTreeColumn } from './columns'
import { iconUrl } from '../../shell/assets'

const props = withDefaults(defineProps<{
  view: TreeDescriptor
  screen: ViewScreen
  controller?: TreeViewController
  ports?: ConstructorParameters<typeof TreeViewController>[2]
}>(), {
  controller: undefined,
  ports: () => ({}),
})

const controller = props.controller ?? new TreeViewController(props.view, props.screen, props.ports)
const rootRef = ref<HTMLElement>()
const scrollRef = ref<HTMLElement>()
const moreRef = ref<HTMLElement>()
const leadingHeader = ref<HTMLElement>()
const selectionHeader = ref<HTMLElement>()
let unsubscribe: (() => void) | undefined

const leadingWidth = ref(0)
const selectionWidth = ref(0)
const headerHeight = ref(0)
const pinsCrowdViewport = ref(false)
const moreColumns = ref(false)

interface FlatRow {
  readonly row: TreeRow
  readonly depth: number
}

const flatRows = computed<FlatRow[]>(() => {
  void controller.revision
  const result: FlatRow[] = []
  const append = (rows: readonly TreeRow[], depth: number) => {
    for (const row of rows) {
      result.push({ row, depth })
      if (row.expanded) append(row.rows, depth + 1)
    }
  }
  append(controller.rows, 0)
  return result
})

const summaries = computed(() => {
  void controller.revision
  return controller.summaries.filter(summary => summary.column.visible)
})

const selectionActions = computed(() => {
  void controller.revision
  if (!controller.selectedRecords.length) return []
  return controller.multipleButtons
    .map(button => ({ button, ...multipleButtonStates(button) }))
    .filter(action => !action.invisible)
})

const hasMore = computed(() => {
  void controller.revision
  return controller.rows.length < controller.rootRecords.length
})

const visibleColumnEntries = computed(() => {
  void controller.revision
  return controller.columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => column.visible)
})

const identityColumnIndex = computed(() =>
  visibleColumnEntries.value.find(({ column }) => fieldColumn(column))?.index,
)

const hasLeadingColumn = computed(() => {
  void controller.revision
  return controller.draggable || controller.optionalColumns.length > 0
})

function measureOverflow() {
  const scroll = scrollRef.value
  // scrollLeft is negative in right-to-left layouts
  moreColumns.value = !!scroll && scroll.scrollWidth - scroll.clientWidth - Math.abs(scroll.scrollLeft) > 1
}

watch([scrollRef, leadingHeader, selectionHeader, identityColumnIndex], ([scroll, leading, selection], _, onCleanup) => {
  const identity = scroll?.querySelector('thead .pinned-identity')
  const measure = () => {
    leadingWidth.value = leading?.getBoundingClientRect().width ?? 0
    selectionWidth.value = selection?.getBoundingClientRect().width ?? 0
    headerHeight.value = selection?.getBoundingClientRect().height ?? 0
    const viewportWidth = scroll?.clientWidth ?? 0
    const pinnedWidth = leadingWidth.value + selectionWidth.value + (identity?.getBoundingClientRect().width ?? 0)
    pinsCrowdViewport.value = viewportWidth > 0 && pinnedWidth > viewportWidth * 2 / 3
    measureOverflow()
  }
  measure()
  if (typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(measure)
  for (const element of [scroll, scroll?.querySelector('table'), leading, selection, identity]) {
    if (element) observer.observe(element)
  }
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

const optionalMenuOpen = ref(false)

function fieldColumn(column: AnyTreeColumn): TreeColumn | undefined {
  return column instanceof TreeColumn ? column : undefined
}

function buttonColumn(column: AnyTreeColumn): ButtonTreeColumn | undefined {
  return column instanceof ButtonTreeColumn ? column : undefined
}

function summaryFor(column: AnyTreeColumn) {
  const field = fieldColumn(column)
  return field ? summaries.value.find(summary => summary.column === field) : undefined
}

function selectRow(row: TreeRow, event: MouseEvent) {
  controller.selectRow(row, {
    shift: event.shiftKey,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
  })
}

async function focusEditedInput() {
  await nextTick()
  const editable = rootRef.value?.querySelector(
    'td.edited input:not([readonly]):not([disabled]):not([type="hidden"]), ' +
    'td.edited select:not([disabled]), ' +
    'td.edited textarea:not([readonly]):not([disabled]), ' +
    'td.edited [tabindex="0"]',
  )
  if (editable instanceof HTMLElement) editable.focus()
}

watch(() => {
  void controller.revision
  const row = controller.editedRow
  return row ? `${row.path}:${row.editedColumn ?? ''}` : ''
}, key => {
  if (key) void focusEditedInput()
}, { flush: 'post' })

function clickCell(row: TreeRow, columnIndex: number, event: MouseEvent) {
  if (!controller.editable) return
  const target = event.target as Element | null
  if (target?.closest('.widget-editable')) return
  controller.selectRow(row, {
    shift: event.shiftKey,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
  })
  controller.editCell(row, columnIndex)
  void focusEditedInput()
}

function editorKey(row: TreeRow, columnIndex: number, event: KeyboardEvent) {
  void controller.editKeyPress(row, columnIndex, event).then(focusEditedInput)
}

function columnStyle(column: AnyTreeColumn) {
  const field = fieldColumn(column)
  return field ? { width: controller.widthStyle(field) } : undefined
}

function startResize(event: MouseEvent, column: AnyTreeColumn) {
  const field = fieldColumn(column)
  if (!field) return
  event.preventDefault()
  event.stopPropagation()
  const header = (event.target as HTMLElement).closest('th')
  const startX = event.pageX
  const cssWidth = parseInt(controller.widthStyle(field), 10)
  const startWidth = header?.offsetWidth ?? (Number.isFinite(cssWidth) ? cssWidth : 0)
  const move = (moveEvent: MouseEvent) => {
    controller.setColumnWidth(field, startWidth + moveEvent.pageX - startX)
  }
  const up = () => {
    document.removeEventListener('mousemove', move)
    document.removeEventListener('mouseup', up)
  }
  document.addEventListener('mousemove', move)
  document.addEventListener('mouseup', up)
}

function toggleOptional(column: TreeColumn, event: Event) {
  controller.toggleOptionalColumn(column, (event.target as HTMLInputElement).checked, false)
}

function toggleOptionalMenu() {
  if (optionalMenuOpen.value) controller.saveOptional()
  optionalMenuOpen.value = !optionalMenuOpen.value
}

function resetWidths() {
  controller.resetColumnWidths()
  optionalMenuOpen.value = false
}

function dragRow(row: TreeRow, event: DragEvent) {
  controller.dragRow(row)
  const position = flatRows.value.findIndex(entry => entry.row === row)
  event.dataTransfer?.setData('path', row.path)
  event.dataTransfer?.setData('position', String(position))
}

function dropRow(row: TreeRow, event: DragEvent) {
  event.preventDefault()
  void controller.dropRow(row, {
    shift: event.shiftKey,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
  })
}

function keydownRow(row: TreeRow, event: KeyboardEvent) {
  const target = event.target as Element | null
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
  if (target !== event.currentTarget &&
      target?.closest('button, input, a, select, textarea, [contenteditable], .widget-editable')) return
  const key = event.key.toLowerCase()
  if (key === 'arrowdown' || key === 'arrowup') {
    event.preventDefault()
    const element = event.currentTarget as HTMLElement
    const adjacent = key === 'arrowdown' ? element.nextElementSibling : element.previousElementSibling
    if (adjacent instanceof HTMLElement && adjacent.matches('tr[tabindex]')) adjacent.focus()
  } else if (key === ' ' && controller.selectionMode !== SELECTION_NONE) {
    event.preventDefault()
    if (!event.repeat) controller.setRowSelection(row, !row.selected)
  } else if (key === 'enter') {
    event.preventDefault()
    activateRow(row)
  } else if (key === 'e' && controller.editable) {
    const column = row.nextColumn(null, true)
    if (column === null) return
    event.preventDefault()
    controller.selectRow(row, { ensureSelected: true })
    controller.editCell(row, column)
    if (controller.editedRow === row) void focusEditedInput()
  }
}

function activateRow(row: TreeRow) {
  void controller.activateRow(row).then(focusEditedInput)
}

function changeRowSelection(row: TreeRow, event: Event) {
  controller.setRowSelection(row, (event.target as HTMLInputElement).checked)
}

function toggleSelection(event: Event) {
  controller.selectAll((event.target as HTMLInputElement).checked)
}

async function sort(column: AnyTreeColumn) {
  const field = fieldColumn(column)
  if (field?.sortable) await controller.sortByColumn(field)
}

function keydownHeader(column: AnyTreeColumn, event: KeyboardEvent) {
  if (!fieldColumn(column)?.sortable || !['Enter', ' '].includes(event.key)) return
  event.preventDefault()
  if (!event.repeat) void sort(column)
}

function ariaSort(column: AnyTreeColumn) {
  const field = fieldColumn(column)
  if (!field?.sortable) return undefined
  const direction = controller.sortDirection(field.name)
  return direction === 'ASC' ? 'ascending' : direction === 'DESC' ? 'descending' : 'none'
}

async function showMore() {
  controller.displaySize = (controller.displaySize ?? controller.rows.length) +
    (controller.group?.config.displaySize ?? 20)
  const display = (props.screen as { display?: () => void | Promise<void> }).display
  if (display) await display.call(props.screen)
  else await controller.display()
}

let moreObserver: IntersectionObserver | undefined

function observeMore() {
  if (!moreObserver) return
  moreObserver.disconnect()
  if (moreRef.value) moreObserver.observe(moreRef.value)
}

watch(moreRef, observeMore)


function buttonStates(column: ButtonTreeColumn, record: DataRecord): {
  readonly invisible: boolean
  readonly readonly: boolean
} {
  const states = record.exprEval(column.attributes.states ?? {}) as {
    readonly invisible?: boolean
    readonly readonly?: boolean
  }
  return { invisible: Boolean(states.invisible), readonly: Boolean(states.readonly) }
}

function multipleButtonStates(button: { readonly states?: unknown; readonly type?: unknown }): {
  readonly invisible: boolean
  readonly readonly: boolean
} {
  const records = controller.selectedRecords
  if (!records.length) return { invisible: true, readonly: true }
  let invisible = false
  let readonly = false
  for (const record of records) {
    const states = record.exprEval(button.states ?? {}) as {
      readonly invisible?: boolean
      readonly readonly?: boolean
    }
    invisible ||= Boolean(states.invisible)
    readonly ||= Boolean(states.readonly)
    if (button.type === undefined || button.type === 'class') {
      let parent = record.group.parent
      while (parent) {
        if (parent.modified) {
          readonly = true
          break
        }
        parent = parent.group.parent
      }
    }
  }
  return { invisible, readonly }
}

function multipleButtonLabel(button: { readonly name: string }): string {
  const labelled = button as { readonly string?: unknown }
  return typeof labelled.string === 'string' && labelled.string ? labelled.string : button.name
}

async function clickButton(column: AnyTreeColumn, record: DataRecord) {
  const button = buttonColumn(column)
  if (button) await controller.clickButton(button, record)
}

const clickEditedRows = new WeakMap<MouseEvent, TreeRow | null>()

function captureClickBeforeEditing(event: MouseEvent) {
  clickEditedRows.set(event, controller.editedRow)
}

async function clickOutside(event: MouseEvent) {
  const rowBeforeClick = clickEditedRows.get(event)
  clickEditedRows.delete(event)
  if (!controller.editedRow || rootRef.value?.contains(event.target as Node | null)) return
  if (rowBeforeClick !== controller.editedRow) return
  if (await controller.saveRow()) controller.editRow(null)
}

onMounted(() => {
  if ('IntersectionObserver' in window) {
    moreObserver = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void showMore()
    }, { rootMargin: '0px 0px 50px 0px' })
    observeMore()
  }
  void controller.display()
  document.addEventListener('click', captureClickBeforeEditing, true)
  document.addEventListener('click', clickOutside)
  unsubscribe = props.screen.subscribe?.(() => void controller.display())
})

onBeforeUnmount(() => {
  moreObserver?.disconnect()
  document.removeEventListener('click', captureClickBeforeEditing, true)
  document.removeEventListener('click', clickOutside)
  unsubscribe?.()
})

defineExpose({
  controller,
  display: (state?: Parameters<TreeViewController['display']>[0]) => controller.display(state),
  reset: () => controller.reset(),
})
</script>

<template>
  <div
    ref="rootRef"
    class="tree-container"
  >
    <div
      v-if="selectionActions.length"
      class="tree-controls"
    >
      <div class="tree-selection-actions">
        <button
          v-for="{ button, readonly } in selectionActions"
          :key="button.name"
          type="button"
          class="btn btn-default btn-sm"
          :disabled="readonly"
          @click="controller.clickMultipleButton(button)"
        >
          {{ multipleButtonLabel(button) }}
        </button>
      </div>
    </div>
    <div
      ref="scrollRef"
      class="treeview responsive"
      :class="{ 'tree-unpinned': pinsCrowdViewport, 'tree-more-columns': moreColumns }"
      :style="{ '--tree-header-height': `${headerHeight}px` }"
      @scroll="measureOverflow"
    >
      <table
        class="tree table table-hover table-condensed"
        :class="{ 'table-bordered': controller.editable }"
        :style="{ '--tree-leading-width': `${leadingWidth}px`, '--tree-selection-width': `${selectionWidth}px` }"
      >
        <thead>
          <tr>
            <th
              v-if="hasLeadingColumn"
              ref="leadingHeader"
              class="tree-utility pinned-drag"
            >
              <div
                v-if="controller.optionalColumns.length"
                class="tree-menu"
              >
                <button
                  type="button"
                  class="tree-menu-toggle"
                  title="Menu"
                  @click.stop="toggleOptionalMenu"
                >
                  ☰
                </button>
                <div
                  v-if="optionalMenuOpen"
                  class="tree-menu-dropdown"
                  @click.stop
                >
                  <label
                    v-for="column in controller.optionalColumns"
                    :key="`${column.name}-${controller.columnOccurrence(column)}`"
                    class="tree-menu-optional"
                  >
                    <input
                      type="checkbox"
                      :checked="column.visible"
                      @change="toggleOptional(column, $event)"
                    >
                    {{ column.label }}
                  </label>
                  <button
                    type="button"
                    class="tree-menu-reset"
                    @click="resetWidths"
                  >
                    Reset Column Widths
                  </button>
                </div>
              </div>
            </th>
            <th
              ref="selectionHeader"
              class="tree-utility selection-state pinned-selection"
            >
              <input
                v-if="controller.selectionMode === SELECTION_MULTIPLE"
                type="checkbox"
                :checked="controller.selectionState === 'all'"
                :indeterminate="controller.selectionState === 'some'"
                @change="toggleSelection"
              >
            </th>
            <th
              v-for="{ column, index } in visibleColumnEntries"
              :key="index"
              :class="[fieldColumn(column)?.className, {
                sortable: fieldColumn(column)?.sortable,
                'pinned-identity': index === identityColumnIndex,
              }]"
              :style="columnStyle(column)"
              :aria-sort="ariaSort(column)"
              :tabindex="fieldColumn(column)?.sortable ? 0 : undefined"
              @click="sort(column)"
              @keydown.self="keydownHeader(column, $event)"
            >
              <div class="header">
                <span
                  v-if="controller.childrenField && index === identityColumnIndex"
                  class="expander-placeholder"
                />
                <span
                  class="header-label"
                  :title="fieldColumn(column)?.label || buttonColumn(column)?.label"
                >
                  {{ fieldColumn(column)?.label || buttonColumn(column)?.label }}
                </span>
                <span
                  v-if="fieldColumn(column)?.sortable && controller.sortDirection(fieldColumn(column)!.name)"
                  class="sort-arrow"
                >{{ controller.sortDirection(fieldColumn(column)!.name) === 'ASC' ? '↓' : '↑' }}</span>
              </div>
              <div
                v-if="fieldColumn(column)"
                class="resizer"
                draggable="true"
                @mousedown="startResize($event, column)"
                @click.stop
              />
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="{ row, depth } in flatRows"
            :key="`${row.path}:${row.record.id}`"
            :class="{ selected: row.selected, editing: controller.editedRow === row }"
            tabindex="0"
            :draggable="controller.draggable"
            @click="selectRow(row, $event)"
            @dblclick="activateRow(row)"
            @keydown="keydownRow(row, $event)"
            @dragstart="dragRow(row, $event)"
            @dragover.prevent
            @drop="dropRow(row, $event)"
          >
            <td
              v-if="hasLeadingColumn"
              class="tree-utility pinned-drag"
              :class="{ 'draggable-handle': controller.draggable }"
              :title="controller.draggable ? 'Drag row' : undefined"
            >
              <img
                v-if="controller.draggable"
                class="draggable-handle__icon"
                :src="iconUrl('tryton-drag')"
                alt=""
                aria-hidden="true"
              >
            </td>
            <td class="tree-utility selection-state pinned-selection">
              <input
                v-if="controller.selectionMode !== SELECTION_NONE"
                type="checkbox"
                :checked="row.selected"
                @click.stop
                @change="changeRowSelection(row, $event)"
              >
            </td>
            <td
              v-for="{ column, index: columnIndex } in visibleColumnEntries"
              :key="columnIndex"
              :class="[fieldColumn(column)?.className, {
                'pinned-identity': columnIndex === identityColumnIndex,
                required: controller.editable && column.attributes.required,
                editable: controller.editable && !column.attributes.readonly,
                edited: controller.editedRow === row && row.editedColumn === columnIndex,
              }]"
              :style="columnStyle(column)"
              @click="clickCell(row, columnIndex, $event)"
            >
              <button
                v-if="buttonColumn(column) && !buttonStates(buttonColumn(column)!, row.record).invisible"
                type="button"
                class="btn btn-default btn-sm"
                :disabled="buttonStates(buttonColumn(column)!, row.record).readonly"
                @click.stop="clickButton(column, row.record)"
              >
                {{ buttonColumn(column)?.label || buttonColumn(column)?.name }}
              </button>
              <div
                v-else-if="fieldColumn(column)"
                class="cell"
              >
                <button
                  v-if="controller.childrenField && columnIndex === identityColumnIndex"
                  type="button"
                  class="expander"
                  :style="{ marginInlineStart: `${depth}em` }"
                  @click.stop="controller.toggleRow(row)"
                >
                  {{ row.expanded ? '▾' : '▸' }}
                </button>
                <TreeAffixView
                  v-for="(prefix, prefixIndex) in fieldColumn(column)!.prefixes"
                  :key="`prefix-${prefixIndex}`"
                  class="prefix"
                  :affix="prefix"
                  :record="row.record"
                  :revision="controller.revision"
                />
                <TreeCellView
                  :column="fieldColumn(column)!"
                  :record="row.record"
                  :revision="controller.revision"
                  :editable="controller.editable"
                  :active="controller.editedRow === row && row.editedColumn === columnIndex"
                  @editor-key="editorKey(row, columnIndex, $event)"
                />
                <TreeAffixView
                  v-for="(suffix, suffixIndex) in fieldColumn(column)!.suffixes"
                  :key="`suffix-${suffixIndex}`"
                  class="suffix"
                  :affix="suffix"
                  :record="row.record"
                  :revision="controller.revision"
                />
              </div>
            </td>
          </tr>
          <tr
            v-if="hasMore"
            ref="moreRef"
            class="more-row"
          >
            <td :colspan="visibleColumnEntries.length + (hasLeadingColumn ? 2 : 1)">
              <button
                type="button"
                class="btn btn-default btn-block"
                @click="showMore"
              >
                More
              </button>
            </td>
          </tr>
        </tbody>
        <tfoot v-if="summaries.length">
          <tr>
            <th
              class="pinned-drag"
              :colspan="hasLeadingColumn ? 2 : 1"
            />
            <td
              v-for="{ column, index } in visibleColumnEntries"
              :key="index"
              :class="{ 'pinned-identity': index === identityColumnIndex }"
              :style="columnStyle(column)"
            >
              <template v-if="summaryFor(column)">
                <label>{{ summaryFor(column)!.label }}</label>
                <div class="value">
                  {{ summaryFor(column)!.text }}
                </div>
              </template>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  </div>
</template>

<style scoped>
.tree-container {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.tree-controls {
  align-items: center;
  color: var(--sao-muted);
  display: flex;
  flex-wrap: wrap;
  font-size: 0.8125rem;
  gap: 0.35rem 1rem;
  justify-content: flex-end;
  padding-block-end: 0.4rem;
}
.tree-selection-actions {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.6rem;
}
.treeview {
  overflow: auto;
  scroll-padding-block-start: var(--tree-header-height);
  border: 1px solid var(--sao-border, #ddd);
  border-radius: 0.65rem;
  background: var(--sao-surface);
}
table.tree {
  border-collapse: separate;
  border-spacing: 0;
  width: 100%;
  font-variant-numeric: tabular-nums;
}
th, td {
  padding: 0.6rem 0.75rem;
  border-bottom: 1px solid color-mix(in srgb, var(--sao-border, #ddd) 82%, transparent);
  text-align: start;
}
thead th {
  position: sticky;
  inset-block-start: 0;
  z-index: 3;
  background: var(--sao-menu-surface);
  color: var(--sao-muted);
  font-size: 0.8125rem;
  font-weight: 500;
}
tbody tr {
  --tree-row-surface: var(--sao-surface, white);
  background: var(--tree-row-surface);
}
tbody tr:hover:not(.selected) {
  --tree-row-surface: color-mix(in srgb, var(--sao-menu-surface) 72%, var(--sao-surface));
}
.pinned-drag,
.pinned-selection,
.pinned-identity {
  position: sticky;
  z-index: 1;
  background: var(--tree-row-surface, var(--sao-surface, white));
}
.pinned-drag {
  inset-inline-start: 0;
}
.pinned-selection {
  inset-inline-start: var(--tree-leading-width);
}
.pinned-identity {
  inset-inline-start: calc(var(--tree-leading-width) + var(--tree-selection-width));
}
.tree-unpinned :is(.pinned-drag, .pinned-selection, .pinned-identity) {
  inset-inline-start: auto;
}
thead :is(.pinned-drag, .pinned-selection, .pinned-identity) {
  background: var(--sao-menu-surface);
}
thead :is(.pinned-selection, .pinned-identity) {
  z-index: 4;
}
thead .pinned-drag {
  z-index: 5;
}
th.sortable:focus-visible,
tbody tr:focus-visible {
  outline: 1px solid var(--sao-focus, #18181b);
  outline-offset: -2px;
}
tbody tr:focus-visible .pinned-identity {
  box-shadow: inset 0 1px var(--sao-focus, #18181b), inset 0 -1px var(--sao-focus, #18181b);
}
th.sortable {
  cursor: pointer;
  user-select: none;
}
.header,
.cell {
  align-items: center;
  display: flex;
  gap: 0.2rem;
}
:is(th, td):is(.column-integer, .column-float) {
  text-align: end;
}
:is(.column-integer, .column-float) > :is(.header, .cell) {
  justify-content: flex-end;
}
:is(.column-integer, .column-float) > .header > .sort-arrow {
  order: -1;
}
:is(.column-integer, .column-float) :is(.expander, .expander-placeholder) {
  margin-inline-end: auto;
}
.tree-utility {
  padding-inline: 0.25rem;
  text-align: center;
  white-space: nowrap;
  width: 1%;
}
.selection-state > input[type='checkbox'] {
  accent-color: var(--sao-muted);
  margin: 0;
  vertical-align: middle;
}
.cell {
  min-height: 1.4rem;
}
tr.selected {
  --tree-row-surface: var(--sao-selection, #eaf2ff);
}
.expander {
  color: revert;
  display: inline-block;
  min-block-size: 0;
  background: none;
  border: 0;
  box-shadow: none;
  cursor: pointer;
  font: revert;
  padding: 0;
  transform: none;
}
.expander,
.expander-placeholder {
  flex: 0 0 1rem;
}
.prefix,
.suffix {
  display: inline-flex;
}
.value {
  white-space: pre-line;
}
.tree-progress {
  background: var(--sao-progress-background, #e9ecef);
  display: inline-block;
  min-width: 6rem;
  position: relative;
}
.tree-progress-bar {
  background: var(--sao-progress, #6c9ef8);
  display: block;
  min-width: 2em;
  overflow: hidden;
}
.column-image-value {
  height: auto;
  max-height: 100px;
  max-width: 300px;
  width: auto;
}
.resizer {
  bottom: 0;
  cursor: col-resize;
  position: absolute;
  right: -3px;
  top: 0;
  width: 6px;
  z-index: 2;
}
.tree-menu {
  display: inline-block;
  position: relative;
  vertical-align: middle;
}
.tree-menu-toggle {
  color: revert;
  display: inline-block;
  min-block-size: 0;
  background: none;
  border: 0;
  block-size: 1.5rem;
  box-shadow: none;
  cursor: pointer;
  font: revert;
  inline-size: 1.5rem;
  padding: 0;
  transform: none;
}
.tree-menu-dropdown {
  background: var(--sao-surface, white);
  border: 1px solid var(--sao-border, #ddd);
  border-radius: 0.6rem;
  box-shadow: 0 12px 32px rgb(9 9 11 / 14%);
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  inset-block-start: 100%;
  inset-inline-start: 0;
  min-width: 12rem;
  padding: 0.45rem;
  position: absolute;
  text-align: start;
  z-index: 10;
}
.tree-menu-optional {
  align-items: center;
  display: flex;
  gap: 0.3rem;
  white-space: nowrap;
}
.draggable-handle {
  color: var(--sao-muted, #777);
  cursor: grab;
}
.draggable-handle__icon {
  display: inline-block;
  inline-size: 1rem;
  block-size: 1rem;
  vertical-align: middle;
}
td.edited {
  background: var(--sao-surface-subtle, #fafafa);
  outline: 1px solid var(--sao-border, #e4e4e7);
  outline-offset: -1px;
}
.widget-editable {
  display: inline-block;
  min-width: 8ch;
  width: 100%;
}
@media (max-width: 767px) {
  .tree-utility {
    padding-inline: 0;
  }
  .selection-state {
    padding-inline: 0.125rem;
  }
  .tree-menu-toggle {
    inline-size: 1.25rem;
  }
  .tree-more-columns {
    mask-image: linear-gradient(to left, rgb(0 0 0 / 15%), black 1.5rem);
  }
  .tree-more-columns:dir(rtl) {
    mask-image: linear-gradient(to right, rgb(0 0 0 / 15%), black 1.5rem);
  }
}
</style>
