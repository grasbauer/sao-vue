<script setup lang="ts">
/* global HTMLDetailsElement */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { ref } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { FavoriteEntry } from './menu'
import type { IconFactory } from './icons'
import ResolvedIcon from './ResolvedIcon.vue'

withDefaults(defineProps<{
  favorites: readonly FavoriteEntry[] | null
  icons: IconFactory
  locale?: Locale
}>(), { locale: () => english })

const emit = defineEmits<{
  open: []
  activate: [favorite: FavoriteEntry]
}>()

const details = ref<HTMLDetailsElement>()

function open() {
  if (details.value?.open) emit('open')
}

function activate(favorite: FavoriteEntry) {
  details.value?.removeAttribute('open')
  emit('activate', favorite)
}
</script>

<template>
  <details
    ref="details"
    class="sao-favorites"
    data-sao-dropdown="true"
    @toggle="open"
  >
    <summary
      class="sao-button sao-favorites__toggle"
      :title="locale.gettext('Favorites')"
      :aria-label="locale.gettext('Favorites')"
    >
      <ResolvedIcon
        :factory="icons"
        name="tryton-bookmarks"
      />
    </summary>
    <ul
      class="sao-favorites__items"
      role="menu"
      :aria-label="locale.gettext('Favorites')"
    >
      <li
        v-if="favorites && !favorites.length"
        class="sao-favorites__empty"
        role="presentation"
      >
        {{ locale.gettext('Check menu entries to add favorites') }}
      </li>
      <li
        v-for="favorite in favorites ?? []"
        :key="favorite.id"
        role="presentation"
      >
        <button
          type="button"
          role="menuitem"
          @click="activate(favorite)"
        >
          <ResolvedIcon
            :factory="icons"
            :name="favorite.icon"
          />
          {{ favorite.name }}
        </button>
      </li>
    </ul>
  </details>
</template>

<style scoped>
.sao-favorites__toggle {
  cursor: pointer;
  display: inline-flex;
  list-style: none;
  border-radius: 999px;
}

.sao-favorites__toggle::-webkit-details-marker {
  display: none;
}

.sao-favorites__items {
  background: var(--sao-surface, #f8f8f8);
  border: 1px solid var(--sao-border, #ddd);
  border-radius: 0.85rem;
  box-shadow: 0 18px 50px rgb(24 28 55 / 18%);
  inset-block-end: calc(100% + 0.35rem);
  inset-inline-start: 0;
  inline-size: min(14rem, calc(100vw - 1.25rem));
  list-style: none;
  margin: 0;
  max-block-size: min(60dvh, calc(100dvh - 5.5rem));
  overflow: auto;
  padding: 0.35rem;
  position: absolute;
  z-index: 20;
}

.sao-favorites__empty {
  color: var(--sao-muted, #666);
  padding: 0.45rem 0.75rem;
}

.sao-favorites__items button {
  align-items: center;
  background: transparent;
  border: 0;
  border-radius: 0.55rem;
  display: flex;
  font: inherit;
  gap: 0.5rem;
  inline-size: 100%;
  padding: 0.45rem 0.65rem;
  text-align: start;
}

.sao-favorites__items button:hover,
.sao-favorites__items button:focus-visible {
  background: var(--sao-menu-hover, #e9ecef);
}
</style>
