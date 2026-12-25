<script setup lang="ts">
/* global Element, Event, HTMLButtonElement, HTMLDetailsElement, document, window */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, useSlots, watch } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import SaoIcon from './SaoIcon.vue'
import NotificationBadge from './NotificationBadge.vue'
import { useShellControls } from './useShellControls'
import { workspaceShortcutDefinitions } from '../workspace/shortcuts'
import './theme.css'

const props = withDefaults(defineProps<{
  title?: string
  company?: string
  locale?: Locale
  searchable?: boolean
  version?: string
  docUrl?: string
  notificationCount?: number
  notificationBadgeVisible?: boolean
}>(), {
  title: '',
  locale: () => english,
  company: '',
  version: '',
  docUrl: '',
  notificationCount: 0,
  notificationBadgeVisible: true,
})

const emit = defineEmits<{
  search: [query: string]
  searchInput: [query: string]
  searchNavigate: [direction: 1 | -1]
  searchDismiss: []
  searchFocus: [query: string]
}>()
const shortcutDefinitions = workspaceShortcutDefinitions(message => props.locale.gettext(message))
const tabShortcuts = shortcutDefinitions.filter(definition => definition.id)
const globalShortcuts = shortcutDefinitions.filter(definition => !definition.id)

const slots = useSlots()
const id = useId()
const {
  compact, phone, help, menuCollapsed, menuOpen, menuPreference, openHelp, closeMenu, openMenu,
  searchEntry, searchOpen, searchToggle, showAccessKeys, toggleSearch,
} = useShellControls()
const query = ref('')
const menuToggle = ref<HTMLButtonElement>()
const menuClose = ref<HTMLButtonElement>()
const drawerOpen = computed(() => Boolean(slots.menu) && compact.value && menuOpen.value)
const brandIconUrl = `${import.meta.env.BASE_URL}images/tryton-icon.png`
watch(query, value => emit('searchInput', value))
watch(drawerOpen, open => { if (open) menuClose.value?.focus() }, { flush: 'post' })

function submitSearch() {
  if (query.value.trim()) emit('search', query.value.trim())
}

function clearSearch() {
  query.value = ''
}

function dismissSearch() {
  emit('searchDismiss')
  if (searchToggle.value?.getClientRects().length) void toggleSearch(false)
  else searchEntry.value?.blur()
}

async function closeDrawer() {
  closeMenu()
  await nextTick()
  menuToggle.value?.focus()
}

function closeOutsideDropdowns(event: Event) {
  const target = event.target
  if (!(target instanceof Element)) return
  for (const details of document.querySelectorAll<HTMLDetailsElement>('details[data-sao-dropdown][open]')) {
    if (!details.contains(target)) details.removeAttribute('open')
  }
}

onMounted(() => {
  window.addEventListener('pointerdown', closeOutsideDropdowns, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', closeOutsideDropdowns, true)
})

defineExpose({ clearSearch, openHelp, closeMenu })
</script>

<template>
  <div
    class="sao-shell"
    :class="{ 'sao-shell--accesskeys': showAccessKeys }"
    :lang="locale.language"
    :dir="locale.direction"
  >
    <header
      class="sao-navbar"
      :inert="drawerOpen"
    >
      <button
        v-if="slots.menu"
        ref="menuToggle"
        class="sao-button sao-navbar__button sao-navbar__menu"
        type="button"
        :aria-label="locale.gettext('Menu')"
        :aria-controls="`${id}-menu`"
        :aria-expanded="menuOpen"
        @click="menuPreference = !menuOpen"
      >
        <NotificationBadge
          :count="notificationCount"
          :visible="notificationBadgeVisible"
        />
        <SaoIcon name="tryton-menu" />
      </button>
      <span class="sao-navbar__brand">
        <img
          class="sao-navbar__brand-icon"
          :src="brandIconUrl"
          alt="Tryton"
        >
        {{ title }}
      </span>
      <span
        v-if="company"
        class="sao-navbar__company"
        :title="company"
        dir="auto"
      >{{ company }}</span>
      <button
        v-if="searchable"
        ref="searchToggle"
        class="sao-button sao-navbar__button sao-navbar__search-toggle"
        type="button"
        :aria-label="locale.gettext('Global search')"
        :aria-expanded="searchOpen"
        :aria-controls="`${id}-search`"
        @click="toggleSearch()"
      >
        <SaoIcon name="tryton-search" />
      </button>
      <form
        v-if="searchable"
        :id="`${id}-search`"
        class="sao-navbar__search"
        :class="{ 'sao-navbar__search--open': searchOpen }"
        role="search"
        @submit.prevent="submitSearch"
        @keydown.esc.prevent="dismissSearch"
      >
        <div class="sao-input-icon">
          <SaoIcon name="tryton-search" />
          <input
            ref="searchEntry"
            v-model="query"
            class="sao-input"
            type="search"
            :aria-label="locale.gettext('Global search')"
            aria-keyshortcuts="Control+K"
            :placeholder="locale.gettext('Global search')"
            dir="auto"
            @focus="emit('searchFocus', query)"
            @keydown.down.prevent="emit('searchNavigate', 1)"
            @keydown.up.prevent="emit('searchNavigate', -1)"
          >
          <kbd
            class="sao-navbar__search-hint"
            dir="ltr"
            aria-hidden="true"
          >Ctrl+K</kbd>
        </div>
        <slot
          name="search-results"
          :query="query"
        />
      </form>
      <slot
        name="toolbar"
        :phone="phone"
      />
      <button
        v-if="!phone || !slots.toolbar"
        class="sao-button sao-navbar__button sao-navbar__help"
        type="button"
        :aria-label="locale.gettext('Show this help')"
        aria-keyshortcuts="F1"
        @click="openHelp"
      >
        <SaoIcon name="tryton-question" />
      </button>
    </header>
    <div
      class="sao-layout"
      :data-menu-open="menuOpen"
      :data-menu-collapsed="menuCollapsed"
    >
      <nav
        v-if="slots.menu"
        :id="`${id}-menu`"
        class="sao-menu"
        :aria-label="locale.gettext('Menu')"
        @keydown.esc="closeDrawer"
      >
        <div class="sao-menu__content">
          <div class="sao-menu__header">
            <span>{{ locale.gettext('Menu') }}</span>
            <button
              ref="menuClose"
              class="sao-button"
              type="button"
              :aria-label="locale.gettext('Close menu')"
              @click="closeDrawer"
            >
              <SaoIcon name="tryton-close" />
            </button>
          </div>
          <slot
            name="menu"
            :collapsed="menuCollapsed"
            :expand="openMenu"
          />
        </div>
        <div
          v-if="!compact"
          class="sao-menu__footer"
        >
          <button
            class="sao-button sao-menu__rail-toggle"
            type="button"
            :aria-label="menuCollapsed ? locale.gettext('Expand sidebar') : locale.gettext('Collapse sidebar')"
            :title="menuCollapsed ? locale.gettext('Expand sidebar') : locale.gettext('Collapse sidebar')"
            :aria-expanded="menuOpen"
            @click="menuPreference = !menuOpen"
          >
            <svg
              class="sao-icon sao-icon--mirror"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path :d="menuCollapsed ? 'M16 4v12M3 10h9m-3-3 3 3-3 3' : 'M4 4v12m13-6H8m3-3-3 3 3 3'" />
            </svg>
          </button>
        </div>
      </nav>
      <div
        v-if="drawerOpen"
        class="sao-menu-scrim"
        aria-hidden="true"
        @click="closeDrawer"
      />
      <main
        class="sao-workspace"
        :inert="drawerOpen"
      >
        <slot />
      </main>
    </div>
    <dialog
      ref="help"
      class="sao-dialog"
      :aria-labelledby="`${id}-help`"
    >
      <h2 :id="`${id}-help`">
        {{ locale.gettext('Help') }}
        <small v-if="version">{{ version }}</small>
      </h2>
      <div class="sao-help__body">
        <h3>{{ locale.gettext('Keyboard shortcuts') }}</h3>
        <div class="sao-help__columns">
          <section>
            <h4>{{ locale.gettext('Global shortcuts') }}</h4>
            <dl>
              <template
                v-for="definition in globalShortcuts"
                :key="definition.shortcut"
              >
                <dt>{{ definition.label }}</dt>
                <dd><kbd dir="ltr">{{ definition.shortcut }}</kbd></dd>
              </template>
            </dl>
          </section>
          <section>
            <h4>{{ locale.gettext('Tab shortcuts') }}</h4>
            <dl>
              <template
                v-for="definition in tabShortcuts"
                :key="definition.shortcut"
              >
                <dt>{{ definition.label }}</dt>
                <dd><kbd dir="ltr">{{ definition.shortcut }}</kbd></dd>
              </template>
            </dl>
          </section>
        </div>
      </div>
      <form method="dialog">
        <a
          v-if="docUrl"
          class="sao-button sao-help__documentation"
          :href="docUrl"
          target="_blank"
          rel="noreferrer noopener"
        >
          {{ locale.gettext('Documentation...') }}
        </a>
        <button
          type="submit"
          class="sao-button"
        >
          {{ locale.gettext('Close') }}
        </button>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.sao-navbar__menu {
  position: relative;
}
</style>
