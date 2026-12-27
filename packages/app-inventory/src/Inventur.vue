<script setup lang="ts">
import { computed, reactive, shallowRef, watch } from 'vue'
import {
  SaoApp,
  SaoButton,
  SaoDataTable,
  SaoFilterPills,
  SaoHeader,
  SaoInput,
  SaoProgressSummary,
  SaoSearchInput,
  SaoStatusBadge,
  SaoToolbar,
} from '@sao-vue/design'
import { formatDate } from '@sao-vue/sdk'
import { formatDifference, formatQuantity } from './inventory'
import type { Inventory, InventoryRow } from './inventory'

defineOptions({ name: 'InventurScaffold' })

const props = withDefaults(defineProps<{
  inventory: Inventory
  saveError?: string
  jumps?: boolean
  embedded?: boolean
}>(), { saveError: undefined, jumps: false, embedded: false })
const emit = defineEmits<{
  overview: []
  save: [rowId: number, quantityText: string]
  jumpInventory: []
  jumpProduct: [row: InventoryRow]
}>()

const filters = ['Alle', 'Offen', 'Differenzen', 'Gezählt']
const activeFilter = shallowRef('Alle')
const search = shallowRef('')
const drafts = reactive<Record<number, string>>({})

watch(() => props.inventory.rows, rows => {
  for (const key of Object.keys(drafts)) {
    if (!rows.some(row => row.id === Number(key))) delete drafts[Number(key)]
  }
  for (const row of rows) {
    drafts[row.id] ??= formatQuantity(row.actual)
  }
}, { immediate: true })

const visibleRows = computed(() => {
  const needle = search.value.trim().toLocaleLowerCase('de-DE')
  return props.inventory.rows.filter(row => {
    if (activeFilter.value === 'Offen' && row.actual !== null) return false
    if (activeFilter.value === 'Gezählt' && row.actual === null) return false
    if (activeFilter.value === 'Differenzen' && (row.difference === null || row.difference === 0)) return false
    if (!needle) return true
    return [row.article, row.description, row.lot]
      .some(value => value.toLocaleLowerCase('de-DE').includes(needle))
  })
})

function dateLabel(): string {
  return formatDate('%d.%m.%Y', props.inventory.date, 'de')
}

function progressText(): string {
  return `${props.inventory.counted} / ${props.inventory.total} gezählt · ${props.inventory.differences} Differenzen · ${visibleRows.value.length} sichtbar`
}

function statusTone(status: InventoryRow['status']): 'neutral' | 'success' {
  return status === 'gespeichert' ? 'success' : 'neutral'
}

function draft(row: InventoryRow): string {
  return drafts[row.id] ?? formatQuantity(row.actual)
}

function saveRow(row: InventoryRow): void {
  emit('save', row.id, draft(row))
}
</script>

<template>
  <SaoApp :data-embedded="embedded || undefined">
    <SaoHeader
      compact
      :subtitle="`${inventory.location} · Inventur ${inventory.id} · ${dateLabel()}`"
      :title="`Inventur ${inventory.id}`"
    >
      <template #actions>
        <SaoButton
          v-if="jumps"
          @click="emit('jumpInventory')"
        >
          In Tryton öffnen
        </SaoButton>
        <SaoButton @click="emit('overview')">
          Übersicht
        </SaoButton>
      </template>
    </SaoHeader>

    <main>
      <SaoToolbar aria-label="Inventurfilter">
        <SaoSearchInput
          v-model="search"
          label="Artikel suchen oder scannen"
          placeholder="Artikelnummer, Name, Hersteller oder Lot suchen / scannen …"
        />
        <SaoFilterPills
          v-model="activeFilter"
          aria-label="Statusfilter"
          :options="filters"
        />
        <SaoProgressSummary
          :label="`Zählfortschritt Inventur ${inventory.id}`"
          :max="inventory.total"
          :text="progressText()"
          :value="inventory.counted"
        />
      </SaoToolbar>

      <p
        v-if="saveError"
        role="alert"
      >
        {{ saveError }}
      </p>

      <SaoDataTable aria-label="Inventurpositionen">
        <thead>
          <tr>
            <th scope="col">
              ARTIKEL
            </th>
            <th scope="col">
              LOT
            </th>
            <th
              scope="col"
              data-align="numeric"
            >
              SOLL
            </th>
            <th
              scope="col"
              data-align="numeric"
            >
              IST
            </th>
            <th scope="col">
              EINHEIT
            </th>
            <th
              scope="col"
              data-align="numeric"
            >
              DIFF.
            </th>
            <th scope="col">
              STATUS
            </th>
            <th scope="col">
              ZULETZT VON
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="visibleRows.length === 0">
            <td colspan="8">
              Keine Positionen gefunden.
            </td>
          </tr>
          <tr
            v-for="row in visibleRows"
            :key="row.id"
          >
            <td>
              <button
                v-if="jumps && row.productId !== null"
                type="button"
                @click="emit('jumpProduct', row)"
              >
                <strong>{{ row.article }}</strong>
              </button>
              <strong v-else>{{ row.article }}</strong>
              {{ row.description }}
            </td>
            <td>{{ row.lot }}</td>
            <td data-align="numeric">
              {{ formatQuantity(row.expected) }}
            </td>
            <td data-align="numeric">
              <SaoInput
                :aria-label="`Ist-Menge für ${row.article}`"
                :model-value="draft(row)"
                numeric
                @update:model-value="drafts[row.id] = $event"
                @change="saveRow(row)"
              />
            </td>
            <td>{{ row.unit }}</td>
            <td data-align="numeric">
              {{ formatDifference(row.difference) }}
            </td>
            <td>
              <SaoStatusBadge :tone="statusTone(row.status)">
                {{ row.status }}
              </SaoStatusBadge>
            </td>
            <td>
              <small>{{ row.countedBy }}</small>
            </td>
          </tr>
        </tbody>
      </SaoDataTable>
    </main>
  </SaoApp>
</template>

<style scoped>
td button {
  min-block-size: 0;
  display: inline;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  color: var(--sao-primary-strong);
  font-weight: var(--sao-font-weight-semibold);
  text-align: start;
}

td button:hover {
  background: transparent;
  color: var(--sao-primary-strong);
  text-decoration: underline;
}
</style>
