<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import {
  SaoApp,
  SaoButton,
  SaoCard,
  SaoCardList,
  SaoHeader,
  SaoPage,
  SaoProgressBar,
  SaoSection,
  SaoSummaryBar,
} from '@sao-vue/design'
import { formatDate } from '@sao-vue/sdk'
import Inventur from './Inventur.vue'
import { inventories } from './sample-data'
import type { Inventory } from './sample-data'

const activeInventory = shallowRef<Inventory | null>(null)

const warehouseCount = new Set(inventories.map(inventory => inventory.warehouse)).size
const groupedInventories = computed(() => {
  const groups = new Map<string, Inventory[]>()
  for (const inventory of inventories) {
    groups.set(inventory.warehouse, [...groups.get(inventory.warehouse) ?? [], inventory])
  }
  return [...groups].map(([warehouse, items]) => ({ warehouse, items }))
})

function dateLabel(inventory: Inventory): string {
  return formatDate('%d.%m.%Y', inventory.date, 'de')
}

function openInventory(inventory: Inventory): void {
  activeInventory.value = inventory
}
</script>

<template>
  <Inventur
    v-if="activeInventory"
    :inventory="activeInventory"
    @overview="activeInventory = null"
  />
  <SaoApp v-else>
    <SaoHeader
      subtitle="Offene Inventuren nach Lager"
      title="Inventurzählung"
    >
      <template #actions>
        <SaoButton aria-current="page">
          Übersicht
        </SaoButton>
      </template>
    </SaoHeader>

    <SaoPage>
      <SaoSummaryBar
        :primary="`${inventories.length} offene Inventuren`"
        :secondary="`${warehouseCount} Lagerbereiche`"
      />

      <SaoSection
        v-for="group in groupedInventories"
        :key="group.warehouse"
        :title="group.warehouse"
      >
        <SaoCardList>
          <SaoCard
            v-for="inventory in group.items"
            :key="inventory.id"
            :meta="`${inventory.zone} · ${dateLabel(inventory)}`"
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
    </SaoPage>
  </SaoApp>
</template>
