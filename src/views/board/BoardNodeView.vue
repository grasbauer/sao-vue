<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed } from 'vue'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import type { SearchBookmarks } from '../../search/bookmarks'
import BoardActionPane from './BoardActionPane.vue'
import type { BoardController } from './controller'
import type { BoardAnyNode, BoardNode } from './parser'

const props = withDefaults(defineProps<{
  node: BoardAnyNode
  board: BoardController
  locale?: Locale
  bookmarks?: SearchBookmarks
  localeDateFormat?: string
}>(), { locale: () => english, bookmarks: undefined, localeDateFormat: undefined })

const action = computed(() => props.node.type === 'action' ? props.board.actionFor(props.node) : undefined)

function span(node: BoardAnyNode): string {
  const colspan = Number(node.attributes.colspan ?? 1)
  return Number.isFinite(colspan) && colspan > 1 ? `span ${Math.floor(colspan)}` : 'auto'
}

function label(node: BoardNode): string {
  return typeof node.attributes.string === 'string' ? node.attributes.string : ''
}
</script>

<template>
  <section
    v-if="node.type === 'action' && action"
    class="sao-board-action panel panel-default"
    :style="{ gridColumn: span(node) }"
  >
    <BoardActionPane
      :action="action"
      :locale="locale"
      :bookmarks="bookmarks"
      :locale-date-format="localeDateFormat"
    />
  </section>
  <div
    v-else-if="node.type === 'group' || node.type === 'page' || node.type === 'child'"
    class="sao-board-container"
    :class="`sao-board-container--${node.type}`"
    :style="{ gridColumn: span(node), gridTemplateColumns: `repeat(${node.columns}, minmax(0, 1fr))` }"
  >
    <BoardNodeView
      v-for="(child, index) in node.children"
      :key="index"
      :node="child"
      :board="board"
      :locale="locale"
      :bookmarks="bookmarks"
      :locale-date-format="localeDateFormat"
    />
  </div>
  <div
    v-else-if="node.type === 'notebook' || node.type === 'hpaned' || node.type === 'vpaned'"
    class="sao-board-container"
    :class="`sao-board-container--${node.type}`"
    :style="{ gridColumn: span(node) }"
  >
    <BoardNodeView
      v-for="(child, index) in node.children"
      :key="index"
      :node="child"
      :board="board"
      :locale="locale"
      :bookmarks="bookmarks"
      :locale-date-format="localeDateFormat"
    />
  </div>
  <h4
    v-else-if="node.type === 'separator' && label(node)"
    class="sao-board-separator"
    :style="{ gridColumn: span(node) }"
  >
    {{ label(node) }}
  </h4>
  <span
    v-else-if="node.type === 'label'"
    class="sao-board-label"
    :style="{ gridColumn: span(node) }"
  >
    {{ label(node) }}
  </span>
  <span
    v-else-if="node.type === 'newline'"
    class="sao-board-newline"
    :style="{ gridColumn: span(node) }"
  />
</template>
