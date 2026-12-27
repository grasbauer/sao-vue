<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import { onBeforeUnmount, shallowRef, watch } from 'vue'
import type { IconFactory } from './icons'
import ResolvedIcon from './ResolvedIcon.vue'
import SaoIcon from './SaoIcon.vue'
import { defaultSidebarAppRegistry, filterPermittedSidebarApps } from './apps'
import type { SidebarAppAccessLoader, SidebarAppEntry, SidebarAppRegistry } from './apps'

const props = withDefaults(defineProps<{
  access: SidebarAppAccessLoader
  icons: IconFactory
  collapsed?: boolean
  groups?: unknown
  administrator?: unknown
  locale?: Locale
  registry?: SidebarAppRegistry
}>(), {
  collapsed: false,
  groups: undefined,
  administrator: undefined,
  locale: () => english,
  registry: () => defaultSidebarAppRegistry,
})

const emit = defineEmits<{
  activate: [entry: SidebarAppEntry]
  error: [error: unknown]
}>()

const visibleEntries = shallowRef<readonly SidebarAppEntry[]>([])
let generation = 0
let unsubscribe: (() => void) | undefined

async function refresh() {
  const current = ++generation
  const entries = props.registry.entries
  const filtered = entries.length
    ? await filterPermittedSidebarApps(entries, { groups: props.groups, administrator: props.administrator, access: props.access })
    : []
  if (current === generation) visibleEntries.value = filtered
}

watch(
  () => [props.registry, props.access, props.groups, props.administrator] as const,
  () => { void refresh() },
)
watch(() => props.registry, registry => {
  unsubscribe?.()
  unsubscribe = registry.subscribe(() => void refresh())
  void refresh()
}, { immediate: true })

onBeforeUnmount(() => {
  generation += 1
  unsubscribe?.()
})

async function activate(entry: SidebarAppEntry) {
  emit('activate', entry)
  try {
    await entry.open()
  } catch (error) {
    emit('error', error)
  }
}
</script>

<template>
  <section
    v-if="visibleEntries.length"
    :aria-label="locale.gettext('Apps')"
  >
    <h2 v-if="!collapsed">
      {{ locale.gettext('Apps') }}
    </h2>
    <ul :data-layout="collapsed ? 'rail' : undefined">
      <li
        v-for="entry in visibleEntries"
        :key="entry.id"
      >
        <div>
          <button
            type="button"
            :aria-label="collapsed ? entry.name : undefined"
            :title="collapsed ? entry.name : undefined"
            @click="void activate(entry)"
          >
            <ResolvedIcon
              v-if="entry.icon || !collapsed"
              :factory="icons"
              :name="entry.icon"
            />
            <SaoIcon
              v-else
              name="tryton-menu"
            />
            <span v-if="!collapsed">{{ entry.name }}</span>
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
section {
  margin-block-start: 0.5rem;
  padding-block-start: 0.5rem;
  border-block-start: 1px solid var(--sao-border);
}

h2 {
  color: var(--sao-muted);
  font-size: 0.75rem;
  margin: 0 var(--sao-menu-icon-inset, 0.375rem) 0.25rem;
}

ul {
  list-style: none;
  margin: 0;
  padding: 0;
}

li > div {
  align-items: center;
  display: flex;
  min-inline-size: 0;
  border-radius: 0.45rem;
  margin-block: 0.0625rem;
  color: var(--sao-muted);
  transition: background 120ms ease, color 120ms ease;
}

li > div:hover,
li > div:focus-within {
  background: var(--sao-menu-hover, #e9ecef);
  color: var(--sao-text);
}

button {
  align-items: center;
  background: transparent;
  border: 0;
  box-shadow: none;
  color: inherit;
  cursor: pointer;
  display: flex;
  flex: 1;
  font: inherit;
  gap: 0.5rem;
  justify-content: start;
  min-block-size: 0;
  min-inline-size: 0;
  padding: 0.4375rem var(--sao-menu-icon-inset, 0.375rem);
  text-align: start;
  transform: none;
}

button .sao-icon {
  flex: 0 0 auto;
  inline-size: 1.25rem;
  block-size: 1.25rem;
  padding: 0;
  border-radius: 0.35rem;
  background: transparent;
  color: var(--sao-muted);
}

button span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

ul[data-layout='rail'] {
  display: grid;
  justify-items: center;
  gap: 0.25rem;
  padding-block: 0.25rem;
}

ul[data-layout='rail'] li > div {
  margin: 0;
  padding: 0;
}

ul[data-layout='rail'] button {
  justify-content: center;
  inline-size: 2.25rem;
  block-size: 2.25rem;
  padding: 0;
  border-radius: inherit;
}

ul[data-layout='rail'] button:focus-visible {
  outline-offset: -2px;
}
</style>
