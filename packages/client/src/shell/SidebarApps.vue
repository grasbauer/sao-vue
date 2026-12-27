<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import { onBeforeUnmount, ref, watch } from 'vue'
import SaoIcon from './SaoIcon.vue'
import { defaultSidebarAppRegistry, filterPermittedSidebarApps } from './apps'
import type { SidebarAppAccessLoader, SidebarAppEntry, SidebarAppRegistry } from './apps'

const props = withDefaults(defineProps<{
  access: SidebarAppAccessLoader
  collapsed?: boolean
  entries?: readonly SidebarAppEntry[]
  groups?: unknown
  administrator?: unknown
  locale?: Locale
  registry?: SidebarAppRegistry
}>(), {
  collapsed: false,
  entries: () => [],
  groups: undefined,
  administrator: undefined,
  locale: () => english,
  registry: () => defaultSidebarAppRegistry,
})

const emit = defineEmits<{
  activate: []
  error: [error: unknown]
}>()

const visibleEntries = ref<readonly SidebarAppEntry[]>([])
let generation = 0
let unsubscribe: (() => void) | undefined

async function refresh() {
  const current = ++generation
  try {
    const entries = [...props.entries, ...props.registry.entries]
    const filtered = entries.length
      ? await filterPermittedSidebarApps(entries, { groups: props.groups, administrator: props.administrator, access: props.access })
      : []
    if (current === generation) visibleEntries.value = filtered
  } catch (error) {
    if (current === generation) emit('error', error)
  }
}

watch(
  () => [props.entries, props.registry, props.access, props.groups, props.administrator] as const,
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
</script>

<template>
  <section
    :hidden="visibleEntries.length === 0"
    :aria-label="locale.gettext('Apps')"
  >
    <ul
      v-if="visibleEntries.length"
      :data-layout="collapsed ? 'rail' : undefined"
    >
      <li>
        <div>
          <button
            type="button"
            :aria-label="collapsed ? locale.gettext('Apps') : undefined"
            :title="collapsed ? locale.gettext('Apps') : undefined"
            @click="emit('activate')"
          >
            <SaoIcon name="tryton-launch" />
            <span v-if="!collapsed">{{ locale.gettext('Apps') }}</span>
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
