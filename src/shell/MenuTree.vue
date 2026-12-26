<script setup lang="ts">
/* global FocusEvent, HTMLDetailsElement, HTMLElement, HTMLUListElement, MouseEvent, Node, document */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, ref } from 'vue'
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
      class="sao-menu-tree sao-menu-tree__pinned sao-menu-tree--rail"
    >
      <li
        class="sao-menu-tree__row"
        :class="{ 'sao-menu-tree__row--active': pinnedActive }"
      >
        <details
          ref="flyout"
          data-sao-dropdown="true"
          @focusout="leaveFlyout"
          @keydown.esc="dismissFlyout"
        >
          <summary
            class="sao-menu-tree__label"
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
            class="sao-menu-tree__flyout"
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
      <h2 class="sao-menu-tree__heading">
        {{ locale.gettext('Pinned') }}
      </h2>
      <ul
        ref="pinnedList"
        class="sao-menu-tree sao-menu-tree__pinned"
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
        :style="collapsed || !depth ? undefined : { paddingInlineStart: `${depth * 1.1}rem` }"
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
  margin: 0 var(--sao-menu-icon-inset, 0.375rem) 0.25rem;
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
  padding: 0.4375rem var(--sao-menu-icon-inset, 0.375rem);
  text-align: start;
  font-size: 0.875rem;
  font-weight: 550;
}

.sao-menu-tree__label .sao-icon {
  flex: 0 0 auto;
  inline-size: 1.25rem;
  block-size: 1.25rem;
  padding: 0;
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

summary.sao-menu-tree__label {
  cursor: pointer;
  list-style: none;
}

summary.sao-menu-tree__label::-webkit-details-marker {
  display: none;
}

.sao-menu-tree__flyout {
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

.sao-menu-tree__flyout button {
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

.sao-menu-tree__flyout .sao-icon {
  flex: none;
  inline-size: 1.1rem;
  block-size: 1.1rem;
}

.sao-menu-tree__flyout button:hover,
.sao-menu-tree__flyout button:focus-visible {
  background: var(--sao-menu-hover, #e9ecef);
}

.sao-menu-tree__flyout button[aria-current='page'] {
  background: var(--sao-primary-soft);
  font-weight: 650;
}
</style>
