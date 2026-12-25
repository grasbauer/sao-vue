<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import SearchPanel from '../../search/SearchPanel.vue'
import type { SearchBookmarks } from '../../search/bookmarks'
import { applicationError } from '../../window/common'
import { SaoCalendar } from '../calendar'
import type { CalendarController } from '../calendar/controller'
import SaoForm from '../form/FormView.vue'
import type { FormViewController } from '../form/controller'
import type { FormDescriptor } from '../form/state'
import SaoGraph from '../graph/GraphView.vue'
import type { GraphController } from '../graph/controller'
import SaoListForm from '../list-form/ListFormView.vue'
import type { ListFormViewController } from '../list-form/controller'
import type { CalendarView, GraphView, ListFormView, TreeView } from '../schema'
import SaoTree from '../tree/TreeView.vue'
import type { TreeViewController } from '../tree/controller'
import { FormDialog } from '../../window'
import type { BoardActionController } from './controller'

const props = withDefaults(defineProps<{
  action: BoardActionController
  locale?: Locale
  bookmarks?: SearchBookmarks
  localeDateFormat?: string
}>(), { locale: () => english, bookmarks: undefined, localeDateFormat: undefined })

const revision = shallowRef(0)
const unsubscribe = props.action.subscribe(() => {
  revision.value += 1
})
onBeforeUnmount(unsubscribe)

const screen = computed(() => {
  void revision.value
  return props.action.screen ?? null
})
const view = computed(() => {
  void revision.value
  return screen.value?.currentView ?? null
})
const controller = computed(() => {
  void revision.value
  return screen.value?.currentViewController ?? null
})
const searchable = computed(() => {
  void revision.value
  return screen.value?.searchable ?? false
})
const formWindow = computed(() => {
  void revision.value
  return props.action.formWindow && !props.action.formWindow.destroyed ? props.action.formWindow : null
})
const error = computed(() => {
  void revision.value
  return props.action.error === undefined ? null : applicationError(props.action.error, props.locale).title
})
const title = computed(() => {
  void revision.value
  return props.action.title
})
const count = computed(() => {
  void revision.value
  const type = view.value?.type
  if (!props.action.loaded || error.value !== null || (type !== 'tree' && type !== 'list-form')) return null
  return screen.value?.searchCount ?? null
})
const openable = computed(() => {
  void revision.value
  return props.action.openable
})
const filter = computed(() => {
  void revision.value
  return screen.value?.page.text ?? ''
})
const searchOpen = ref(false)
const openError = shallowRef<string | null>(null)

async function open(): Promise<void> {
  openError.value = null
  try {
    await props.action.open()
  } catch (cause) {
    openError.value = applicationError(cause, props.locale).title
  }
}
</script>

<template>
  <div class="sao-board-action__header panel-heading">
    <h3 class="sao-board-action__title">
      {{ title }}
      <span
        v-if="count !== null"
        class="sao-board-action__count"
      >({{ count }})</span>
    </h3>
    <div class="sao-board-action__tools">
      <button
        v-if="searchable && error === null"
        type="button"
        class="sao-board-action__search"
        :aria-expanded="searchOpen"
        @click="searchOpen = !searchOpen"
      >
        {{ locale.gettext('Search') }}
      </button>
      <button
        v-if="openable"
        type="button"
        class="sao-board-action__open"
        @click="open"
      >
        {{ view?.type === 'tree' ? locale.gettext('Open list') : locale.gettext('Open') }}
      </button>
    </div>
  </div>
  <div class="sao-board-action__body panel-body">
    <div class="sao-board-action-pane">
      <div
        v-if="openError !== null"
        class="sao-board-action-pane__open-error"
        role="alert"
      >
        {{ openError }}
      </div>
      <div
        v-if="error !== null"
        class="sao-board-action-pane__error"
        role="alert"
      >
        <span>{{ locale.gettext('This panel failed to load: %1', error) }}</span>
        <button
          type="button"
          class="sao-board-action-pane__retry"
          @click="action.refresh()"
        >
          {{ locale.gettext('Retry') }}
        </button>
      </div>
      <div
        v-else-if="!screen"
        class="sao-board-action-pane__loading"
        role="status"
      >
        {{ locale.gettext('Loading...') }}
      </div>
      <template v-else>
        <div
          v-if="searchable"
          v-show="searchOpen"
          class="sao-board-action-pane__search"
        >
          <SearchPanel
            :controller="screen"
            :bookmarks="bookmarks"
            :locale="locale"
            :locale-date-format="localeDateFormat"
            :auto-search="false"
          />
        </div>
        <div
          v-if="searchable && !searchOpen && filter"
          class="sao-board-action-pane__filter"
        >
          {{ locale.gettext('Filter: %1', filter) }}
        </div>
        <SaoTree
          v-if="view?.type === 'tree'"
          :key="JSON.stringify([view.type, view.id])"
          :view="view as TreeView"
          :screen="screen"
          :controller="controller instanceof Object ? controller as TreeViewController : undefined"
        />
        <SaoForm
          v-else-if="view?.type === 'form'"
          :key="JSON.stringify([view.type, view.id])"
          :view="view as FormDescriptor"
          :screen="screen"
          :controller="controller instanceof Object ? controller as FormViewController : undefined"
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
          :view="view as CalendarView"
          :screen="screen"
          :controller="controller instanceof Object ? controller as CalendarController : undefined"
          :locale="locale"
        />
        <SaoGraph
          v-else-if="view?.type === 'graph'"
          :key="JSON.stringify([view.type, view.id])"
          :view="view as GraphView"
          :screen="screen"
          :controller="controller instanceof Object ? controller as GraphController : undefined"
          :locale="locale"
        />
      </template>
      <FormDialog
        v-if="formWindow"
        :controller="formWindow"
        :locale="locale"
      />
    </div>
  </div>
</template>

<style scoped>
.sao-board-action-pane {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-block-size: 100%;
}

.sao-board-action-pane__loading,
.sao-board-action-pane__error {
  padding: 1rem;
  border: 1px dashed var(--sao-border, #ddd);
}

.sao-board-action-pane__error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  color: var(--sao-danger, #a94442);
}

.sao-board-action-pane__open-error {
  color: var(--sao-danger, #a94442);
}

.sao-board-action-pane__filter {
  color: var(--sao-muted, #71717a);
  font-size: 0.875rem;
}
</style>
