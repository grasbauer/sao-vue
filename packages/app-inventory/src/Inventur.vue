<script setup lang="ts">
import { shallowRef } from 'vue'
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
import { inventoryRows } from './sample-data'
import type { Inventory, InventoryRow } from './sample-data'

defineOptions({ name: 'InventurScaffold' })

const props = defineProps<{ inventory: Inventory }>()
const emit = defineEmits<{ overview: [] }>()

const filters = ['Alle', 'Offen', 'Differenzen', 'Gezählt']
const activeFilter = shallowRef('Alle')

function dateLabel(): string {
  return formatDate('%d.%m.%Y', props.inventory.date, 'de')
}

function progressText(): string {
  return `${props.inventory.counted} / ${props.inventory.total} gezählt · ${props.inventory.differences} Differenzen · ${inventoryRows.length} sichtbar`
}

function statusTone(status: InventoryRow['status']): 'neutral' | 'success' {
  return status === 'gespeichert' ? 'success' : 'neutral'
}
</script>

<template>
  <SaoApp>
    <SaoHeader
      compact
      :subtitle="`${inventory.warehouse} · ${inventory.zone} · Inventur ${inventory.id} · ${dateLabel()}`"
      :title="`Inventur ${inventory.id}`"
    >
      <template #actions>
        <SaoButton @click="emit('overview')">
          Übersicht
        </SaoButton>
      </template>
    </SaoHeader>

    <main>
      <SaoToolbar aria-label="Inventurfilter">
        <SaoSearchInput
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
          <tr
            v-for="row in inventoryRows"
            :key="row.article + row.description"
          >
            <td>
              <strong>{{ row.article }}</strong> {{ row.description }}
            </td>
            <td>{{ row.lot }}</td>
            <td data-align="numeric">
              {{ row.expected }}
            </td>
            <td data-align="numeric">
              <SaoInput
                :aria-label="`Ist-Menge für ${row.article}`"
                :model-value="row.actual"
                numeric
              />
            </td>
            <td>{{ row.unit }}</td>
            <td data-align="numeric">
              {{ row.difference }}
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
