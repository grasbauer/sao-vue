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
import { formatDifference, formatQuantity, parseQuantity } from './inventory'
import type { Inventory, InventoryRow } from './inventory'

defineOptions({ name: 'InventurScaffold' })

const props = withDefaults(defineProps<{
  inventory: Inventory
  saveError?: string
  invalidRowId?: number | null
  jumps?: boolean
  embedded?: boolean
}>(), { saveError: undefined, invalidRowId: null, jumps: false, embedded: false })
const emit = defineEmits<{
  overview: []
  save: [rowId: number, quantityText: string]
  jumpInventory: []
  jumpProduct: [row: InventoryRow]
}>()

const filters = ['Alle', 'Offen', 'Differenzen', 'Gezählt']
const activeFilter = shallowRef('Alle')
const search = shallowRef('')
const tableMode = shallowRef(false)
const selectedRowId = shallowRef<number | null>(null)
const scanMatchIds = shallowRef<number[] | null>(null)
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
  const scanIds = scanMatchIds.value
  const sourceRows = scanIds
    ? props.inventory.rows.filter(row => scanIds.includes(row.id))
    : props.inventory.rows
  const filtered = sourceRows.filter(row => {
    if (activeFilter.value === 'Offen' && row.actual !== null) return false
    if (activeFilter.value === 'Gezählt' && row.actual === null) return false
    if (activeFilter.value === 'Differenzen' && (row.difference === null || row.difference === 0)) return false
    return true
  })
  if (!needle) return filtered
  const matches = filtered.filter(row => [row.article, row.description, row.lot]
    .some(value => value.toLocaleLowerCase('de-DE').includes(needle)))
  const exactMatches = matches.filter(row =>
    row.article.toLocaleLowerCase('de-DE') === needle || row.lot.toLocaleLowerCase('de-DE') === needle)
  if (!exactMatches.length) return matches
  const exactIds = new Set(exactMatches.map(row => row.id))
  return [...exactMatches, ...matches.filter(row => !exactIds.has(row.id))]
})

const scanChoiceRows = computed(() => {
  return scanMatchIds.value === null || selectedRowId.value !== null ? [] : visibleRows.value
})

const selectedRow = computed(() => {
  if (scanChoiceRows.value.length) return null
  return visibleRows.value.find(row => row.id === selectedRowId.value) ?? visibleRows.value[0] ?? null
})

watch(search, () => {
  scanMatchIds.value = null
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

function numericDraft(row: InventoryRow): number {
  try {
    return parseQuantity(draft(row)) ?? row.actual ?? 0
  } catch {
    return row.actual ?? 0
  }
}

function adjust(row: InventoryRow, delta: number): void {
  drafts[row.id] = formatQuantity(Math.max(0, numericDraft(row) + delta))
}

function liveDifference(row: InventoryRow): string {
  try {
    const quantity = parseQuantity(draft(row))
    if (quantity === null || row.expected === null) return '–'
    return formatDifference(quantity - row.expected)
  } catch {
    return formatDifference(row.difference)
  }
}

function selectRelative(direction: 1 | -1): void {
  const rows = visibleRows.value
  if (!rows.length) return
  const current = selectedRow.value
  const index = current ? rows.indexOf(current) : 0
  selectedRowId.value = rows[(index + direction + rows.length) % rows.length].id
}

function scanSelect(): void {
  if (tableMode.value) return
  const needle = search.value.trim().toLocaleLowerCase('de-DE')
  if (!needle) return
  const exactMatches = props.inventory.rows.filter(row =>
    row.article.toLocaleLowerCase('de-DE') === needle || row.lot.toLocaleLowerCase('de-DE') === needle)
  if (exactMatches.length > 1) {
    activeFilter.value = 'Alle'
    selectedRowId.value = null
    scanMatchIds.value = exactMatches.map(row => row.id)
    return
  }
  const match = exactMatches.length === 1
    ? exactMatches[0]
    : exactMatches.length === 0 && visibleRows.value.length === 1 ? visibleRows.value[0] : null
  if (!match) return
  activeFilter.value = 'Alle'
  selectedRowId.value = match.id
  scanMatchIds.value = null
  search.value = ''
}

function chooseScannedRow(row: InventoryRow): void {
  selectedRowId.value = row.id
  scanMatchIds.value = null
  search.value = ''
}

function toggleTableMode(): void {
  tableMode.value = !tableMode.value
  if (!tableMode.value) activeFilter.value = 'Alle'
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
          :aria-pressed="tableMode ? 'true' : 'false'"
          @click="toggleTableMode"
        >
          {{ tableMode ? 'Zählen' : 'Tabelle' }}
        </SaoButton>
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
          placeholder="Scan oder Artikelnummer eingeben …"
          @keydown.enter.prevent="scanSelect"
        />
        <SaoFilterPills
          v-if="tableMode"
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

      <section
        v-if="!tableMode"
        data-counting
        aria-label="Einzelfassung"
      >
        <div
          v-if="scanChoiceRows.length"
          data-scan-choice
        >
          <p>Mehrere Positionen gefunden. Bitte Lot wählen.</p>
          <button
            v-for="row in scanChoiceRows"
            :key="row.id"
            type="button"
            @click="chooseScannedRow(row)"
          >
            <strong>{{ row.article }}</strong>
            <span>Lot {{ row.lot || 'ohne Lot' }}</span>
            <small>Soll {{ formatQuantity(row.expected) }} {{ row.unit }}</small>
          </button>
        </div>
        <p v-else-if="!selectedRow">
          Keine Positionen gefunden.
        </p>
        <template v-else>
          <nav aria-label="Inventurposition wählen">
            <button
              type="button"
              aria-label="Vorherige Position"
              @click="selectRelative(-1)"
            >
              ←
            </button>
            <button
              v-if="jumps && selectedRow.productId !== null"
              type="button"
              data-product
              @click="emit('jumpProduct', selectedRow)"
            >
              <small>Artikel {{ selectedRow.article }}</small>
              <strong>{{ selectedRow.description || selectedRow.article }}</strong>
              <small v-if="selectedRow.lot">Lot {{ selectedRow.lot }}</small>
            </button>
            <div
              v-else
              data-product
            >
              <small>Artikel {{ selectedRow.article }}</small>
              <strong>{{ selectedRow.description || selectedRow.article }}</strong>
              <small v-if="selectedRow.lot">Lot {{ selectedRow.lot }}</small>
            </div>
            <button
              type="button"
              aria-label="Nächste Position"
              @click="selectRelative(1)"
            >
              →
            </button>
          </nav>

          <dl>
            <div>
              <dt>Soll</dt>
              <dd>{{ formatQuantity(selectedRow.expected) }}</dd>
            </div>
            <div>
              <dt>Differenz</dt>
              <dd>{{ liveDifference(selectedRow) }}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                <SaoStatusBadge :tone="statusTone(selectedRow.status)">
                  {{ selectedRow.status }}
                </SaoStatusBadge>
              </dd>
            </div>
          </dl>

          <div
            role="group"
            data-stepper
            :aria-label="`Ist-Menge für ${selectedRow.article}`"
          >
            <button
              type="button"
              aria-label="Menge verringern"
              @click="adjust(selectedRow, -1)"
            >
              −
            </button>
            <SaoInput
              :aria-label="`Ist-Menge für ${selectedRow.article}`"
              :model-value="draft(selectedRow)"
              :aria-invalid="invalidRowId === selectedRow.id ? 'true' : undefined"
              numeric
              @update:model-value="drafts[selectedRow.id] = $event"
            />
            <button
              type="button"
              aria-label="Menge erhöhen"
              @click="adjust(selectedRow, 1)"
            >
              +
            </button>
          </div>

          <p>
            <small>
              {{ selectedRow.unit }}
              <template v-if="selectedRow.countedBy"> · zuletzt von {{ selectedRow.countedBy }}</template>
            </small>
          </p>

          <SaoButton
            data-primary
            @click="saveRow(selectedRow)"
          >
            Speichern
          </SaoButton>
        </template>
      </section>

      <SaoDataTable
        v-else
        aria-label="Inventurpositionen"
      >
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
                :aria-invalid="invalidRowId === row.id ? 'true' : undefined"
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
[data-counting] {
  max-inline-size: 37rem;
  display: grid;
  gap: var(--sao-space-xl);
  margin: var(--sao-space-3xl) auto;
  padding-inline: var(--sao-space-xl);
  text-align: center;
}

[data-counting] nav {
  display: grid;
  grid-template-columns: 3.5rem minmax(0, 1fr) 3.5rem;
  align-items: stretch;
  gap: var(--sao-space-md);
}

[data-counting] nav > button {
  min-block-size: 4.5rem;
  border-radius: 1rem;
  font-size: 1.5rem;
}

[data-counting] [data-product] {
  display: grid;
  align-content: center;
  gap: 0.125rem;
  min-block-size: 4.5rem;
  padding: var(--sao-space-md);
  overflow: hidden;
  border: 1px solid var(--sao-border);
  border-radius: 1rem;
  background: var(--sao-surface);
  box-shadow: 0 1px 2px rgb(9 9 11 / 4%);
}

[data-counting] [data-product] strong {
  overflow: hidden;
  font-size: 1.25rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

[data-counting] [data-product] small {
  color: var(--sao-muted);
}

[data-scan-choice] {
  display: grid;
  gap: var(--sao-space-md);
}

[data-scan-choice] p {
  margin: 0;
  color: var(--sao-muted);
}

[data-scan-choice] button {
  display: grid;
  gap: 0.125rem;
  padding: var(--sao-space-lg);
  border-radius: 1rem;
  text-align: center;
}

[data-scan-choice] button span,
[data-scan-choice] button small {
  color: var(--sao-muted);
}

[data-counting] dl {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--sao-space-md);
  margin: 0;
}

[data-counting] dl > div {
  padding: var(--sao-space-md);
  border: 1px solid var(--sao-border);
  border-radius: 0.8rem;
  background: var(--sao-surface-subtle, var(--sao-menu-surface));
}

[data-counting] dt {
  color: var(--sao-muted);
  font-size: 0.75rem;
  font-weight: var(--sao-font-weight-semibold);
  text-transform: uppercase;
}

[data-counting] dd {
  margin: 0.125rem 0 0;
  font-size: 1.5rem;
  font-weight: var(--sao-font-weight-bold);
  font-variant-numeric: tabular-nums;
}

[data-stepper] {
  display: grid;
  grid-template-columns: 4.75rem minmax(7rem, 10rem) 4.75rem;
  justify-content: center;
  gap: var(--sao-space-md);
}

[data-stepper] button {
  min-block-size: 4.75rem;
  border-radius: 1.1rem;
  font-size: 2rem;
  font-weight: var(--sao-font-weight-bold);
}

[data-stepper] input {
  width: 100%;
  min-block-size: 4.75rem;
  border-radius: 1.1rem;
  font-size: 2rem;
  font-weight: var(--sao-font-weight-bold);
  text-align: center;
}

[data-counting] > button[data-primary] {
  min-block-size: 3.5rem;
  border-color: transparent;
  background: var(--sao-primary);
  color: #fff;
  font-size: 1.125rem;
}

[data-counting] > button[data-primary]:hover:not(:disabled) {
  border-color: transparent;
  background: var(--sao-primary-strong);
  color: #fff;
}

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

@media (max-width: 520px) {
  [data-counting] {
    margin-block: var(--sao-space-xl);
    padding-inline: var(--sao-space-sm);
  }

  [data-counting] dl {
    grid-template-columns: 1fr;
  }
}
</style>
