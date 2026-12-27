<script setup lang="ts">
/* global Element, Event, HTMLButtonElement, HTMLDetailsElement, HTMLElement, HTMLFormElement, document, window */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, useSlots, watch } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import SaoIcon from './SaoIcon.vue'
import NotificationBadge from './NotificationBadge.vue'
import { useShellControls } from './useShellControls'
import { workspaceShortcutDefinitions } from '../workspace/shortcuts'
import './theme.css'

const props = withDefaults(defineProps<{
  title?: string
  locale?: Locale
  searchable?: boolean
  version?: string
  docUrl?: string
  notificationCount?: number
  notificationBadgeVisible?: boolean
}>(), {
  title: '',
  locale: () => english,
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
  compact, phone, help, menuCollapsed, menuOpen, openHelp, closeMenu, openMenu,
  searchEntry, searchOpen, searchToggle, showAccessKeys, toggleSearch,
} = useShellControls()
const query = ref('')
const menuToggle = ref<HTMLButtonElement>()
const menuClose = ref<HTMLButtonElement>()
const drawerOpen = computed(() => Boolean(slots.menu) && compact.value && menuOpen.value)
const navbarSearch = ref<HTMLElement>()
const sidebarSearch = ref<HTMLElement>()
const searchForm = ref<HTMLFormElement>()
const searchHost = computed(() => compact.value || !slots.menu ? navbarSearch.value : sidebarSearch.value)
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
  if (phone.value) void toggleSearch(false)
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
  if (searchForm.value && !searchForm.value.contains(target) && !searchToggle.value?.contains(target)) {
    emit('searchDismiss')
  }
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
    :data-accesskeys="showAccessKeys"
    :lang="locale.language"
    :dir="locale.direction"
  >
    <header
      v-if="compact || !slots.menu"
      :inert="drawerOpen"
    >
      <button
        v-if="slots.menu"
        ref="menuToggle"
        class="sao-button"
        type="button"
        :aria-label="locale.gettext('Menu')"
        :aria-controls="`${id}-menu`"
        :aria-expanded="menuOpen"
        @click="menuOpen = !menuOpen"
      >
        <NotificationBadge
          :count="notificationCount"
          :visible="notificationBadgeVisible"
        />
        <SaoIcon name="tryton-menu" />
      </button>
      <span>
        <img
          :src="brandIconUrl"
          alt="Tryton"
        >
        {{ title }}
      </span>
      <button
        v-if="searchable && phone"
        ref="searchToggle"
        class="sao-button"
        type="button"
        :aria-label="locale.gettext('Global search')"
        aria-keyshortcuts="Control+K"
        :aria-expanded="searchOpen"
        :aria-controls="`${id}-search`"
        @click="toggleSearch()"
      >
        <SaoIcon name="tryton-search" />
      </button>
      <div
        v-if="searchable"
        v-show="!phone || searchOpen"
        ref="navbarSearch"
      />
      <button
        v-if="!slots.menu"
        class="sao-button"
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
        @keydown.esc="compact && closeDrawer()"
      >
        <header>
          <template v-if="compact">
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
          </template>
          <template v-else>
            <button
              class="sao-button"
              type="button"
              :aria-label="locale.gettext('Menu')"
              :aria-controls="`${id}-menu`"
              :aria-expanded="menuOpen"
              @click="menuOpen = !menuOpen"
            >
              <SaoIcon name="tryton-menu" />
            </button>
            <div
              v-if="!menuCollapsed && searchable"
              ref="sidebarSearch"
            />
          </template>
        </header>
        <button
          v-if="menuCollapsed && searchable"
          ref="searchToggle"
          class="sao-button"
          type="button"
          :aria-label="locale.gettext('Global search')"
          :title="locale.gettext('Global search')"
          aria-keyshortcuts="Control+K"
          @click="toggleSearch(true)"
        >
          <SaoIcon name="tryton-search" />
        </button>
        <div>
          <slot
            name="menu"
            :collapsed="menuCollapsed"
            :expand="openMenu"
          />
        </div>
        <footer
          v-if="!compact || drawerOpen"
        >
          <slot
            name="menu-footer"
            :collapsed="menuCollapsed"
          />
        </footer>
      </nav>
      <div
        v-if="drawerOpen"
        aria-hidden="true"
        @click="closeDrawer"
      />
      <main :inert="drawerOpen">
        <slot />
      </main>
    </div>
    <Teleport
      v-if="searchHost"
      :to="searchHost"
    >
      <form
        :id="`${id}-search`"
        ref="searchForm"
        role="search"
        @submit.prevent="submitSearch"
        @keydown.esc.stop.prevent="dismissSearch"
      >
        <label>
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
            dir="ltr"
            aria-hidden="true"
          >Ctrl+K</kbd>
        </label>
        <slot
          name="search-results"
          :query="query"
        />
      </form>
    </Teleport>
    <dialog
      ref="help"
      class="sao-dialog"
      :aria-labelledby="`${id}-help`"
    >
      <h2 :id="`${id}-help`">
        {{ locale.gettext('Help') }}
        <small v-if="version">{{ version }}</small>
      </h2>
      <div>
        <h3>{{ locale.gettext('Keyboard shortcuts') }}</h3>
        <div>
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
          class="sao-button"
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


