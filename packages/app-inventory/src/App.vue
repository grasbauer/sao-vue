<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import {
  SaoApp,
  SaoButton,
  SaoCard,
  SaoCardList,
  SaoHeader,
  SaoInput,
  SaoPage,
  SaoProgressBar,
  SaoSection,
  SaoSummaryBar,
} from '@sao-vue/design'
import { createSession, formatDate, login, RpcError } from '@sao-vue/sdk'
import type { DataSession } from '@sao-vue/sdk'
import Inventur from './Inventur.vue'
import {
  loadInventories,
  parseQuantity,
  saveRowQuantity,
} from './inventory'
import type { Inventory } from './inventory'

const database = import.meta.env.VITE_TRYTON_DATABASE
  || `demo${import.meta.env.VITE_TRYTON_SERIES || '8.2'}`

const props = withDefaults(defineProps<{
  session?: DataSession
}>(), { session: undefined })

const session = shallowRef<DataSession>(props.session ?? createSession({ database }))
const inventories = shallowRef<Inventory[]>([])
const activeInventory = shallowRef<Inventory | null>(null)
const loading = shallowRef(true)
const error = shallowRef('')
const saveError = shallowRef('')
const saveErrorRowId = shallowRef<number | null>(null)
const loginRequired = shallowRef(false)
const loginError = shallowRef('')
const loginName = shallowRef('')
const password = shallowRef('')
const loginBusy = shallowRef(false)

const warehouseCount = computed(() => new Set(inventories.value.map(inventory => inventory.location)).size)
const groupedInventories = computed(() => {
  const groups = new Map<string, Inventory[]>()
  for (const inventory of inventories.value) {
    groups.set(inventory.location, [...groups.get(inventory.location) ?? [], inventory])
  }
  return [...groups].map(([location, items]) => ({ location, items }))
})

function errorText(cause: unknown): string {
  return cause instanceof RpcError ? cause.failure.kind
    : cause instanceof Error ? cause.message : String(cause)
}

function isUnauthorized(cause: unknown): boolean {
  return cause instanceof RpcError && cause.failure.kind === 'unauthorized'
}

async function reload(): Promise<void> {
  loading.value = true
  error.value = ''
  loginRequired.value = false
  try {
    inventories.value = await loadInventories(session.value)
  } catch (cause) {
    if (isUnauthorized(cause) && !props.session) loginRequired.value = true
    else error.value = errorText(cause)
  } finally {
    loading.value = false
  }
}

onMounted(() => void reload())

function dateLabel(inventory: Inventory): string {
  return formatDate('%d.%m.%Y', inventory.date, 'de')
}

async function signIn(): Promise<void> {
  loginBusy.value = true
  loginError.value = ''
  try {
    session.value = await login({
      database, login: loginName.value, password: password.value, language: 'de',
    })
    password.value = ''
    await reload()
  } catch (cause) {
    loginError.value = errorText(cause)
  } finally {
    loginBusy.value = false
  }
}

function openInventory(inventory: Inventory): void {
  saveError.value = ''
  saveErrorRowId.value = null
  activeInventory.value = inventory
}

async function saveQuantity(rowId: number, quantityText: string): Promise<void> {
  const inventory = activeInventory.value
  if (!inventory) return
  saveError.value = ''
  saveErrorRowId.value = null
  try {
    const updated = await saveRowQuantity(inventory, rowId, parseQuantity(quantityText))
    activeInventory.value = updated
    inventories.value = inventories.value.map(item => item.id === updated.id ? updated : item)
  } catch (cause) {
    saveError.value = errorText(cause)
    saveErrorRowId.value = rowId
  }
}
</script>

<template>
  <Inventur
    v-if="activeInventory"
    :inventory="activeInventory"
    :save-error="saveError"
    :invalid-row-id="saveErrorRowId"
    @overview="activeInventory = null"
    @save="saveQuantity"
  />
  <SaoApp v-else>
    <SaoHeader
      :subtitle="`Offene Inventuren aus ${database}`"
      title="Inventurzählung"
    >
      <template #actions>
        <SaoButton aria-current="page">
          Übersicht
        </SaoButton>
      </template>
    </SaoHeader>

    <SaoPage>
      <p v-if="loading">
        Inventuren werden aus Tryton geladen …
      </p>
      <form
        v-else-if="loginRequired"
        @submit.prevent="void signIn()"
      >
        <p>
          Bitte bei {{ database }} anmelden.
        </p>
        <label>
          Benutzer
          <SaoInput
            v-model="loginName"
            autocomplete="username"
            required
          />
        </label>
        <label>
          Passwort
          <SaoInput
            v-model="password"
            autocomplete="current-password"
            required
            type="password"
          />
        </label>
        <p
          v-if="loginError"
          role="alert"
        >
          {{ loginError }}
        </p>
        <SaoButton
          :disabled="loginBusy"
          type="submit"
        >
          {{ loginBusy ? 'Anmelden …' : 'Anmelden' }}
        </SaoButton>
      </form>
      <template v-else-if="error">
        <p role="alert">
          Tryton-Daten konnten nicht geladen werden: {{ error }}
        </p>
        <SaoButton @click="void reload()">
          Erneut versuchen
        </SaoButton>
      </template>
      <p v-else-if="inventories.length === 0">
        Keine offenen Inventuren vorhanden.
      </p>
      <template v-else>
        <SaoSummaryBar
          :primary="`${inventories.length} offene Inventuren`"
          :secondary="`${warehouseCount} Lagerbereiche`"
        />

        <SaoSection
          v-for="group in groupedInventories"
          :key="group.location"
          :title="group.location"
        >
          <SaoCardList>
            <SaoCard
              v-for="inventory in group.items"
              :key="inventory.id"
              :meta="dateLabel(inventory)"
              :title="`Inventur ${inventory.id}`"
              @click="openInventory(inventory)"
            >
              <SaoProgressBar
                :label="`Zählfortschritt Inventur ${inventory.id}`"
                :max="inventory.total"
                :value="inventory.counted"
              />
              <template #counts>
                <span>{{ inventory.counted }} / {{ inventory.total }} gezählt</span>
                <span>{{ inventory.differences }} Differenzen</span>
              </template>
            </SaoCard>
          </SaoCardList>
        </SaoSection>
      </template>
    </SaoPage>
  </SaoApp>
</template>
