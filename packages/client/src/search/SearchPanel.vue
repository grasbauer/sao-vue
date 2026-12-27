<script setup lang="ts">
/* global KeyboardEvent */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef } from 'vue'
import { humanize } from '@sao-vue/sdk'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import SearchFilters from './SearchFilters.vue'
import { filterChips, withoutFilterChip } from './filters'
import SaoIcon from '../shell/SaoIcon.vue'
import type { Bookmark, SearchBookmarks } from './bookmarks'
import type { SearchController, SearchInput, SearchPage } from './controller'

const props = withDefaults(defineProps<{
  controller: Pick<SearchController, 'page' | 'parser' | 'group' | 'search' | 'tabs' | 'canShowInactive'> & {
    subscribe?(listener: () => void): () => void
  }
  bookmarks?: SearchBookmarks
  locale?: Locale
  localeDateFormat?: string
  autoSearch?: boolean
}>(), { bookmarks: undefined, locale: () => english, localeDateFormat: undefined, autoSearch: true })
const emit = defineEmits<{ results: [page: SearchPage]; error: [error: unknown] }>()
const page = shallowRef(props.controller.page)
const text = ref(page.value.text)
const pending = ref(false)
const saving = ref(false)
const errorText = ref('')
const bookmarkError = ref('')
const lastValidText = ref(text.value)
const searched = ref(false)
const revision = ref(0)
const name = ref('')
const lastFilters = ref<string>()
const entry = useTemplateRef('entry')
const filters = useTemplateRef('filters')
const bookmarkDialog = useTemplateRef('bookmark-dialog')
const savedViews = useTemplateRef('saved-views')
const completionId = useId()
const bookmarkTitle = useId()
const parser = computed(() => {
  // Re-read Group context after each search, without proxying the model or records.
  void page.value
  return props.controller.parser
})
const completions = computed(() => {
  try {
    return Array.from(new Set(parser.value.completion(text.value).map(value => value.trim())))
  } catch (error) {
    if (error instanceof SyntaxError) return []
    throw error
  }
})
const model = computed(() => props.controller.group.model.name)
const entries = computed(() => {
  void revision.value
  return props.bookmarks?.get(model.value, parser.value) ?? []
})
const match = computed(() => {
  void revision.value
  try {
    return props.bookmarks?.match(model.value, parser.value, text.value)
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
})
const activeLabel = computed(() => props.locale.gettext(page.value.inactive ? 'Show active records' : 'Show inactive records'))
const chips = computed(() => filterChips(parser.value, text.value))
const range = computed(() => {
  const { ids, offset, count } = page.value
  if (!ids.length) return '0 / 0'
  const format = new Intl.NumberFormat(props.locale.language)
  return `${format.format(offset + 1)}–${format.format(offset + ids.length)} / ${format.format(count)}`
})

async function run(input?: SearchInput): Promise<SearchPage | undefined> {
  if (pending.value) return
  pending.value = true
  errorText.value = ''
  try {
    const result = await props.controller.search(input)
    if (result) {
      page.value = result
      text.value = result.text
      lastValidText.value = result.text
      searched.value = true
      emit('results', result)
    }
    return result
  } catch (error) {
    errorText.value = describe(error)
    emit('error', error)
  } finally {
    pending.value = false
  }
}

function describe(error: unknown) {
  return error instanceof Error && error.message ? error.message : props.locale.gettext('Error')
}

async function submit(input: SearchInput = {}) {
  const result = await run({ text: text.value, ...input })
  await nextTick()
  entry.value?.focus()
  return result
}

function submitKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  void submit()
}

function clear() {
  text.value = ''
  void submit()
}

function revert() {
  text.value = lastValidText.value
  void submit()
}

function removeChip(index: number) {
  text.value = withoutFilterChip(parser.value, text.value, index)
  void submit()
}

async function applyFilters(value: string) {
  text.value = value
  const result = await submit()
  if (result) lastFilters.value = result.text
}

async function save(action: () => Promise<void>) {
  saving.value = true
  bookmarkError.value = ''
  try {
    await action()
    revision.value += 1
  } catch (error) {
    bookmarkError.value = describe(error)
    emit('error', error)
  } finally {
    saving.value = false
  }
}

function closeSavedViews(restoreFocus = false) {
  savedViews.value?.removeAttribute('open')
  if (restoreFocus) savedViews.value?.querySelector('summary')?.focus()
}

function openBookmarkDialog() {
  name.value = ''
  closeSavedViews(true)
  bookmarkDialog.value?.showModal()
}

function removeBookmark() {
  const bookmarks = props.bookmarks
  const existing = match.value
  if (!bookmarks || !existing?.[3]) return
  closeSavedViews(true)
  void save(() => bookmarks.remove(model.value, existing[0]))
}

function addBookmark() {
  const bookmarks = props.bookmarks
  const label = name.value.trim()
  if (!bookmarks || !label) return
  void save(async () => {
    const domain = parser.value.parse(text.value)
    text.value = parser.value.string(domain)
    bookmarkDialog.value?.close()
    await bookmarks.add(model.value, label, domain)
  })
}

function activate(bookmark: Bookmark) {
  closeSavedViews()
  text.value = parser.value.string(bookmark[2])
  void submit()
}

// The screen also searches on its own, e.g. on reload or when leaving a restored record.
const unsubscribe = props.controller.subscribe?.(() => {
  const next = props.controller.page
  if (next === page.value) return
  page.value = next
  if (next.text !== lastValidText.value) {
    text.value = next.text
    lastValidText.value = next.text
  }
})
onBeforeUnmount(() => unsubscribe?.())

onMounted(() => {
  if (props.autoSearch) void run()
  const bookmarks = props.bookmarks
  if (bookmarks) void save(() => bookmarks.load())
})
</script>

<template>
  <section
    class="search-panel"
    :lang="locale.language"
    :dir="locale.direction"
    :aria-busy="pending"
  >
    <div>
      <div
        v-if="controller.tabs.length"
        role="group"
        :aria-label="locale.gettext('Filters')"
      >
        <button
          v-for="(tab, index) in controller.tabs"
          :key="index"
          class="sao-button"
          type="button"
          :disabled="pending"
          :aria-pressed="index === page.tab"
          @click="submit({ tab: index })"
        >
          {{ tab.label }}
          <span
            v-if="page.tabCounts[index] != null"
            :title="humanize(page.tabCounts[index]!, '', locale.language) + (page.tabCounts[index]! >= 1000 ? '+' : '')"
          >
            {{ page.tabCounts[index]! > 99 ? '99+' : page.tabCounts[index] }}
          </span>
        </button>
      </div>
      <form
        role="search"
        @submit.prevent="submit()"
      >
        <button
          class="sao-button"
          type="button"
          :disabled="pending"
          @click="filters?.open(lastFilters?.trim() !== text.trim())"
        >
          {{ locale.gettext('Filters') }}
        </button>
        <input
          ref="entry"
          v-model="text"
          class="sao-input"
          type="search"
          dir="auto"
          autocomplete="off"
          :placeholder="locale.gettext('Search')"
          :aria-label="locale.gettext('Search')"
          :readonly="pending"
          :list="completionId"
          @keydown.enter="submitKeydown"
        >
        <datalist :id="completionId">
          <option
            v-for="completion in completions"
            :key="completion"
            :value="completion"
          />
        </datalist>
        <button
          v-if="text"
          class="sao-button"
          type="button"
          :disabled="pending"
          :title="locale.gettext('Clear Search')"
          :aria-label="locale.gettext('Clear Search')"
          @click="clear"
        >
          <SaoIcon name="tryton-clear" />
        </button>
        <button
          class="sao-button"
          type="submit"
          :disabled="pending"
          :title="locale.gettext('Search')"
          :aria-label="locale.gettext('Search')"
        >
          <SaoIcon name="tryton-search" />
        </button>
        <button
          v-if="controller.canShowInactive"
          class="sao-button"
          type="button"
          :disabled="pending"
          :aria-pressed="page.inactive"
          :title="activeLabel"
          :aria-label="activeLabel"
          @click="submit({ inactive: !page.inactive })"
        >
          <SaoIcon :name="page.inactive ? 'tryton-unarchive' : 'tryton-archive'" />
        </button>
        <details
          v-if="bookmarks"
          ref="saved-views"
          class="saved-views"
          data-sao-dropdown="true"
          @keydown.esc="closeSavedViews(true)"
        >
          <summary class="sao-button">
            {{ locale.gettext('Saved views') }}
          </summary>
          <div>
            <span>{{ locale.gettext('My views') }}</span>
            <button
              v-for="bookmark in entries"
              :key="bookmark[0]"
              class="sao-button"
              type="button"
              :aria-current="bookmark[0] === match?.[0] ? 'true' : undefined"
              :disabled="pending || saving"
              @click="activate(bookmark)"
            >
              {{ bookmark[1] }}
            </button>
            <button
              class="sao-button"
              data-save-view
              type="button"
              :disabled="pending || saving || !text.trim() || !!match"
              @click="openBookmarkDialog"
            >
              {{ locale.gettext('Save current filter as view…') }}
            </button>
            <button
              v-if="match?.[3]"
              class="sao-button"
              type="button"
              :disabled="pending || saving"
              @click="removeBookmark"
            >
              {{ locale.gettext('Remove current view') }}
            </button>
          </div>
        </details>
        <span>
          <span
            role="status"
          >{{ range }}</span>
          <button
            class="sao-button"
            type="button"
            :disabled="pending || !page.hasPrevious"
            :title="locale.gettext('Previous')"
            :aria-label="locale.gettext('Previous')"
            @click="submit({ page: 'previous' })"
          >
            <SaoIcon name="tryton-back" />
          </button>
          <button
            class="sao-button"
            type="button"
            :disabled="pending || !page.hasNext"
            :title="locale.gettext('Next')"
            :aria-label="locale.gettext('Next')"
            @click="submit({ page: 'next' })"
          >
            <SaoIcon name="tryton-forward" />
          </button>
        </span>
      </form>
    </div>
    <div
      v-if="chips.length"
      class="chips"
      role="group"
      :aria-label="locale.gettext('Active filters')"
    >
      <button
        v-for="chip in chips"
        :key="chip.index"
        class="sao-button"
        type="button"
        :aria-label="locale.gettext('Remove filter %1', chip.label)"
        :disabled="pending"
        @click="removeChip(chip.index)"
      >
        <span dir="auto">{{ chip.label }}</span>
        <span aria-hidden="true">×</span>
      </button>
    </div>
    <div
      v-if="errorText"
      class="feedback"
      data-tone="error"
    >
      <span role="alert">{{ errorText }}</span>
      <button
        class="sao-button"
        type="button"
        @click="revert"
      >
        {{ locale.gettext('Revert last valid filter') }}
      </button>
    </div>
    <div
      v-else-if="searched && !pending && !page.ids.length && text.trim() && page.text === text"
      class="feedback"
    >
      <span role="status">{{ locale.gettext('No records match the current filters.') }}</span>
      <button
        class="sao-button"
        type="button"
        @click="clear"
      >
        {{ locale.gettext('Clear filters') }}
      </button>
    </div>
    <p
      v-if="bookmarkError"
      class="feedback"
      data-tone="error"
      role="alert"
    >
      {{ bookmarkError }}
    </p>
    <slot :page="page" />
    <SearchFilters
      ref="filters"
      :parser="parser"
      :locale="locale"
      :locale-date-format="localeDateFormat"
      @submit="applyFilters"
    />
    <dialog
      v-if="bookmarks"
      ref="bookmark-dialog"
      class="sao-dialog"
      :aria-labelledby="bookmarkTitle"
    >
      <h2 :id="bookmarkTitle">
        {{ locale.gettext('Bookmark Name:') }}
      </h2>
      <form @submit.prevent="addBookmark">
        <input
          v-model="name"
          :aria-labelledby="bookmarkTitle"
          type="text"
          dir="auto"
          required
        >
        <button
          class="sao-button"
          type="button"
          @click="bookmarkDialog?.close()"
        >
          {{ locale.gettext('Cancel') }}
        </button>
        <button
          class="sao-button"
          type="submit"
        >
          {{ locale.gettext('OK') }}
        </button>
      </form>
    </dialog>
  </section>
</template>

<style scoped>
.search-panel,
.search-panel > div:first-child,
.search-panel [role='search'],
.search-panel > div:first-child > [role='group'] {
  display: flex;
  flex-wrap: wrap;
  gap: .5rem;
}

.search-panel {
  flex-direction: column;
  flex-wrap: nowrap;
  padding: 0.75rem;
  border: 1px solid var(--sao-border);
  border-radius: 0.9rem;
  background: color-mix(in srgb, var(--sao-menu-surface) 82%, transparent);
  box-shadow: 0 1px 2px rgb(24 28 55 / 3%);
}

.search-panel > div:first-child,
.search-panel [role='search'],
.search-panel > div:first-child > [role='group'] {
  align-items: center;
}

.search-panel > div:first-child {
  column-gap: 1rem;
}

.search-panel form[role='search'] {
  flex: 1 1 30rem;
  justify-content: flex-end;
  min-inline-size: 0;
}

.search-panel input[type='search'] {
  flex: 1 1 14rem;
  min-inline-size: 0;
}

.search-panel > div:first-child > [role='group'] + form input[type='search'] {
  flex-basis: 8rem;
  inline-size: 8rem;
  max-inline-size: 24rem;
}

.saved-views {
  position: relative;
}

.saved-views > div {
  background: var(--sao-surface);
  border: 1px solid var(--sao-border);
  border-radius: 0.5rem;
  box-shadow: 0 0.5rem 1.5rem rgb(24 28 55 / 14%);
  display: grid;
  gap: 0.2rem;
  inset-block-start: calc(100% + 0.25rem);
  inset-inline-end: 0;
  inline-size: max-content;
  max-inline-size: min(18rem, 85vw);
  padding: 0.35rem;
  position: absolute;
  z-index: 10;
}

.saved-views > div button {
  text-align: start;
  white-space: normal;
}

.saved-views [data-save-view] {
  margin-block-start: 0.15rem;
}

.saved-views > div > span,
.search-panel [role='status'] {
  color: var(--sao-muted);
  font-size: 0.75rem;
}

.saved-views > div > span {
  padding: 0.25rem 0.5rem;
}

.search-panel [role='status'] {
  font-variant-numeric: tabular-nums;
}

.search-panel form[role='search'] > span {
  display: flex;
  align-items: center;
  gap: .5rem;
  margin-inline-start: auto;
}

.chips,
.feedback {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.chips button {
  background: var(--sao-primary-soft);
  border-radius: 1rem;
  display: inline-flex;
  gap: 0.5rem;
  overflow-wrap: anywhere;
}

.feedback {
  background: var(--sao-surface-subtle);
  border: 1px solid var(--sao-border);
  border-radius: 0.5rem;
  justify-content: space-between;
  margin: 0;
  padding: 0.4rem 0.6rem;
}

.feedback[data-tone='error'] {
  background: color-mix(in srgb, var(--sao-danger) 8%, var(--sao-surface));
}

.search-panel form[role='search'] button[aria-label] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.25rem;
  line-height: 0;
}

.sao-button:disabled {
  cursor: default;
  opacity: .55;
}

.sao-button[aria-pressed='true'] {
  border-color: transparent;
  outline: none;
  background: var(--sao-primary-soft);
  color: var(--sao-primary-strong, var(--sao-primary));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--sao-primary) 28%, transparent);
}

@media (max-width: 767px) {
  .search-panel form[role='search'] {
    flex-basis: 100%;
  }

  .search-panel > div:first-child > [role='group'] + form input[type='search'] {
    max-inline-size: none;
  }

  .search-panel > div:first-child > [role='group'] {
    flex-basis: 100%;
    contain: inline-size;
    flex-shrink: 0;
    flex-wrap: nowrap;
    overflow-x: auto;
    padding: 0.25rem;
    white-space: nowrap;
  }

  .search-panel > div:first-child > [role='group'] > * {
    flex-shrink: 0;
  }
}
</style>
