<script setup lang="ts">
/* global FocusEvent, HTMLDetailsElement, HTMLElement, HTMLUListElement, MouseEvent, Node, document */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, ref } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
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

const pinnedList = ref<HTMLUListElement>()
const flyout = ref<HTMLDetailsElement>()
const flyoutPosition = ref<Record<string, string>>({})
const pinnedActive = computed(() => props.favorites.some(favorite => favorite.id === props.activeId))

function placeFlyout() {
  if (!flyout.value) return
  const { top, left, right } = flyout.value.getBoundingClientRect()
  const inlineStart = props.locale.direction === 'rtl' ? document.documentElement.clientWidth - left : right
  flyoutPosition.value = {
    insetBlockStart: `${top}px`,
    insetInlineStart: `calc(${inlineStart}px + 0.5rem)`,
    maxBlockSize: `calc(100dvh - ${top}px - 0.5rem)`,
  }
}

function closeFlyout() {
  flyout.value?.removeAttribute('open')
}

function dismissFlyout() {
  closeFlyout()
  flyout.value?.querySelector('summary')?.focus()
}

function leaveFlyout(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && !flyout.value?.contains(event.relatedTarget)) closeFlyout()
}

async function openSidebarAt(id: number, target: () => HTMLElement | null | undefined) {
  for (const entry of props.entries) {
    if (props.expanded.has(entry.id) && !findMenuEntry([entry], id)) emit('toggle', entry)
  }
  emit('expand')
  await nextTick()
  const button = target()
  button?.focus({ preventScroll: true })
  button?.scrollIntoView?.({ block: 'start', inline: 'nearest' })
}

function activate(entry: MenuEntry, event: MouseEvent) {
  const button = event.currentTarget as HTMLElement
  if (props.collapsed) void openSidebarAt(entry.id, () => button)
  if (entry.children.length && !props.expanded.has(entry.id)) emit('toggle', entry)
  emit('activate', entry)
}

function activateFavorite(entry: FavoriteEntry) {
  if (props.collapsed) {
    void openSidebarAt(entry.id, () => pinnedList.value?.querySelector<HTMLElement>(`[data-menu-id="${entry.id}"]`))
  }
  emit('activateFavorite', entry)
}
</script>

<template>
  <template v-if="favorites.length">
    <ul
      v-if="collapsed"
      class="sao-menu-tree"
      data-pinned
      data-layout="rail"
    >
      <li :data-active="pinnedActive">
        <details
          ref="flyout"
          data-sao-dropdown="true"
          @focusout="leaveFlyout"
          @keydown.esc="dismissFlyout"
        >
          <summary
            :aria-label="locale.gettext('Pinned')"
            :title="locale.gettext('Pinned')"
            @click="placeFlyout"
          >
            <svg
              class="sao-icon"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M7 3h6M8 3v5l-3 3v1.5h10V11l-3-3V3m-2 9.5V18" />
            </svg>
          </summary>
          <ul
            :style="flyoutPosition"
            :aria-label="locale.gettext('Pinned')"
          >
            <li
              v-for="favorite in favorites"
              :key="favorite.id"
            >
              <button
                type="button"
                :aria-current="favorite.id === activeId ? 'page' : undefined"
                @click="activateFavorite(favorite)"
              >
                <ResolvedIcon
                  :factory="icons"
                  :name="favorite.icon"
                />
                <span>{{ favorite.name }}</span>
              </button>
            </li>
          </ul>
        </details>
      </li>
    </ul>
    <template v-else>
      <h2>
        {{ locale.gettext('Pinned') }}
      </h2>
      <ul
        ref="pinnedList"
        class="sao-menu-tree"
        data-pinned
      >
        <li
          v-for="favorite in favorites"
          :key="favorite.id"
          :data-active="favorite.id === activeId"
        >
          <button
            type="button"
            :data-menu-id="favorite.id"
            :aria-current="favorite.id === activeId ? 'page' : undefined"
            @click="activateFavorite(favorite)"
          >
            <ResolvedIcon
              :factory="icons"
              :name="favorite.icon"
            />
            <span>{{ favorite.name }}</span>
          </button>
        </li>
      </ul>
    </template>
  </template>
  <ul
    class="sao-menu-tree"
    :data-layout="collapsed ? 'rail' : undefined"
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
    >
      <div
        :data-active="isActive(entry)"
        :style="collapsed || !depth ? undefined : { paddingInlineStart: `${depth * 1.1}rem` }"
      >
        <button
          type="button"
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
          :aria-pressed="entry.favorite"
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
          :aria-expanded="expanded.has(entry.id)"
          :aria-label="expanded.has(entry.id)
            ? locale.gettext('Collapse %1', entry.name)
            : locale.gettext('Expand %1', entry.name)"
          @click.stop="emit('toggle', entry)"
        />
      </div>
    </li>
  </ul>
</template>

<style scoped>
h2 {
  color: var(--sao-muted);
  font-size: 0.75rem;
  margin: 0 var(--sao-menu-icon-inset, 0.375rem) 0.25rem;
}

.sao-menu-tree[data-pinned] {
  border-block-end: 1px solid var(--sao-border);
  padding-block-end: 0.35rem;
  margin-block-end: 0.5rem;
}

.sao-menu-tree {
  list-style: none;
  margin: 0;
  padding: 0;
}

.sao-menu-tree li > div,
.sao-menu-tree[data-layout='rail'][data-pinned] > li {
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

.sao-menu-tree [data-active='true'] {
  background: var(--sao-primary-soft);
  color: var(--sao-text);
}

.sao-menu-tree [data-active='true'] > button:first-child,
.sao-menu-tree [data-active='true'] summary,
.sao-menu-tree [data-active='true'] > div > button:first-child {
  font-weight: 650;
}

.sao-menu-tree [data-active='true'] .sao-icon {
  color: var(--sao-text);
}

.sao-menu-tree [data-active='true'] > button:first-child .sao-icon,
.sao-menu-tree [data-active='true'] summary .sao-icon,
.sao-menu-tree [data-active='true'] > div > button:first-child .sao-icon {
  background: var(--sao-surface);
}

.sao-menu-tree li > div:not([data-active='true']):hover,
.sao-menu-tree li > div:not([data-active='true']):focus-within {
  background: var(--sao-menu-hover, #e9ecef);
  color: var(--sao-text);
}

.sao-menu-tree button {
  min-block-size: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  font: inherit;
  color: inherit;
  justify-content: start;
  transform: none;
  cursor: pointer;
}

.sao-menu-tree li > div > button[aria-expanded] {
  align-items: center;
  background: transparent;
  display: inline-flex;
  flex: 0 0 1.35rem;
  inline-size: 1.35rem;
  justify-content: center;
  padding: 0.25rem 0;
  color: color-mix(in srgb, currentColor 72%, transparent);
}

.sao-menu-tree li > div > button[aria-expanded]::before {
  content: '';
  box-sizing: border-box;
  inline-size: 0.43rem;
  block-size: 0.43rem;
  border-inline-end: 1.5px solid currentColor;
  border-block-end: 1.5px solid currentColor;
  transform: rotate(-45deg);
  transition: transform 120ms ease;
}

.sao-menu-tree li > div > button[aria-expanded]:dir(rtl)::before {
  transform: rotate(135deg);
}

.sao-menu-tree li > div > button[aria-expanded='true']::before {
  transform: rotate(45deg);
}

.sao-menu-tree li > div > button:first-child,
.sao-menu-tree[data-pinned] > li > button,
.sao-menu-tree summary {
  align-items: center;
  background: transparent;
  display: flex;
  flex: 1;
  gap: 0.5rem;
  min-inline-size: 0;
  padding: 0.4375rem var(--sao-menu-icon-inset, 0.375rem);
  text-align: start;
}

.sao-menu-tree li > div > button:first-child .sao-icon,
.sao-menu-tree[data-pinned] > li > button .sao-icon,
.sao-menu-tree summary .sao-icon {
  flex: 0 0 auto;
  inline-size: 1.25rem;
  block-size: 1.25rem;
  padding: 0;
  border-radius: 0.35rem;
  background: transparent;
  color: var(--sao-muted);
}

.sao-menu-tree li > div > button:first-child span,
.sao-menu-tree[data-pinned] > li > button span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sao-menu-tree li > div > button[aria-pressed] {
  background: transparent;
  border-radius: 0.5rem;
  padding: 0.25rem;
}

.sao-menu-tree li > div > button[aria-pressed]:not(:hover, :focus-visible) {
  opacity: 0.6;
}

.sao-menu-tree[data-layout='rail'] {
  display: grid;
  justify-items: center;
  gap: 0.25rem;
  padding-block: 0.25rem;
}

.sao-menu-tree[data-layout='rail'][data-pinned] {
  margin-block-end: 0.25rem;
  padding-block-end: 0.5rem;
}

.sao-menu-tree[data-layout='rail'] li > div,
.sao-menu-tree[data-layout='rail'][data-pinned] > li {
  margin: 0;
  padding: 0;
}

.sao-menu-tree[data-layout='rail'] [data-active='true'] {
  box-shadow: inset 0 0 0 1px var(--sao-border);
}

.sao-menu-tree[data-layout='rail'] li > div > button:first-child,
.sao-menu-tree[data-layout='rail'] summary {
  justify-content: center;
  inline-size: 2.25rem;
  block-size: 2.25rem;
  padding: 0;
  border-radius: inherit;
}

.sao-menu-tree[data-layout='rail'] li > div > button:first-child:focus-visible,
.sao-menu-tree[data-layout='rail'] summary:focus-visible {
  outline-offset: -2px;
}

.sao-menu-tree[data-layout='rail'] [data-active='true'] button:first-child .sao-icon {
  background: transparent;
}

.sao-menu-tree summary {
  font-size: 0.875rem;
  font-weight: 550;
  cursor: pointer;
  list-style: none;
}

.sao-menu-tree summary::-webkit-details-marker {
  display: none;
}

.sao-menu-tree details > ul {
  position: fixed;
  z-index: 20;
  inline-size: max-content;
  min-inline-size: 12rem;
  max-inline-size: min(20rem, calc(100vw - 4.5rem));
  overflow: auto;
  margin: 0;
  padding: 0.35rem;
  list-style: none;
  border: 1px solid var(--sao-border);
  border-radius: 0.85rem;
  background: var(--sao-surface);
  box-shadow: 0 18px 50px rgb(24 28 55 / 18%);
  color: var(--sao-text);
  font-size: 0.875rem;
}

.sao-menu-tree details > ul button {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  inline-size: 100%;
  padding: 0.45rem 0.65rem;
  border-radius: 0.55rem;
  background: transparent;
  text-align: start;
  overflow-wrap: anywhere;
}

.sao-menu-tree details > ul .sao-icon {
  flex: none;
  inline-size: 1.1rem;
  block-size: 1.1rem;
}

.sao-menu-tree details > ul button:hover,
.sao-menu-tree details > ul button:focus-visible {
  background: var(--sao-menu-hover, #e9ecef);
}

.sao-menu-tree details > ul button[aria-current='page'] {
  background: var(--sao-primary-soft);
  font-weight: 650;
}
</style>
