<script setup lang="ts">
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import { SaoAppLauncher } from '@sao-vue/design'
import type { SaoAppLauncherItem } from '@sao-vue/design'
import { onBeforeUnmount, shallowRef, watch } from 'vue'
import ResolvedIcon from './ResolvedIcon.vue'
import type { IconFactory } from './icons'
import { defaultSidebarAppRegistry, filterPermittedSidebarApps } from './apps'
import type { SidebarAppAccessLoader, SidebarAppEntry, SidebarAppRegistry } from './apps'

const props = withDefaults(defineProps<{
  access: SidebarAppAccessLoader
  icons: IconFactory
  entries?: readonly SidebarAppEntry[]
  groups?: unknown
  administrator?: unknown
  locale?: Locale
  registry?: SidebarAppRegistry
}>(), {
  entries: () => [],
  groups: undefined,
  administrator: undefined,
  locale: () => english,
  registry: () => defaultSidebarAppRegistry,
})

const emit = defineEmits<{
  error: [error: unknown]
}>()

const visibleEntries = shallowRef<readonly SidebarAppEntry[]>([])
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

async function open(item: SaoAppLauncherItem) {
  const entry = visibleEntries.value.find(candidate => candidate.id === item.id)
  if (!entry) return
  try {
    await entry.open()
  } catch (error) {
    emit('error', error)
  }
}
</script>

<template>
  <SaoAppLauncher
    :apps="visibleEntries"
    embedded
    :empty-text="locale.gettext('No apps are available for this user.')"
    :subtitle="locale.gettext('Open an app without filling the menu with every entry.')"
    :title="locale.gettext('Apps')"
    @open="void open($event)"
  >
    <template #icon="{ app }">
      <ResolvedIcon
        :factory="icons"
        :name="visibleEntries.find(entry => entry.id === app.id)?.icon"
      />
    </template>
  </SaoAppLauncher>
</template>
