<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, provide } from 'vue'
import type { FormNode } from '../schema'
import { FORM_CONTEXT_KEY, useFormContext } from './context'
import type { NotebookTab } from './context'
import FormButton from './FormButton.vue'
import FormExpander from './FormExpander.vue'
import FormFieldHost from './FormFieldHost.vue'
import FormImage from './FormImage.vue'
import FormLink from './FormLink.vue'
import FormNotebook from './FormNotebook.vue'
import { alignClass, buildFormGrid, computeGridTemplate } from './layout'
import type { Alignment, GridCell } from './layout'
import { evaluateLabelState } from './state'

defineOptions({ name: 'FormContainer' })

const props = defineProps<{
  columns: number
  children: readonly FormNode[]
  notebookTab?: NotebookTab
}>()

const context = useFormContext()
const { controller, mnemonics } = context
if (props.notebookTab) {
  provide(FORM_CONTEXT_KEY, {
    ...context,
    get notebookTab() { return props.notebookTab },
  })
}

const layout = computed(() =>
  buildFormGrid(props.columns, props.children, {
    screenReadonly: controller.screenReadonly,
  }),
)

function isCellVisible(cell: GridCell): boolean {
  return controller.isNodeVisible(cell.node) || Boolean(cell.label && controller.isNodeVisible(cell.label))
}

const gridTemplate = computed(() => {
  void controller.revision
  return computeGridTemplate(layout.value, isCellVisible)
})

const mixedFieldRows = computed(() => {
  const stackedRows = new Set<number>()
  const inlineRows = new Set<number>()
  for (const cell of layout.value.cells) {
    if (cell.empty || cell.node.type !== 'field' || !controller.isNodeVisible(cell.node)) continue
    if (cell.cellClasses.includes('form-item--stacked') && cell.label && controller.isNodeVisible(cell.label)) {
      stackedRows.add(cell.placement.rowStart)
    } else {
      inlineRows.add(cell.placement.rowStart)
    }
  }
  return new Set([...stackedRows].filter(row => inlineRows.has(row)))
})

function isFooterAction(node: FormNode): boolean {
  if (node.type === 'button' || node.type === 'link') return true
  if (node.type !== 'group' || node.attributes.string || node.attributes.expandable !== undefined) return false
  const children = node.children.filter(child => child.type !== 'newline')
  return children.length > 0 && children.every(isFooterAction)
}

const footerRows = computed(() => {
  const actionRows = new Map<number, boolean>()
  for (const cell of layout.value.cells) {
    if (cell.empty || !isCellVisible(cell)) continue
    const row = cell.placement.rowStart
    actionRows.set(row, (actionRows.get(row) ?? true) && isFooterAction(cell.node))
  }
  const rows = [...actionRows]
  const lastContent = rows.map(([, isActionRow]) => isActionRow).lastIndexOf(false)
  if (lastContent < 0 || lastContent === rows.length - 1) return undefined
  return { start: rows[lastContent + 1][0], end: rows[rows.length - 1][0] }
})

function labelState(node: FormNode) {
  void controller.revision
  return evaluateLabelState(node.attributes, controller.record)
}

const labels = computed(() => new Map(layout.value.cells.flatMap(cell => {
  if (!cell.label) return []
  const state = labelState(cell.label)
  return [[cell.index, {
    ...state,
    text: cell.label.attributes.string === '' ? state.text : state.text.replace(/:\s*$/, ''),
    mnemonic: mnemonics.byLabelNode.get(cell.label),
    help: typeof cell.label.attributes.help === 'string' ? cell.label.attributes.help || undefined : undefined,
  }]] as const
})))

function separatorAlign(node: FormNode): Alignment {
  const xalign = typeof node.attributes.xalign === 'number' ? node.attributes.xalign : 0
  return alignClass(xalign)
}

function panedStyle(node: Extract<FormNode, { type: 'hpaned' | 'vpaned' }>, index: number) {
  const pos = node.attributes.position
  if (typeof pos !== 'number' || !Number.isFinite(pos) || pos <= 0 || pos >= 100) {
    return undefined
  }
  return { flexBasis: `${index === 0 ? pos : 100 - pos}%` }
}
</script>

<template>
  <div
    :class="[layout.containerClass, {
      'form-container--collapsed-columns': gridTemplate.columns.split(' ').includes('0px'),
    }]"
    :style="{
      gridTemplateColumns: gridTemplate.columns,
      gridTemplateRows: gridTemplate.rows,
      '--form-footer-row': footerRows?.start,
    }"
  >
    <div
      v-for="cell in layout.cells"
      :key="cell.index"
      :class="[cell.cellClasses, {
        empty: cell.empty || !isCellVisible(cell),
        'form-item--align-field-bottom': cell.node.type === 'field'
          && cell.node.attributes.yalign === undefined && mixedFieldRows.has(cell.placement.rowStart),
        'form-footer-start': footerRows?.start === cell.placement.rowStart,
        'form-footer-end': footerRows?.end === cell.placement.rowStart,
      }]"
      :style="{
        gridColumn: `${cell.placement.colStart} / ${cell.placement.colEnd}`,
        gridRow: `${cell.placement.rowStart} / ${cell.placement.rowEnd}`,
      }"
    >
      <template v-if="!cell.empty">
        <label
          v-if="cell.label"
          v-show="!labels.get(cell.index)?.invisible"
          :id="labels.get(cell.index)?.mnemonic?.labelId"
          :for="labels.get(cell.index)?.mnemonic?.controlId"
          class="form-label"
          :class="[
            cell.labelClasses,
            {
              editable: labels.get(cell.index)?.editable,
              required: labels.get(cell.index)?.required,
            },
          ]"
          :title="labels.get(cell.index)?.help"
        >{{ labels.get(cell.index)?.text }}</label>

        <div
          v-if="cell.node.type === 'separator'"
          v-show="!labelState(cell.node).invisible"
          class="form-separator"
          :class="cell.widgetClasses"
          :title="cell.help"
        >
          <label
            :id="mnemonics.byLabelNode.get(cell.node)?.labelId"
            :for="mnemonics.byLabelNode.get(cell.node)?.controlId"
            :class="{
              editable: labelState(cell.node).editable,
              required: labelState(cell.node).required,
            }"
            :style="labelState(cell.node).text ? { textAlign: separatorAlign(cell.node) } : undefined"
          >{{ labelState(cell.node).text }}</label>
          <hr>
        </div>

        <FormExpander
          v-else-if="cell.node.type === 'group' && cell.node.attributes.expandable !== undefined"
          :node="cell.node"
          :widget-classes="cell.widgetClasses"
          :help="cell.help"
        />

        <fieldset
          v-else-if="cell.node.type === 'group'"
          v-show="isCellVisible(cell)"
          class="form-group_"
          :class="[cell.widgetClasses, {
            'form-group--titled': typeof cell.node.attributes.string === 'string' && cell.node.attributes.string,
          }]"
          :title="cell.help"
        >
          <legend v-if="typeof cell.node.attributes.string === 'string' && cell.node.attributes.string">
            {{ cell.node.attributes.string }}
          </legend>
          <FormContainer
            :columns="cell.node.columns"
            :children="cell.node.children"
          />
        </fieldset>

        <FormNotebook
          v-else-if="cell.node.type === 'notebook'"
          :node="cell.node"
          :widget-classes="cell.widgetClasses"
          :help="cell.help"
        />

        <div
          v-else-if="cell.node.type === 'hpaned' || cell.node.type === 'vpaned'"
          v-show="isCellVisible(cell)"
          class="form-paned"
          :class="[
            cell.node.type === 'hpaned' ? 'form-paned--horizontal' : 'form-paned--vertical',
            cell.widgetClasses,
          ]"
          :title="cell.help"
        >
          <div
            v-for="(pane, paneIdx) in cell.node.children"
            :key="paneIdx"
            class="form-paned__child"
            :style="panedStyle(cell.node, paneIdx)"
          >
            <FormContainer
              :columns="pane.columns"
              :children="pane.children"
            />
          </div>
        </div>

        <FormButton
          v-else-if="cell.node.type === 'button'"
          :node="cell.node"
          :widget-classes="cell.widgetClasses"
          :help="cell.help"
        />

        <FormLink
          v-else-if="cell.node.type === 'link'"
          :node="cell.node"
          :widget-classes="cell.widgetClasses"
          :help="cell.help"
        />

        <FormImage
          v-else-if="cell.node.type === 'image'"
          :node="cell.node"
          :widget-classes="cell.widgetClasses"
          :help="cell.help"
        />

        <FormFieldHost
          v-else-if="cell.node.type === 'field'"
          :node="cell.node"
          :widget-classes="cell.widgetClasses"
          :help="cell.help"
        />
      </template>
    </div>
  </div>
</template>
