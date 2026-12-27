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
import { formatDate } from '@sao-vue/sdk'
import type { RpcTransport, SaoHostContext, SaoHostJump } from '@sao-vue/sdk'
import Inventur from './Inventur.vue'
import {
  loadInventories,
  parseQuantity,
  withRowQuantity,
  writeRowQuantity,
} from './inventory'
import type { Inventory, InventoryRow } from './inventory'
import { createInventoryTransport, inventoryDatabase, isUnauthorized, loginTryton } from './tryton'

const props = withDefaults(defineProps<{
  transport?: RpcTransport
  host?: SaoHostContext
  embedded?: boolean
}>(), { transport: undefined, host: undefined, embedded: false })

const transport = props.transport ?? props.host?.transport ?? createInventoryTransport()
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
  return cause instanceof Error ? cause.message : String(cause)
}

async function reload(): Promise<void> {
  loading.value = true
  error.value = ''
  loginRequired.value = false
  try {
    inventories.value = await loadInventories(transport)
  } catch (cause) {
    if (isUnauthorized(cause) && !props.host) loginRequired.value = true
    else error.value = errorText(cause)
  } finally {
    loading.value = false
  }
}

onMounted(() => void reload())

function dateLabel(inventory: Inventory): string {
  return formatDate('%d.%m.%Y', inventory.date, 'de')
}

async function login(): Promise<void> {
  loginBusy.value = true
  loginError.value = ''
  try {
    await loginTryton(loginName.value, password.value)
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

function jump(target: SaoHostJump): void {
  if (!props.host) return
  saveError.value = ''
  saveErrorRowId.value = null
  void Promise.resolve(props.host.jump(target)).catch(cause => {
    saveError.value = errorText(cause)
  })
}

function jumpInventory(): void {
  const inventory = activeInventory.value
  if (!inventory) return
  jump({
    model: 'stock.inventory',
    resId: inventory.id,
    name: `Inventur ${inventory.id}`,
  })
}

function jumpProduct(row: InventoryRow): void {
  if (row.productId === null) return
  jump({
    model: 'product.product',
    resId: row.productId,
    name: row.description || row.article,
  })
}

function databaseLabel(): string {
  return props.host?.database ?? inventoryDatabase()
}

async function saveQuantity(rowId: number, quantityText: string): Promise<void> {
  const inventory = activeInventory.value
  if (!inventory) return
  saveError.value = ''
  saveErrorRowId.value = null
  try {
    const quantity = parseQuantity(quantityText)
    const row = inventory.rows.find(item => item.id === rowId)
    const timestamp = await writeRowQuantity(transport, rowId, quantity, row?.timestamp ?? null)
    const updated = withRowQuantity(inventory, rowId, quantity, timestamp)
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
    :jumps="!!host"
    :embedded="embedded"
    @overview="activeInventory = null"
    @save="saveQuantity"
    @jump-inventory="jumpInventory"
    @jump-product="jumpProduct"
  />
  <SaoApp
    v-else
    :data-embedded="embedded || undefined"
  >
    <SaoHeader
      :subtitle="`Offene Inventuren aus ${databaseLabel()}`"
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
        @submit.prevent="void login()"
      >
        <p>
          Bitte bei {{ databaseLabel() }} anmelden.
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
