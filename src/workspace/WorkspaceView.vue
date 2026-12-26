<script setup lang="ts">
/* global Event, HTMLDetailsElement, HTMLElement, KeyboardEvent, MouseEvent, Node, ResizeObserver, document, window */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { installSaoCompatibility, registerSaoTabOpener } from '../extensions/compatibility'
import type { SaoCompatibilityWindow } from '../extensions/compatibility'
import RecordChatPanel from '../features/chat/ChatPanel.vue'
import type { RecordChatController } from '../features/chat/controller'
import WorkspaceToolbar from './WorkspaceToolbar.vue'
import type { Workspace, WorkspaceCommandId, WorkspaceTab } from './tabs'
import './workspace.css'

const props = withDefaults(defineProps<{
  workspace: Workspace
  locale?: Locale
  history?: boolean
  chat?: boolean
  confirm?: (message: string) => boolean | Promise<boolean>
  localeDateFormat?: string
}>(), { locale: () => english, history: false, chat: true, confirm: undefined, localeDateFormat: undefined })

const emit = defineEmits<{
  select: [tab: WorkspaceTab | null]
  close: [tab: WorkspaceTab]
  command: [id: WorkspaceCommandId, tab: WorkspaceTab]
}>()

const tabs = shallowRef([...props.workspace.tabs])
const current = shallowRef(props.workspace.current)
const dragged = shallowRef<string>()
const modified = shallowRef<ReadonlySet<string>>(new Set())
const formViews = shallowRef<ReadonlySet<string>>(new Set())
const rails = shallowRef<ReadonlyMap<string, HTMLElement>>(new Map())
const tabSubscriptions = new Map<WorkspaceTab, () => void>()

function updateIds(target: typeof modified, matches: (tab: WorkspaceTab) => boolean) {
  const next = tabs.value.filter(matches).map(tab => tab.id)
  if (next.length !== target.value.size || next.some(id => !target.value.has(id))) {
    target.value = new Set(next)
  }
}

function showsForm(tab: WorkspaceTab): boolean {
  return (tab as { screen?: { currentView?: { type?: string } } }).screen?.currentView?.type === 'form'
}

function refreshTabs() {
  updateIds(modified, tab => tab.modified)
  updateIds(formViews, showsForm)
}

function setRail(tab: WorkspaceTab, element: unknown) {
  if (!element) {
    if (!rails.value.has(tab.id)) return
    const next = new Map(rails.value)
    next.delete(tab.id)
    rails.value = next
    return
  }
  if (rails.value.get(tab.id) === element) return
  rails.value = new Map(rails.value).set(tab.id, element as HTMLElement)
}

function trackTabs() {
  for (const [tab, stop] of tabSubscriptions) {
    if (tabs.value.includes(tab)) continue
    stop()
    tabSubscriptions.delete(tab)
  }
  for (const tab of tabs.value) {
    if (!tabSubscriptions.has(tab)) tabSubscriptions.set(tab, tab.subscribe(refreshTabs))
  }
  refreshTabs()
}
trackTabs()

const unsubscribe = props.workspace.subscribe(() => {
  tabs.value = [...props.workspace.tabs]
  current.value = props.workspace.current
  trackTabs()
  if (menu.value && !tabs.value.includes(menu.value.tab)) closeMenu()
})

const menu = shallowRef<{ tab: WorkspaceTab; x: number; y: number }>()
const menuElement = useTemplateRef<HTMLElement>('menuElement')
const picker = useTemplateRef<HTMLDetailsElement>('picker')
const root = useTemplateRef<HTMLElement>('root')

const menuEntries = computed(() => {
  const target = menu.value?.tab
  if (!target) return []
  const after = tabs.value.slice(tabs.value.indexOf(target) + 1)
  const others = tabs.value.filter(tab => tab !== target)
  return [
    { id: 'close', label: props.locale.gettext('Close'), targets: [target] },
    { id: 'close-others', label: props.locale.gettext('Close others'), targets: others },
    {
      id: 'close-right',
      label: props.locale.direction === 'rtl'
        ? props.locale.gettext('Close to the left')
        : props.locale.gettext('Close to the right'),
      targets: after,
    },
    { id: 'close-all', label: props.locale.gettext('Close all'), targets: tabs.value },
  ]
})

function focusTab(tab: WorkspaceTab | null) {
  if (tab) document.getElementById(`${tab.id}-tab`)?.focus()
}

function menuItems(): HTMLElement[] {
  return [...menuElement.value?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []]
}

async function openMenu(tab: WorkspaceTab, x: number, y: number) {
  menu.value = { tab, x, y }
  await nextTick()
  const element = menuElement.value
  if (!element) return
  const margin = 4
  element.style.left = `${Math.max(margin, Math.min(x, window.innerWidth - element.offsetWidth - margin))}px`
  element.style.top = `${Math.max(margin, Math.min(y, window.innerHeight - element.offsetHeight - margin))}px`
  menuItems()[0]?.focus()
}

function closeMenu() {
  menu.value = undefined
}

function contextMenu(tab: WorkspaceTab, event: MouseEvent) {
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const fromKeyboard = !event.clientX && !event.clientY
  void openMenu(tab, fromKeyboard ? bounds.left : event.clientX, fromKeyboard ? bounds.bottom : event.clientY)
}

function keydownMenu(event: KeyboardEvent) {
  const entries = menuItems()
  const index = entries.indexOf(document.activeElement as HTMLElement)
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault()
    const target = menu.value?.tab ?? null
    closeMenu()
    focusTab(target)
    return
  }
  const next = event.key === 'ArrowDown' ? index + 1
    : event.key === 'ArrowUp' ? index - 1
      : event.key === 'Home' ? 0
        : event.key === 'End' ? entries.length - 1
          : undefined
  if (next === undefined) return
  event.preventDefault()
  entries[(next + entries.length) % entries.length]?.focus()
}

async function closeTabs(targets: readonly WorkspaceTab[], anchor: WorkspaceTab) {
  closeMenu()
  const previous = props.workspace.current
  for (const tab of [...targets]) {
    if (!props.workspace.tabs.includes(tab)) continue
    if (!await props.workspace.close(tab)) return
    emit('close', tab)
  }
  const next = [previous, anchor].find(tab => tab && props.workspace.tabs.includes(tab))
  if (next) activate(next)
  await nextTick()
  focusTab(props.workspace.current)
}

async function pick(tab: WorkspaceTab) {
  picker.value?.removeAttribute('open')
  activate(tab)
  await nextTick()
  focusTab(tab)
  document.getElementById(`${tab.id}-tab`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

function positionPicker() {
  const details = picker.value
  if (!details?.open) return
  const list = details.querySelector('ul')
  const summary = details.querySelector('summary')
  if (!list || !summary) return
  const bounds = summary.getBoundingClientRect()
  const margin = 4
  const start = props.locale.direction === 'rtl' ? bounds.left : bounds.right - list.offsetWidth
  list.style.left = `${Math.max(margin, Math.min(start, window.innerWidth - list.offsetWidth - margin))}px`
  list.style.top = `${bounds.bottom + margin}px`
  list.style.maxHeight = `${window.innerHeight - bounds.bottom - 2 * margin}px`
}

function keydownPicker(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !picker.value?.open) return
  event.preventDefault()
  picker.value.removeAttribute('open')
  picker.value.querySelector('summary')?.focus()
}

function dismiss(event: Event) {
  const target = event.target as Node
  if (menu.value && !menuElement.value?.contains(target)) closeMenu()
  if (picker.value && !picker.value.contains(target)) picker.value.removeAttribute('open')
}

function dismissAll(event?: Event) {
  const target = event?.target
  if (target && target !== window && (menuElement.value?.contains(target as Node) || picker.value?.contains(target as Node))) return
  closeMenu()
  picker.value?.removeAttribute('open')
}
let unregisterTabOpener: (() => void) | undefined
onMounted(() => {
  installSaoCompatibility(window as unknown as SaoCompatibilityWindow, props.locale)
  unregisterTabOpener = registerSaoTabOpener(attributes => props.workspace.create(attributes))
  document.addEventListener('pointerdown', dismiss, true)
  window.addEventListener('resize', dismissAll)
  window.addEventListener('blur', dismissAll)
  window.addEventListener('scroll', dismissAll, true)
})
onBeforeUnmount(() => {
  unsubscribe()
  unregisterTabOpener?.()
  for (const stop of tabSubscriptions.values()) stop()
  document.removeEventListener('pointerdown', dismiss, true)
  window.removeEventListener('resize', dismissAll)
  window.removeEventListener('blur', dismissAll)
  window.removeEventListener('scroll', dismissAll, true)
})

function select(tab: WorkspaceTab) {
  props.workspace.select(tab)
  emit('select', tab)
}

function activate(tab: WorkspaceTab) {
  if (props.workspace.current !== tab) select(tab)
}

function close(tab: WorkspaceTab) {
  void props.workspace.close(tab).then(closed => {
    if (closed) emit('close', tab)
  })
}

function chatController(tab: WorkspaceTab): RecordChatController | null {
  return (tab as { chat?: RecordChatController | null }).chat ?? null
}

function command(id: WorkspaceCommandId, tab: WorkspaceTab) {
  emit('command', id, tab)
  void tab.runCommand(id)
}

function tabClick(tab: WorkspaceTab, event: MouseEvent) {
  if (event.button === 1) {
    event.preventDefault()
    close(tab)
  } else if (event.button === 0) {
    select(tab)
  }
}

function moveDragged(targetId: string) {
  const source = dragged.value
  if (!source || source === targetId) return
  const ids = tabs.value.map(tab => tab.id)
  const from = ids.indexOf(source)
  const to = ids.indexOf(targetId)
  if (from < 0 || to < 0) return
  ids.splice(to, 0, ...ids.splice(from, 1))
  props.workspace.reorder(ids)
  dragged.value = undefined
}

function keydownTab(event: KeyboardEvent, index: number) {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault()
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const tab = tabs.value[index]
    if (tab) void openMenu(tab, bounds.left, bounds.bottom)
    return
  }
  const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!offset) return
  event.preventDefault()
  const next = tabs.value[(index + offset + tabs.value.length) % tabs.value.length]
  if (!next) return
  select(next)
  void nextTick(() => document.getElementById(`${next.id}-tab`)?.focus())
}

watch([current, root], ([tab, workspace], _, onCleanup) => {
  if (!workspace) return
  const element = tab && document.getElementById(`${tab.id}-panel`)
  const row = element?.querySelector('.sao-workspace-tabs__command-row')
  if (!element || !row) return
  element.scrollTop = tab.scrollTop
  const measure = () => {
    element.style.setProperty('--sao-workspace-command-row-size', `${row.getBoundingClientRect().height}px`)
    element.style.setProperty('--sao-workspace-panel-size', `${element.clientHeight}px`)
  }
  measure()
  if (typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(measure)
  observer.observe(row, { box: 'border-box' })
  observer.observe(element)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
</script>

<template>
  <div
    ref="root"
    class="sao-workspace-tabs"
    :lang="locale.language"
    :dir="locale.direction"
  >
    <div
      class="sao-workspace-tabs__bar"
      :class="{ 'sao-workspace-tabs__bar--single': tabs.length < 2 }"
    >
      <ul
        class="sao-workspace-tabs__list"
        role="tablist"
        :aria-label="locale.gettext('Workspace tabs')"
      >
        <li
          v-for="(tab, index) in tabs"
          :key="tab.id"
          class="sao-workspace-tabs__item"
          :class="{ 'sao-workspace-tabs__item--active': tab === current }"
          draggable="true"
          @dragstart="dragged = tab.id"
          @contextmenu.prevent="contextMenu(tab, $event)"
          @dragover.prevent
          @drop.prevent="moveDragged(tab.id)"
        >
          <button
            :id="`${tab.id}-tab`"
            class="sao-workspace-tabs__tab"
            type="button"
            role="tab"
            :aria-selected="tab === current"
            :aria-controls="`${tab.id}-panel`"
            :tabindex="tab === current ? 0 : -1"
            :title="tab.nameLong"
            @mousedown="tabClick(tab, $event)"
            @click="activate(tab)"
            @keydown="keydownTab($event, index)"
          >
            <span class="sao-workspace-tabs__name">{{ tab.nameShort.trim() }}</span>
            <span
              v-if="modified.has(tab.id)"
              class="sao-workspace-tabs__modified"
              :title="locale.gettext('Unsaved changes')"
            >
              <span aria-hidden="true">*</span>
              <span class="sao-workspace-tabs__hidden-text">({{ locale.gettext('Unsaved changes') }})</span>
            </span>
          </button>
          <button
            class="sao-workspace-tabs__close"
            type="button"
            :aria-label="locale.gettext('Close')"
            :title="locale.gettext('Close')"
            @click="close(tab)"
          >
            ×
          </button>
        </li>
      </ul>
      <details
        v-if="tabs.length"
        ref="picker"
        class="sao-workspace-tabs__picker"
        @toggle="positionPicker"
        @keydown="keydownPicker"
      >
        <summary :data-count="tabs.length">
          <span class="sao-workspace-tabs__picker-label">{{ locale.gettext('All tabs (%1)', tabs.length) }}</span>
          <span
            class="sao-chevron-down"
            aria-hidden="true"
          />
        </summary>
        <ul :aria-label="locale.gettext('All tabs')">
          <li
            v-for="tab in tabs"
            :key="tab.id"
          >
            <button
              type="button"
              :aria-current="tab === current ? 'true' : undefined"
              @click="void pick(tab)"
            >
              <span>{{ tab.nameLong }}</span>
              <span
                v-if="modified.has(tab.id)"
                class="sao-workspace-tabs__modified"
                :title="locale.gettext('Unsaved changes')"
              >
                <span aria-hidden="true">*</span>
                <span class="sao-workspace-tabs__hidden-text">({{ locale.gettext('Unsaved changes') }})</span>
              </span>
            </button>
          </li>
        </ul>
      </details>
    </div>
    <ul
      v-if="menu"
      ref="menuElement"
      class="sao-workspace-tabs__menu"
      role="menu"
      :aria-label="menu.tab.nameShort"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @keydown="keydownMenu"
      @contextmenu.prevent
    >
      <li
        v-for="entry in menuEntries"
        :key="entry.id"
        role="none"
      >
        <button
          type="button"
          role="menuitem"
          tabindex="-1"
          :data-action="entry.id"
          :disabled="!entry.targets.length"
          @click="void closeTabs(entry.targets, menu.tab)"
        >
          {{ entry.label }}
        </button>
      </li>
    </ul>
    <div class="sao-workspace-tabs__content">
      <section
        v-for="tab in tabs"
        v-show="tab === current"
        :id="`${tab.id}-panel`"
        :key="tab.id"
        class="sao-workspace-tabs__panel"
        role="tabpanel"
        :aria-labelledby="`${tab.id}-tab`"
        @scroll="tab.scrollTop = ($event.target as HTMLElement).scrollTop"
      >
        <div class="sao-workspace-tabs__command-row">
          <WorkspaceToolbar
            :tab="tab"
            :locale="locale"
            :history="history"
            :chat="chat"
            :rail="formViews.has(tab.id) ? rails.get(tab.id) : null"
            @close="close"
            @command="command"
          />
        </div>
        <div class="sao-workspace-tabs__body">
          <div class="sao-workspace-tabs__view">
            <slot
              name="panel"
              :tab="tab"
              :active="tab === current"
            />
          </div>
          <aside
            v-if="chatController(tab)"
            class="sao-workspace-tabs__sidebar"
          >
            <RecordChatPanel
              :key="chatController(tab)!.resource"
              :controller="chatController(tab)!"
              :locale="locale"
              :confirm="confirm"
              :locale-date-format="localeDateFormat"
            />
          </aside>
          <div
            v-show="formViews.has(tab.id)"
            :ref="element => setRail(tab, element)"
            class="sao-workspace-tabs__rail"
            role="toolbar"
            aria-orientation="vertical"
            :aria-label="tab.nameShort"
          />
        </div>
      </section>
      <div
        v-if="!tabs.length"
        class="sao-workspace-tabs__empty"
      >
        <slot name="empty" />
      </div>
    </div>
  </div>
</template>
