<script setup lang="ts">
/* global HTMLElement, MouseEvent */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { findMenuEntry, flattenMenuEntries } from './menu'
import type { FavoriteEntry, MenuEntry } from './menu'
import type { IconFactory } from './icons'
import ResolvedIcon from './ResolvedIcon.vue'
import SaoIcon from './SaoIcon.vue'

const props = withDefaults(defineProps<{
  entries: readonly MenuEntry[]
  favorites?: readonly FavoriteEntry[]
  expanded: ReadonlySet<number>
  activeId?: number | null
  collapsed?: boolean
  icons: IconFactory
  locale?: Locale
}>(), { locale: () => english, activeId: null, collapsed: false, favorites: () => [] })

const emit = defineEmits<{
  activate: [entry: MenuEntry]
  expand: []
  toggle: [entry: MenuEntry]
  favorite: [entry: MenuEntry]
  activateFavorite: [entry: FavoriteEntry]
}>()

const rows = computed(() => props.collapsed
  ? props.entries.map(entry => ({ entry, depth: 0 }))
  : flattenMenuEntries(props.entries, props.expanded))

function isActive(entry: MenuEntry) {
  return entry.id === props.activeId
    || (props.collapsed && props.activeId !== null && !!findMenuEntry(entry.children, props.activeId))
}

async function openSidebarAt(event: MouseEvent, id: number) {
  if (!props.collapsed) return
  const button = event.currentTarget as HTMLElement
  for (const entry of props.entries) {
    if (props.expanded.has(entry.id) && !findMenuEntry([entry], id)) emit('toggle', entry)
  }
  emit('expand')
  await nextTick()
  button.focus({ preventScroll: true })
  button.scrollIntoView?.({ block: 'start', inline: 'nearest' })
}

function activate(entry: MenuEntry, event: MouseEvent) {
  void openSidebarAt(event, entry.id)
  if (entry.children.length && !props.expanded.has(entry.id)) emit('toggle', entry)
  emit('activate', entry)
}

function activateFavorite(entry: FavoriteEntry, event: MouseEvent) {
  void openSidebarAt(event, entry.id)
  emit('activateFavorite', entry)
}
</script>

<template>
  <template v-if="favorites.length">
    <h2
      v-if="!collapsed"
      class="sao-menu-tree__heading"
    >
      {{ locale.gettext('Pinned') }}
    </h2>
    <ul
      class="sao-menu-tree sao-menu-tree__pinned"
      :class="{ 'sao-menu-tree--rail': collapsed }"
      :aria-label="collapsed ? locale.gettext('Pinned') : undefined"
    >
      <li
        v-for="favorite in favorites"
        :key="favorite.id"
        class="sao-menu-tree__row"
        :class="{ 'sao-menu-tree__row--active': favorite.id === activeId }"
      >
        <button
          type="button"
          class="sao-menu-tree__label"
          :aria-label="collapsed ? favorite.name : undefined"
          :title="collapsed ? favorite.name : undefined"
          :aria-current="favorite.id === activeId ? 'page' : undefined"
          @click="activateFavorite(favorite, $event)"
        >
          <ResolvedIcon
            v-if="favorite.icon || !collapsed"
            :factory="icons"
            :name="favorite.icon"
          />
          <SaoIcon
            v-else
            name="tryton-star"
          />
          <span v-if="!collapsed">{{ favorite.name }}</span>
        </button>
      </li>
    </ul>
  </template>
  <ul
    class="sao-menu-tree"
    :class="{ 'sao-menu-tree--rail': collapsed }"
    :role="collapsed ? undefined : 'tree'"
    :aria-label="locale.gettext('Menu')"
  >
    <li
      v-for="{ entry, depth } in rows"
      :key="entry.id"
      :role="collapsed ? undefined : 'treeitem'"
      :aria-level="collapsed ? undefined : depth + 1"
      :aria-expanded="!collapsed && entry.children.length ? expanded.has(entry.id) : undefined"
      :aria-current="!collapsed && entry.id === activeId ? 'page' : undefined"
      class="sao-menu-tree__item"
    >
      <div
        class="sao-menu-tree__row"
        :class="{ 'sao-menu-tree__row--active': isActive(entry) }"
        :style="collapsed ? undefined : { paddingInlineStart: `${depth * 1.1 + 0.25}rem` }"
      >
        <button
          type="button"
          class="sao-menu-tree__label"
          :aria-label="collapsed ? entry.name : undefined"
          :title="collapsed ? entry.name : undefined"
          :aria-current="collapsed && entry.id === activeId ? 'page' : undefined"
          @click="activate(entry, $event)"
        >
          <ResolvedIcon
            v-if="entry.icon || !collapsed"
            :factory="icons"
            :name="entry.icon"
          />
          <SaoIcon
            v-else
            :name="entry.children.length ? 'tryton-open' : 'tryton-menu'"
          />
          <span v-if="!collapsed">{{ entry.name }}</span>
        </button>
        <button
          v-if="!collapsed && entry.favorite !== null"
          type="button"
          class="sao-menu-tree__favorite"
          :aria-label="entry.favorite ? locale.gettext('Remove from favorites') : locale.gettext('Add to favorites')"
          :title="entry.favorite ? locale.gettext('Remove from favorites') : locale.gettext('Add to favorites')"
          @click.stop="emit('favorite', entry)"
        >
          <ResolvedIcon
            :factory="icons"
            :name="entry.favorite ? 'tryton-star' : 'tryton-star-border'"
          />
        </button>
        <button
          v-if="!collapsed && entry.children.length"
          type="button"
          class="sao-menu-tree__expander"
          :aria-label="expanded.has(entry.id)
            ? locale.gettext('Collapse %1', entry.name)
            : locale.gettext('Expand %1', entry.name)"
          @click.stop="emit('toggle', entry)"
        >
          <span
            class="sao-menu-tree__chevron"
            :class="{
              'sao-menu-tree__chevron--open': expanded.has(entry.id),
              'sao-menu-tree__chevron--rtl': locale.direction === 'rtl',
            }"
            aria-hidden="true"
          />
        </button>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.sao-menu-tree__heading {
  color: var(--sao-muted);
  font-size: 0.75rem;
  margin: 0 0.5rem 0.25rem;
}

.sao-menu-tree__pinned {
  border-block-end: 1px solid var(--sao-border);
  padding-block-end: 0.35rem;
  margin-block-end: 0.5rem;
}

.sao-menu-tree {
  list-style: none;
  margin: 0;
  padding: 0;
}

.sao-menu-tree__row {
  align-items: center;
  display: flex;
  gap: 0.1rem;
  min-inline-size: 0;
  border-radius: 0.45rem;
  margin-block: 0.0625rem;
  padding-inline-end: 0.25rem;
  color: var(--sao-muted);
  transition: background 120ms ease, color 120ms ease;
}

.sao-menu-tree__row--active {
  background: var(--sao-primary-soft);
  color: var(--sao-text);
}

.sao-menu-tree__row--active .sao-menu-tree__label {
  font-weight: 650;
}

.sao-menu-tree__row--active .sao-icon {
  color: var(--sao-text);
}

.sao-menu-tree__row--active .sao-menu-tree__label .sao-icon {
  background: var(--sao-surface);
}

.sao-menu-tree__row:not(.sao-menu-tree__row--active):hover,
.sao-menu-tree__row:not(.sao-menu-tree__row--active):focus-within {
  background: var(--sao-menu-hover, #e9ecef);
  color: var(--sao-text);
}

.sao-menu-tree button {
  border: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
}

.sao-menu-tree__expander {
  align-items: center;
  background: transparent;
  display: inline-flex;
  flex: 0 0 1.35rem;
  inline-size: 1.35rem;
  justify-content: center;
  padding: 0.25rem 0;
  color: color-mix(in srgb, currentColor 72%, transparent);
}

.sao-menu-tree__chevron {
  inline-size: 0.43rem;
  block-size: 0.43rem;
  border-inline-end: 1.5px solid currentColor;
  border-block-end: 1.5px solid currentColor;
  transform: rotate(-45deg);
  transition: transform 120ms ease;
}

.sao-menu-tree__chevron--rtl {
  transform: rotate(135deg);
}

.sao-menu-tree__chevron--open {
  transform: rotate(45deg);
}

.sao-menu-tree__label {
  align-items: center;
  background: transparent;
  display: flex;
  flex: 1;
  gap: 0.5rem;
  min-inline-size: 0;
  padding: 0.4375rem 0.375rem;
  text-align: start;
  font-size: 0.875rem;
  font-weight: 550;
}

.sao-menu-tree__label .sao-icon {
  flex: 0 0 auto;
  inline-size: 1.3rem;
  block-size: 1.3rem;
  padding: 0.1rem;
  border-radius: 0.35rem;
  background: transparent;
  color: var(--sao-muted);
}

.sao-menu-tree__label span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sao-menu-tree__favorite {
  background: transparent;
  border-radius: 0.5rem;
  padding: 0.25rem;
}

.sao-menu-tree__favorite:not(:hover, :focus-visible) {
  opacity: 0.6;
}

.sao-menu-tree--rail {
  display: grid;
  justify-items: center;
  gap: 0.25rem;
  padding-block: 0.25rem;
}

.sao-menu-tree--rail.sao-menu-tree__pinned {
  margin-block-end: 0.25rem;
  padding-block-end: 0.5rem;
}

.sao-menu-tree--rail .sao-menu-tree__row {
  margin: 0;
  padding: 0;
}

.sao-menu-tree--rail .sao-menu-tree__row--active {
  box-shadow: inset 0 0 0 1px var(--sao-border);
}

.sao-menu-tree--rail .sao-menu-tree__label {
  justify-content: center;
  inline-size: 2.25rem;
  block-size: 2.25rem;
  padding: 0;
  border-radius: inherit;
}

.sao-menu-tree--rail .sao-menu-tree__label:focus-visible {
  outline-offset: -2px;
}

.sao-menu-tree--rail .sao-menu-tree__row--active .sao-menu-tree__label .sao-icon {
  background: transparent;
}
</style>
