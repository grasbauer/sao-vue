<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { bb } from 'billboard.js'
import type { Chart, ChartOptions } from 'billboard.js'
import 'billboard.js/dist/billboard.css'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import type { ViewScreen } from '../registry'
import type { GraphView as GraphViewDescriptor } from '../schema'
import { GraphController } from './controller'
import type { GraphScreen, GraphTable } from './controller'
import './graph.css'

const props = withDefaults(defineProps<{
  view: GraphViewDescriptor
  screen: ViewScreen
  controller?: GraphController
  locale?: Locale
}>(), { controller: undefined, locale: () => english })

const rootRef = useTemplateRef('rootRef')
const chartRef = useTemplateRef('chartRef')
const error = shallowRef<Error | null>(null)
const activeController = props.controller ?? new GraphController(
  props.view,
  props.screen as unknown as GraphScreen,
)
const table = shallowRef<GraphTable | null>(null)
const showTable = ref(false)

const hint = computed(() => {
  if (props.view.chart === 'pie') return props.locale.gettext('Click a slice to open the matching records.')
  if (props.view.chart === 'line') return props.locale.gettext('Click a point to open the matching records.')
  return props.locale.gettext('Click a bar to open the matching records.')
})

const dimensions = computed(() => {
  const { height, width } = props.view.attributes
  return {
    minHeight: height === undefined ? undefined : `${height}px`,
    minWidth: width === undefined ? undefined : `${width}px`,
  }
})

let chart: Chart | null = null
let detachAdapter: (() => void) | undefined

function render(config: ChartOptions): void {
  const element = chartRef.value
  if (!element) return
  chart?.destroy()
  chart = bb.generate({ ...config, bindto: element })
  table.value = activeController.data ? activeController.table(activeController.data) : null
  error.value = null
}

onMounted(() => {
  detachAdapter = activeController.attachAdapter({ render })
  if (!activeController.data) {
    void activeController.display().catch((cause: unknown) => {
      error.value = cause instanceof Error ? cause : new Error(String(cause))
    })
  }
})

onBeforeUnmount(() => {
  detachAdapter?.()
  detachAdapter = undefined
  chart?.destroy()
  chart = null
})

defineExpose({
  controller: activeController,
  display: () => activeController.display(),
  reset: () => undefined,
})
</script>

<template>
  <div
    ref="rootRef"
    class="graph sao-graph"
    :style="dimensions"
  >
    <div
      v-if="table"
      class="sao-graph__bar"
    >
      <span class="sao-graph__hint">{{ table.rows.length ? hint : locale.gettext('No data to display.') }}</span>
      <label class="sao-graph__toggle">
        <input
          v-model="showTable"
          type="checkbox"
          role="switch"
        >
        {{ locale.gettext('Data table') }}
      </label>
    </div>
    <div
      v-if="error"
      class="sao-graph__error"
      role="alert"
    >
      {{ error.message }}
    </div>
    <div
      ref="chartRef"
      class="sao-graph__chart"
    />
    <div
      v-if="showTable && table"
      class="sao-graph__data"
    >
      <table class="sao-graph__table">
        <caption class="sao-graph__caption">
          {{ locale.gettext('Data table') }}
        </caption>
        <thead>
          <tr>
            <th scope="col">
              {{ table.xLabel }}
            </th>
            <th
              v-for="(name, index) in table.series"
              :key="index"
              scope="col"
              class="sao-graph__number"
            >
              {{ name }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in table.rows"
            :key="String(row.key)"
          >
            <th scope="row">
              <button
                type="button"
                class="sao-graph__open"
                @click="activeController.open(row.key)"
              >
                {{ row.label || locale.gettext('(empty)') }}
              </button>
            </th>
            <td
              v-for="(value, index) in row.values"
              :key="index"
              class="sao-graph__number"
            >
              {{ value }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
