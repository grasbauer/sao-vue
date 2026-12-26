<script setup lang="ts">
/* global HTMLElement */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import SearchPanel from '../search/SearchPanel.vue'
import type { SearchBookmarks } from '../search/bookmarks'
import type { ScreenController } from '../screens/controller'
import SaoInfoBar from '../window/SaoInfoBar.vue'
import { SaoCalendar } from '../views/calendar'
import SaoForm from '../views/form/FormView.vue'
import SaoGraph from '../views/graph/GraphView.vue'
import type { CalendarController } from '../views/calendar/controller'
import type { FormViewController } from '../views/form/controller'
import type { GraphController } from '../views/graph/controller'
import type { FormDescriptor } from '../views/form/state'
import SaoListForm from '../views/list-form/ListFormView.vue'
import type { ListFormViewController } from '../views/list-form/controller'
import SaoTree from '../views/tree/TreeView.vue'
import { TreeViewController } from '../views/tree/controller'
import type { CalendarView, GraphView, ListFormView, TreeView } from '../views/schema'
import type { FormWorkspaceTab } from './tabs'

const props = withDefaults(defineProps<{
  tab: FormWorkspaceTab
  locale?: Locale
  bookmarks?: SearchBookmarks
  localeDateFormat?: string
}>(), { locale: () => english, bookmarks: undefined, localeDateFormat: undefined })

const screen = computed(() => props.tab.screen as unknown as ScreenController)
const view = shallowRef(screen.value.currentView)
const controller = shallowRef(screen.value.currentViewController)
const searchable = shallowRef(screen.value.searchable)
const unsubscribe = (screen.value as { subscribe?(listener: () => void): () => void }).subscribe?.(() => {
  view.value = screen.value.currentView
  controller.value = screen.value.currentViewController
  searchable.value = screen.value.searchable
})
onBeforeUnmount(() => unsubscribe?.())

const treeController = computed(() => controller.value instanceof TreeViewController ? controller.value : undefined)

const root = ref<HTMLElement>()
// The tab panel scrolls for every view, so a new view would inherit the offset of the previous one.
watch(() => JSON.stringify([view.value?.type, view.value?.id]), () => {
  const panel = root.value?.closest('[role="tabpanel"]')
  if (panel) panel.scrollTop = panel.scrollLeft = 0
}, { flush: 'post' })
</script>

<template>
  <div
    ref="root"
    class="sao-screen-tab"
  >
    <SearchPanel
      v-if="searchable"
      :controller="screen"
      :bookmarks="bookmarks"
      :locale="locale"
      :locale-date-format="localeDateFormat"
      :auto-search="false"
    />
    <SaoTree
      v-if="view?.type === 'tree'"
      :key="JSON.stringify([view.type, view.id])"
      :view="view as TreeView"
      :screen="screen"
      :controller="treeController"
    />
    <SaoForm
      v-else-if="view?.type === 'form'"
      :key="JSON.stringify([view.type, view.id])"
      class="sao-screen-tab__inset"
      :view="view as FormDescriptor"
      :screen="screen"
      :controller="controller instanceof Object ? controller as FormViewController : undefined"
    />
    <SaoGraph
      v-else-if="view?.type === 'graph'"
      :key="JSON.stringify([view.type, view.id])"
      class="sao-screen-tab__inset"
      :view="view as GraphView"
      :screen="screen"
      :controller="controller instanceof Object ? controller as GraphController : undefined"
    />
    <SaoListForm
      v-else-if="view?.type === 'list-form'"
      :key="JSON.stringify([view.type, view.id])"
      :view="view as ListFormView"
      :screen="screen"
      :controller="controller instanceof Object ? controller as ListFormViewController : undefined"
    />
    <SaoCalendar
      v-else-if="view?.type === 'calendar'"
      :key="JSON.stringify([view.type, view.id])"
      class="sao-screen-tab__inset"
      :view="view as CalendarView"
      :screen="screen"
      :controller="controller instanceof Object ? controller as CalendarController : undefined"
      :locale="locale"
    />
    <SaoInfoBar
      :info-bar="tab.infoBar"
      :locale="locale"
    />
  </div>
</template>

<style scoped>
.sao-screen-tab {
  display: flex;
  flex-direction: column;
  min-block-size: 100%;
}

.sao-screen-tab__inset {
  inline-size: auto;
  margin: 0.875rem var(--sao-workspace-padding-inline, 1.5rem);
}

.sao-screen-tab > :deep(.search-panel) {
  container-type: inline-size;
  padding: 0.625rem var(--sao-workspace-padding-inline, 1.5rem);
  border: 0;
  border-block-end: 1px solid var(--sao-border);
  border-radius: 0;
  background: var(--sao-surface);
  box-shadow: none;
}

.sao-screen-tab > :deep(.tree-container > .treeview) {
  border: 0;
  border-radius: 0;
}

.sao-screen-tab > :deep(.tree-container > .treeview > table.tree :is(th, td):first-child) {
  padding-inline-start: var(--sao-workspace-padding-inline, 1.5rem);
}

.sao-screen-tab > :deep(.tree-container > .treeview > table.tree :is(th, td):last-child) {
  padding-inline-end: var(--sao-workspace-padding-inline, 1.5rem);
}

@container (min-width: 48rem) {
  .sao-screen-tab > :deep(.search-panel > .search-panel__row) {
    flex-wrap: nowrap;
  }

  .sao-screen-tab > :deep(.search-panel > .search-panel__row > form) {
    flex: 1 0 auto;
    flex-wrap: nowrap;
    white-space: nowrap;
  }

  .sao-screen-tab > :deep(.search-panel > .search-panel__row > .search-panel__tabs) {
    flex-wrap: nowrap;
    min-inline-size: 0;
    overflow-x: auto;
    padding: 0.125rem;
    white-space: nowrap;
  }

  .sao-screen-tab > :deep(.search-panel > .search-panel__row > .search-panel__tabs > *) {
    flex-shrink: 0;
  }
}

@media (max-width: 767px) {
  .sao-screen-tab > :deep(.tree-container > .treeview > table.tree .tree-utility:first-child) {
    padding-inline-start: 0;
  }
}

.sao-screen-tab > :deep(.tree-container > .tree-controls) {
  padding: 0.4rem var(--sao-workspace-padding-inline, 1.5rem);
  border-block-end: 1px solid var(--sao-border);
}

.sao-screen-tab > :deep(.list-form > .list-form-item) {
  border: 0;
  border-block-end: 1px solid var(--sao-border);
}
</style>
