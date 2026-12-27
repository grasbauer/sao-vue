<script setup lang="ts">
import SaoApp from './SaoApp.vue'
import SaoHeader from './SaoHeader.vue'
import SaoPage from './SaoPage.vue'
import type { SaoAppLauncherItem } from '../app-launcher'

withDefaults(defineProps<{
  apps: readonly SaoAppLauncherItem[]
  title?: string
  subtitle?: string
  emptyText?: string
  embedded?: boolean
}>(), {
  title: 'Apps',
  subtitle: undefined,
  emptyText: 'Keine Apps verfügbar.',
  embedded: false,
})

const emit = defineEmits<{
  open: [app: SaoAppLauncherItem]
}>()

function fallbackLabel(name: string): string {
  return [...name].slice(0, 2).join('').toUpperCase()
}
</script>

<template>
  <SaoApp :data-embedded="embedded || undefined">
    <SaoHeader
      :subtitle="subtitle"
      :title="title"
    />
    <SaoPage>
      <section
        v-if="apps.length"
        class="sao-app-launcher"
        :aria-label="title"
      >
        <ul>
          <li
            v-for="app in apps"
            :key="app.id"
          >
            <button
              type="button"
              @click="emit('open', app)"
            >
              <span aria-hidden="true">
                <slot
                  name="icon"
                  :app="app"
                >
                  {{ fallbackLabel(app.name) }}
                </slot>
              </span>
              <strong>{{ app.name }}</strong>
              <small v-if="app.description">{{ app.description }}</small>
            </button>
          </li>
        </ul>
      </section>
      <p v-else>
        {{ emptyText }}
      </p>
    </SaoPage>
  </SaoApp>
</template>
