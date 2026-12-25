<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
/* global HTMLElement, HTMLButtonElement, KeyboardEvent */
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { FormNode } from '../schema'
import { useFormContext } from './context'
import FormContainer from './FormContainer.vue'
import { evaluateStateWidgetInvisible, resolveIconUrl } from './state'

const props = defineProps<{
  node: Extract<FormNode, { type: 'notebook' }>
  widgetClasses?: readonly string[]
  help?: string
}>()

const { controller, ports } = useFormContext()

const notebookId = `${controller.idPrefix}-nb-${useId()}`
const paneRefs = ref<(HTMLElement | null)[]>([])
const tabRefs = ref<(HTMLButtonElement | null)[]>([])
const pageIcons = ref<Record<number, string | undefined>>({})

const visible = computed(() => controller.isNodeVisible(props.node))
const activeIndex = computed(() => controller.getActivePage(props.node))
const tabs = computed(() => props.node.children.map((page, index) => ({
  id: `${notebookId}-tab-${index}`,
  title: typeof page.attributes.string === 'string' ? page.attributes.string : '',
})))
const pageInvalidCounts = computed(() =>
  props.node.children.map((_, index) => controller.getPageInvalidCount(props.node, index)),
)

const pageVisibility = computed(() => {
  void controller.revision
  const record = controller.record
  return props.node.children.map(
    page => !evaluateStateWidgetInvisible(page.attributes, record),
  )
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

let iconSeq = 0
watch(
  () => props.node.children,
  async pages => {
    const seq = ++iconSeq
    const resolved: Record<number, string | undefined> = {}
    await Promise.all(pages.map(async (page, idx) => {
      const icon = typeof page.attributes.icon === 'string' ? page.attributes.icon : undefined
      if (!icon) return
      resolved[idx] = ports.getIconUrl ? await ports.getIconUrl(icon) : resolveIconUrl(icon)
    }))
    if (seq === iconSeq) pageIcons.value = resolved
  },
  { immediate: true },
)

let unregister: (() => void) | undefined
onMounted(() => {
  unregister = controller.registerNotebook({
    node: props.node,
    getActiveIndex: () => controller.getActivePage(props.node),
    setActiveIndex: index => controller.setActivePage(props.node, index),
    getPageElement: index => paneRefs.value[index] ?? null,
    getPageCount: () => props.node.children.length,
  })
})

onBeforeUnmount(() => {
  unregister?.()
})

function setPaneRef(index: number, el: unknown) {
  paneRefs.value[index] = el instanceof HTMLElement ? el : null
}

function setTabRef(index: number, el: unknown) {
  tabRefs.value[index] = el instanceof HTMLButtonElement ? el : null
}

function selectPage(index: number) {
  controller.setActivePage(props.node, index)
}

function onTabKeydown(event: KeyboardEvent, currentIndex: number) {
  const visibleIndices = pageVisibility.value
    .map((isVis, idx) => (isVis ? idx : -1))
    .filter(idx => idx >= 0)
  if (!visibleIndices.length) return

  const pos = visibleIndices.indexOf(currentIndex)
  let nextIndex: number | undefined

  switch (event.key) {
    case 'ArrowRight':
      nextIndex = visibleIndices[(pos + 1) % visibleIndices.length]
      break
    case 'ArrowLeft':
      nextIndex = visibleIndices[(pos - 1 + visibleIndices.length) % visibleIndices.length]
      break
    case 'Home':
      nextIndex = visibleIndices[0]
      break
    case 'End':
      nextIndex = visibleIndices[visibleIndices.length - 1]
      break
    default:
      return
  }

  event.preventDefault()
  selectPage(nextIndex)
  tabRefs.value[nextIndex]?.focus()
}
</script>

<template>
  <div
    v-show="visible"
    class="form-notebook"
    :class="widgetClasses"
    :style="wrapperStyle"
    :title="help"
  >
    <ul
      class="nav nav-tabs"
      role="tablist"
    >
      <li
        v-for="(tab, index) in tabs"
        :key="index"
        role="presentation"
        :class="{ active: activeIndex === index, 'has-error': pageInvalidCounts[index] > 0 }"
        :hidden="!pageVisibility[index]"
      >
        <button
          :id="tab.id"
          :ref="el => setTabRef(index, el)"
          type="button"
          role="tab"
          :class="{ 'has-error': pageInvalidCounts[index] > 0 }"
          :aria-selected="activeIndex === index"
          :aria-controls="`${notebookId}-pane-${index}`"
          :tabindex="activeIndex === index ? 0 : -1"
          @click="selectPage(index)"
          @keydown="onTabKeydown($event, index)"
        >
          <img
            v-if="pageIcons[index]"
            class="icon"
            :src="pageIcons[index]"
            alt=""
            aria-hidden="true"
          >
          <span>{{ tab.title }}</span>
          <span
            v-if="pageInvalidCounts[index] > 0"
            class="form-notebook__error-count"
          >({{ pageInvalidCounts[index] }})</span>
        </button>
      </li>
    </ul>
    <div class="tab-content">
      <div
        v-for="(page, index) in node.children"
        :id="`${notebookId}-pane-${index}`"
        :key="index"
        :ref="el => setPaneRef(index, el)"
        role="tabpanel"
        class="tab-pane"
        :class="{ active: activeIndex === index && pageVisibility[index] }"
        :aria-labelledby="tabs[index].id"
      >
        <FormContainer
          :columns="page.columns"
          :children="page.children"
          :notebook-tab="tabs[index]"
        />
      </div>
    </div>
  </div>
</template>
