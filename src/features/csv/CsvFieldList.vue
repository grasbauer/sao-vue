<script setup lang="ts">
/* global MouseEvent, KeyboardEvent */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import type { ExportFieldNode, ImportFieldNode } from './model'

type CsvNode = ImportFieldNode | ExportFieldNode

withDefaults(defineProps<{
  nodes: Record<string, CsvNode>
  selected?: readonly string[]
  expanded?: readonly string[]
  locale?: Locale
}>(), {
  selected: () => [],
  expanded: () => [],
  locale: () => english,
})

const emit = defineEmits<{
  select: [node: CsvNode, event: MouseEvent | KeyboardEvent]
  expand: [node: CsvNode]
}>()

function keyOf(node: CsvNode): string {
  return 'field' in node ? node.field : node.path
}

function labelOf(node: CsvNode): string {
  return 'field' in node ? node.name : node.longString
}

function ordered(nodes: Record<string, CsvNode>): CsvNode[] {
  return Object.values(nodes).sort((left, right) => left.string.localeCompare(right.string))
}
</script>

<template>
  <ul class="sao-csv-field-list">
    <li
      v-for="node in ordered(nodes)"
      :key="keyOf(node)"
    >
      <div
        class="sao-csv-field"
        :class="{ 'sao-csv-field--selected': selected.includes(keyOf(node)) }"
      >
        <button
          v-if="node.children"
          class="sao-csv-field__expander"
          type="button"
          :aria-label="locale.gettext(expanded.includes(keyOf(node)) ? 'Collapse' : 'Expand')"
          :aria-expanded="expanded.includes(keyOf(node))"
          @click.stop="emit('expand', node)"
        >
          {{ expanded.includes(keyOf(node)) ? '▾' : '▸' }}
        </button>
        <span
          v-else
          class="sao-csv-field__spacer"
        />
        <button
          class="sao-csv-field__label"
          type="button"
          @click="emit('select', node, $event)"
        >
          {{ labelOf(node) }}
        </button>
      </div>
      <CsvFieldList
        v-if="node.children && Object.keys(node.children).length && expanded.includes(keyOf(node))"
        :nodes="node.children"
        :selected="selected"
        :expanded="expanded"
        :locale="locale"
        @select="(child, event) => emit('select', child, event)"
        @expand="child => emit('expand', child)"
      />
    </li>
  </ul>
</template>
