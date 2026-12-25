<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import type { SearchBookmarks } from '../../search/bookmarks'
import BoardNodeView from './BoardNodeView.vue'
import type { BoardController } from './controller'
import './board.css'

const props = withDefaults(defineProps<{
  board: BoardController
  locale?: Locale
  bookmarks?: SearchBookmarks
  localeDateFormat?: string
}>(), { locale: () => english, bookmarks: undefined, localeDateFormat: undefined })

const revision = shallowRef(0)
const unsubscribe = props.board.subscribe(() => {
  revision.value += 1
})
onBeforeUnmount(unsubscribe)
const columns = computed(() => {
  void revision.value
  return props.board.view.columns
})
const children = computed(() => {
  void revision.value
  return props.board.view.children
})
const scope = computed(() => {
  void revision.value
  if (!props.board.scopes.length) {
    const panels = props.board.actions.length
    return props.locale.ngettext('%1 panel', '%1 panels', panels, panels)
  }
  return props.board.scopes.map(action => {
    const selected = action.active.active_ids.length
    return selected
      ? props.locale.gettext('Scope: %1 (%2 selected)', action.title, selected)
      : props.locale.gettext('Scope: %1 (no selection)', action.title)
  }).join(' · ')
})
const refreshing = ref(false)
const skipped = ref(false)

async function refreshAll(): Promise<void> {
  refreshing.value = true
  try {
    await props.board.reload()
    skipped.value = props.board.actions.some(action => action.screen?.modified)
  } finally {
    refreshing.value = false
  }
}
</script>

<template>
  <div class="sao-board-view">
    <div class="sao-board-view__bar">
      <span
        class="sao-board-view__scope"
        role="status"
      >{{ scope }}</span>
      <span
        v-if="skipped"
        class="sao-board-view__skipped"
        role="alert"
      >{{ locale.gettext('Panels with unsaved changes were not refreshed.') }}</span>
      <button
        type="button"
        class="sao-board-view__refresh"
        :disabled="refreshing"
        @click="refreshAll"
      >
        {{ locale.gettext('Refresh all') }}
      </button>
    </div>
    <div
      class="sao-board"
      :style="{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }"
    >
      <BoardNodeView
        v-for="(node, index) in children"
        :key="index"
        :node="node"
        :board="board"
        :locale="locale"
        :bookmarks="bookmarks"
        :locale-date-format="localeDateFormat"
      />
    </div>
  </div>
</template>
