<script setup lang="ts">
/* global DataTransferItem, DragEvent, Event, File, HTMLDetailsElement, HTMLElement, HTMLInputElement, getComputedStyle, navigator, window */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { AttachmentMenuEntry } from '../features/resources/attachments'
import type { ActionValue } from '../actions/action'
import type { ModelToolbars, ToolbarScreenLike } from '../actions/tab'
import { installSaoModelAccessProvider, saoPluginRegistry, subscribeSaoPluginRegistry } from '../extensions/compatibility'
import type { SaoCompatibilityWindow } from '../extensions/compatibility'
import { collectPluginEntries, pluginActionData } from '../extensions/plugins'
import type { SaoPluginKeyword, SaoPluginMenuEntry } from '../extensions/plugins'
import type { ModelAccessProvider } from '../services/metadata'
import SaoIcon from '../shell/SaoIcon.vue'
import type { IconName } from '../shell/assets'
import type { ViewType } from '../views/schema'
import { splitWorkspaceHash, workspaceHash } from './route'
import { workspaceShortcutDefinitions } from './shortcuts'
import { workspaceToolbarItems } from './tabs'
import type { WorkspaceCommandId, WorkspaceTab, WorkspaceToolbarItem } from './tabs'

const props = withDefaults(defineProps<{
  tab: WorkspaceTab
  locale?: Locale
  history?: boolean
  chat?: boolean
  rail?: HTMLElement | null
}>(), { locale: () => english, history: false, chat: true, rail: null })

const emit = defineEmits<{
  command: [id: WorkspaceCommandId, tab: WorkspaceTab]
  close: [tab: WorkspaceTab]
  error: [error: unknown]
}>()

function pluginScreen(): ToolbarScreenLike | null {
  const screen = (props.tab as WorkspaceTab & { screen?: ToolbarScreenLike }).screen
  return screen?.model?.name ? screen : null
}

function collectToolbarPluginEntries(): readonly SaoPluginMenuEntry[] {
  const screen = pluginScreen()
  if (!screen) return []
  const { modelAccess, group } = screen as ToolbarScreenLike & {
    modelAccess?: ModelAccessProvider
    group?: { modelAccess?: ModelAccessProvider }
  }
  installSaoModelAccessProvider(modelAccess ?? group?.modelAccess ?? { get: () => undefined })
  const target = typeof window === 'undefined' ? undefined : window as unknown as SaoCompatibilityWindow
  return collectPluginEntries(saoPluginRegistry(target), screen.model.name)
}

const pluginEntries = shallowRef(collectToolbarPluginEntries())
function refreshPluginEntries() {
  pluginEntries.value = collectToolbarPluginEntries()
}

const state = shallowRef(props.tab.state)
const nameLong = shallowRef(props.tab.nameLong)
const nameShort = shallowRef(props.tab.nameShort)
const modified = shallowRef(props.tab.modified)
const unsubscribe = props.tab.subscribe(() => {
  state.value = props.tab.state
  nameLong.value = props.tab.nameLong
  nameShort.value = props.tab.nameShort
  modified.value = props.tab.modified
  refreshPluginEntries()
})
onBeforeUnmount(unsubscribe)
onBeforeUnmount(subscribeSaoPluginRegistry(refreshPluginEntries))

const titleMenu = useTemplateRef<HTMLDetailsElement>('titleMenu')

function positionTitleMenu() {
  const details = titleMenu.value
  if (!details?.open) return
  const menu = details.querySelector('ul')
  if (!menu) return
  const bounds = details.getBoundingClientRect()
  const width = menu.offsetWidth
  const margin = 4
  const start = getComputedStyle(details).direction === 'rtl' ? bounds.right - width : bounds.left
  const left = Math.min(Math.max(margin, start), Math.max(margin, window.innerWidth - width - margin))
  details.style.setProperty('--title-menu-left', `${left}px`)
  details.style.setProperty('--title-menu-top', `${bounds.bottom}px`)
}

function scheduleTitleMenuPosition() {
  window.requestAnimationFrame(positionTitleMenu)
}

onMounted(() => {
  window.addEventListener('resize', scheduleTitleMenuPosition)
  window.addEventListener('scroll', scheduleTitleMenuPosition, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', scheduleTitleMenuPosition)
  window.removeEventListener('scroll', scheduleTitleMenuPosition, true)
})

const items = computed(() => {
  return workspaceToolbarItems(message => props.locale.gettext(message), {
    history: props.history || props.tab.historyEnabled,
    chat: props.chat && props.tab.chatEnabled,
  })
})

const attachmentEntries = computed(() => {
  void state.value
  return (props.tab as WorkspaceTab & { attachmentEntries?: readonly AttachmentMenuEntry[] }).attachmentEntries ?? []
})


type ToolbarMenuId = SaoPluginKeyword

interface ToolbarActionTab {
  toolbarActions?(): Promise<ModelToolbars>
  executeToolbarAction?(action: ActionValue): Promise<void>
  executeToolbarExport?(template: ActionValue): Promise<void>
}

const toolbarMenus = shallowRef<Partial<Record<ToolbarMenuId, ModelToolbars>>>({})
const toolbarMenusLoading = shallowRef<Partial<Record<ToolbarMenuId, boolean>>>({})
let toolbarActionsRequest: Promise<ModelToolbars> | null = null

function isToolbarMenuId(id: WorkspaceCommandId | null): id is ToolbarMenuId {
  return id === 'action' || id === 'relate' || id === 'print'
}

function toolbarTab(): WorkspaceTab & ToolbarActionTab {
  return props.tab as WorkspaceTab & ToolbarActionTab
}

async function prepareToolbarMenu(item: WorkspaceToolbarItem, event: Event) {
  const details = event.target as HTMLDetailsElement
  details.closest('.sao-record-toolbar__buttons')?.classList.toggle(
    'sao-record-toolbar__buttons--open-dropdown', details.open)
  refreshPluginEntries()
  if (!details.open || !isToolbarMenuId(item.id) || !enabled(item.id)) return
  const id = item.id
  const tab = toolbarTab()
  if (!tab.toolbarActions) return
  toolbarMenusLoading.value = { ...toolbarMenusLoading.value, [id]: true }
  const request = toolbarActionsRequest ?? tab.toolbarActions()
  toolbarActionsRequest = request
  try {
    const toolbars = await request
    toolbarMenus.value = { ...toolbarMenus.value, [id]: toolbars }
  } catch {
    if (toolbarActionsRequest === request) toolbarActionsRequest = null
  } finally {
    toolbarMenusLoading.value = { ...toolbarMenusLoading.value, [id]: false }
  }
}

function toolbarMenuEntries(id: ToolbarMenuId): readonly ActionValue[] {
  return enabled(id) ? toolbarMenus.value[id]?.[id] ?? [] : []
}

function toolbarExportEntries(id: ToolbarMenuId): readonly ActionValue[] {
  return id === 'print' && enabled(id) ? toolbarMenus.value.print?.exports ?? [] : []
}

function toolbarPluginEntries(id: ToolbarMenuId): readonly SaoPluginMenuEntry[] {
  return pluginEntries.value.filter(entry => entry.keyword === id)
}

function preventDisabled(item: WorkspaceToolbarItem, event: Event) {
  if (!item.id || menuEnabled(item.id)) return
  event.preventDefault()
  event.stopPropagation()
}

function closeDropdown(event: Event) {
  const details = (event.target as HTMLElement).closest('details')
  details?.removeAttribute('open')
  details?.closest('.sao-record-toolbar__buttons')?.classList.remove('sao-record-toolbar__buttons--open-dropdown')
}

async function activateToolbarAction(action: ActionValue, event: Event) {
  closeDropdown(event)
  await toolbarTab().executeToolbarAction?.(action)
}

async function activateToolbarExport(template: ActionValue, event: Event) {
  closeDropdown(event)
  await toolbarTab().executeToolbarExport?.(template)
}

async function activatePluginEntry(entry: SaoPluginMenuEntry, event: Event) {
  const screen = pluginScreen()
  if (!screen) return
  closeDropdown(event)
  try {
    await entry.handler(pluginActionData(screen))
  } catch (error) {
    emit('error', error)
  }
}

const shortcuts = new Map(workspaceShortcutDefinitions().flatMap(definition =>
  definition.id ? [[definition.id, definition.shortcut] as const] : []))

function enabled(id: WorkspaceCommandId): boolean {
  return state.value.commands?.[id] ?? true
}

function menuEnabled(id: WorkspaceCommandId): boolean {
  return enabled(id) || (isToolbarMenuId(id) && toolbarPluginEntries(id).length > 0)
}

function activate(item: WorkspaceToolbarItem, event?: Event) {
  if (!item.id || !menuEnabled(item.id)) return
  if (isToolbarMenuId(item.id)) {
    const toolbar = event?.target instanceof HTMLElement
      ? event.target.closest('.sao-record-toolbar')
      : null
    toolbar?.querySelector<HTMLElement>(`summary#${item.id}`)?.click()
    return
  }
  if (item.id === 'close') emit('close', props.tab)
  else emit('command', item.id, props.tab)
}

function activateMenuItem(item: WorkspaceToolbarItem, event: Event) {
  ;(event.target as HTMLElement).closest('details')?.removeAttribute('open')
  activate(item, event)
}

function tooltip(item: WorkspaceToolbarItem): string | undefined {
  return (item.id && state.value.badges?.[item.id]?.title) || item.tooltip || item.label
}

function prepareAttachments(event: Event) {
  const details = event.target as HTMLDetailsElement
  if (!details.open) return
  const tab = props.tab as WorkspaceTab & { prepareAttachments?(): Promise<unknown> }
  void tab.prepareAttachments?.()
}

async function openAttachmentEntry(entry: AttachmentMenuEntry, event: Event) {
  const tab = props.tab as WorkspaceTab & { openAttachmentEntry?(entry: AttachmentMenuEntry): Promise<boolean> }
  await tab.openAttachmentEntry?.(entry)
  ;(event.target as HTMLElement).closest('details')?.removeAttribute('open')
}

function closeAttachmentMenu(event: Event) {
  ;(event.target as HTMLElement).closest('details')?.removeAttribute('open')
}

async function uploadAttachments(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  if (!files.length) return
  const tab = props.tab as WorkspaceTab & { uploadAttachments?(files: readonly File[]): Promise<unknown> }
  await tab.uploadAttachments?.(files)
  input.value = ''
  input.closest('details')?.removeAttribute('open')
}

function itemStrings(items: readonly DataTransferItem[], type: string): Promise<string[]> {
  const reads = items.flatMap(item => item.kind === 'string' && item.type === type
    ? [new Promise<string>(resolve => item.getAsString(resolve))]
    : [])
  return Promise.all(reads)
}

async function dropAttachments(event: DragEvent) {
  event.preventDefault()
  event.stopPropagation()
  const transfer = event.dataTransfer
  if (!transfer) return
  const items = Array.from(transfer.items ?? [])
  const files = items.length
    ? items.flatMap(item => item.kind === 'file' ? [item.getAsFile()].filter((file): file is File => file !== null) : [])
    : Array.from(transfer.files ?? [])
  const [uris, texts] = items.length
    ? await Promise.all([itemStrings(items, 'text/uri-list'), itemStrings(items, 'text/plain')])
    : [[], []] as [string[], string[]]
  if (!files.length && !uris.length && !texts.length) return
  const tab = props.tab as WorkspaceTab & {
    dropAttachments?(files: readonly File[], uris: readonly string[], texts: readonly string[]): Promise<unknown>
  }
  await tab.dropAttachments?.(files, uris, texts)
  try {
    if ('clear' in items && typeof items.clear === 'function') items.clear()
    else transfer.clearData()
  } catch {
    // Some browsers expose read-only transfer contents.
  }
  ;(event.target as HTMLElement).closest('details')?.removeAttribute('open')
}

function toolbarItem(id: WorkspaceCommandId, label: string, icon: string, dropdown = false): WorkspaceToolbarItem {
  return { id, label, icon, dropdown, tooltip: label }
}

const viewModes = computed(() => state.value.views ?? [])

const listReturn = computed(() => viewModes.value.some(mode => mode.type === 'form' && mode.active)
  ? viewModes.value.find(mode => mode.type === 'tree' && !mode.disabled)
  : undefined)

const quickGroups = computed(() => {
  const gettext = (message: string) => props.locale.gettext(message)
  const available = [
    ...items.value,
    toolbarItem('action', gettext('Launch action'), 'tryton-launch', true),
    toolbarItem('relate', gettext('Open related records'), 'tryton-link', true),
    toolbarItem('print', gettext('Print report'), 'tryton-print', true),
  ]
  const pick = (name: string, ids: readonly WorkspaceCommandId[]) => ({
    name,
    items: ids.flatMap(id => {
      const item = available.find(entry => entry?.id === id && entry.tooltip)
      return item ? [item] : []
    }),
  })
  return [
    pick('primary', ['save', 'new_', 'reload']),
    pick('resources', ['attach', 'note', 'chat']),
    pick('actions', ['action', 'relate', 'print', 'email']),
    pick('navigation', ['previous', 'next']),
    pick('view', viewModes.value.length ? [] : ['switch_']),
  ].filter(group => group.items.length || (group.name === 'view' && viewModes.value.length))
})

function visibleLabel(id: WorkspaceCommandId | null): string | undefined {
  switch (id) {
    case 'save': return props.locale.gettext('Save')
    case 'new_': return props.locale.gettext('New')
    case 'reload': return props.locale.gettext('Reload')
    default: return undefined
  }
}

function viewLabel(type: ViewType): string {
  switch (type) {
    case 'tree': return props.locale.gettext('List')
    case 'form': return props.locale.gettext('Form')
    case 'graph': return props.locale.gettext('Graph')
    case 'calendar': return props.locale.gettext('Calendar')
    case 'list-form': return props.locale.gettext('List form')
  }
}

async function showView(type: ViewType) {
  const tab = props.tab as WorkspaceTab & { showView?(type: ViewType): Promise<void> }
  try {
    await tab.showView?.(type)
  } catch (error) {
    emit('error', error)
  }
}

const tabUrl = computed(() => {
  void state.value
  return props.tab.url
})
const linkCopied = shallowRef(false)
let linkCopiedTimer: number | undefined
onBeforeUnmount(() => window.clearTimeout(linkCopiedTimer))

function activateCopyLink(event: Event) {
  ;(event.target as HTMLElement).closest('details')?.removeAttribute('open')
  void copyLink()
}

async function copyLink() {
  const { href, hash } = window.location
  const database = splitWorkspaceHash(hash)?.database
  const link = `${href.split('#')[0]}${database ? workspaceHash(database, props.tab.url) : `#${props.tab.url}`}`
  try {
    await navigator.clipboard.writeText(link)
  } catch {
    window.prompt(props.locale.gettext('Copy link'), link)
    return
  }
  linkCopied.value = true
  window.clearTimeout(linkCopiedTimer)
  linkCopiedTimer = window.setTimeout(() => { linkCopied.value = false }, 2000)
}
</script>

<template>
  <nav
    class="sao-record-toolbar"
    role="toolbar"
    :aria-label="nameShort"
  >
    <button
      v-if="listReturn"
      class="sao-record-toolbar__button sao-record-toolbar__mobile-back"
      type="button"
      :title="viewLabel(listReturn.type)"
      :aria-label="viewLabel(listReturn.type)"
      @click="void showView(listReturn.type)"
    >
      <SaoIcon name="tryton-back" />
    </button>
    <span
      class="sao-record-toolbar__mobile-title"
      aria-hidden="true"
    >
      <span class="sao-record-toolbar__title">{{ nameShort }}</span>
      <span
        v-if="modified"
        class="sao-workspace-tabs__modified"
        :title="locale.gettext('Unsaved changes')"
      >*</span>
    </span>
    <button
      v-if="modified && enabled('save')"
      class="sao-record-toolbar__button sao-record-toolbar__button--primary sao-record-toolbar__mobile-save"
      type="button"
      @click="emit('command', 'save', tab)"
    >
      {{ locale.gettext('Save') }}
    </button>
    <details
      ref="titleMenu"
      class="sao-record-toolbar__title-menu"
      data-sao-dropdown="true"
      @toggle="positionTitleMenu"
    >
      <summary>
        <span class="sao-record-toolbar__title sao-record-toolbar__title--long">{{ nameLong }}</span>
        <span class="sao-record-toolbar__title sao-record-toolbar__title--short">{{ nameShort }}</span>
        <span
          class="sao-chevron-down"
          aria-hidden="true"
        />
        <span
          class="sao-record-toolbar__more"
          aria-hidden="true"
        >⋯</span>
      </summary>
      <ul role="menu">
        <template
          v-for="(item, index) in items"
          :key="index"
        >
          <li
            v-if="!item"
            class="sao-record-toolbar__separator"
            role="separator"
          />
          <li v-else-if="item.id">
            <button
              type="button"
              role="menuitem"
              :disabled="!menuEnabled(item.id)"
              @click="activateMenuItem(item, $event)"
            >
              <SaoIcon
                v-if="item.icon"
                :name="item.icon as IconName"
              />
              {{ item.label }}
            </button>
          </li>
        </template>
        <li v-if="tabUrl">
          <button
            type="button"
            role="menuitem"
            @click="activateCopyLink"
          >
            <SaoIcon name="tryton-copy" />
            {{ locale.gettext('Copy link') }}
          </button>
        </li>
      </ul>
    </details>
    <button
      class="sao-record-toolbar__mobile-close"
      type="button"
      :aria-label="locale.gettext('Close')"
      @click="emit('close', tab)"
    >
      ×
    </button>
    <div class="sao-record-toolbar__buttons">
      <template
        v-for="group in quickGroups"
        :key="group.name"
      >
        <Teleport
          :to="rail"
          :disabled="!rail || group.name !== 'resources'"
        >
          <div
            class="sao-record-toolbar__group"
            :class="`sao-record-toolbar__group--${group.name}`"
            role="group"
          >
            <span
              v-if="group.name === 'navigation' && state.status"
              class="sao-record-toolbar__status"
              :title="state.status"
            >{{ state.status }}</span>
            <template
              v-for="item in group.items"
              :key="String(item.id)"
            >
              <details
                v-if="item.id === 'attach'"
                class="sao-record-toolbar__attachments"
                data-sao-dropdown="true"
                @toggle="prepareAttachments"
                @dragover.prevent
                @drop="void dropAttachments($event)"
              >
                <summary
                  class="sao-record-toolbar__button sao-record-toolbar__button--dropdown"
                  :title="tooltip(item)"
                  :aria-label="tooltip(item)"
                  :aria-keyshortcuts="shortcuts.get(item.id)"
                  :aria-disabled="!enabled(item.id)"
                >
                  <SaoIcon
                    v-if="item.icon"
                    :name="item.icon as IconName"
                  />
                  <span
                    v-if="state.badges?.attach?.text"
                    class="sao-record-toolbar__badge"
                  >{{ state.badges.attach.text }}</span>
                  <span
                    class="sao-chevron-down"
                    aria-hidden="true"
                  />
                </summary>
                <ul
                  class="sao-record-toolbar__dropdown-menu sao-record-toolbar__attachment-menu"
                  role="menu"
                >
                  <li
                    v-for="entry in attachmentEntries"
                    :key="entry.id"
                    role="presentation"
                  >
                    <a
                      v-if="entry.link"
                      role="menuitem"
                      :href="entry.link"
                      target="_blank"
                      rel="noreferrer noopener"
                      @click="closeAttachmentMenu"
                    >{{ entry.name }}</a>
                    <button
                      v-else
                      type="button"
                      role="menuitem"
                      @click="void openAttachmentEntry(entry, $event)"
                    >
                      {{ entry.name }}
                    </button>
                  </li>
                  <li
                    v-if="!attachmentEntries.length"
                    class="sao-record-toolbar__attachment-empty"
                  >
                    {{ locale.gettext('No attachments') }}
                  </li>
                  <li
                    class="sao-record-toolbar__separator"
                    role="separator"
                  />
                  <li role="presentation">
                    <label class="sao-record-toolbar__attachment-add">
                      {{ locale.gettext('Add...') }}
                      <input
                        type="file"
                        multiple
                        :disabled="!enabled(item.id)"
                        @change="void uploadAttachments($event)"
                      >
                    </label>
                  </li>
                  <li role="presentation">
                    <button
                      type="button"
                      role="menuitem"
                      :disabled="!enabled(item.id)"
                      @click="closeAttachmentMenu($event); activate(item)"
                    >
                      {{ locale.gettext('Manage...') }}
                    </button>
                  </li>
                </ul>
              </details>
              <details
                v-else-if="item.id && item.dropdown && isToolbarMenuId(item.id)"
                class="sao-record-toolbar__action-menu"
                data-sao-dropdown="true"
                @toggle="void prepareToolbarMenu(item, $event)"
              >
                <summary
                  :id="item.id"
                  class="sao-record-toolbar__button sao-record-toolbar__button--dropdown"
                  :title="tooltip(item)"
                  :aria-label="tooltip(item)"
                  :aria-keyshortcuts="shortcuts.get(item.id)"
                  aria-haspopup="menu"
                  :aria-disabled="!menuEnabled(item.id)"
                  @click="preventDisabled(item, $event)"
                >
                  <SaoIcon
                    v-if="item.icon"
                    :name="item.icon as IconName"
                  />
                  <span
                    v-if="state.badges?.[item.id]?.text"
                    class="sao-record-toolbar__badge"
                    :class="{ 'sao-record-toolbar__badge--attention': state.badges[item.id]?.attention }"
                  >{{ state.badges[item.id]?.text }}</span>
                  <span
                    class="sao-chevron-down"
                    aria-hidden="true"
                  />
                </summary>
                <ul
                  class="sao-record-toolbar__dropdown-menu"
                  role="menu"
                  :aria-labelledby="item.id"
                >
                  <li
                    v-if="enabled(item.id) && toolbarMenusLoading[item.id]"
                    class="sao-record-toolbar__dropdown-empty"
                  >
                    {{ locale.gettext('Loading...') }}
                  </li>
                  <template v-else>
                    <li
                      v-for="(action, actionIndex) in toolbarMenuEntries(item.id)"
                      :key="`${action.type}:${action.id}:${actionIndex}`"
                      role="presentation"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        @click="void activateToolbarAction(action, $event)"
                      >
                        {{ action.name }}
                      </button>
                    </li>
                    <li
                      v-if="toolbarMenuEntries(item.id).length && toolbarExportEntries(item.id).length"
                      class="sao-record-toolbar__separator"
                      role="separator"
                    />
                    <li
                      v-for="(template, exportIndex) in toolbarExportEntries(item.id)"
                      :key="`export:${template.id}:${exportIndex}`"
                      role="presentation"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        @click="void activateToolbarExport(template, $event)"
                      >
                        {{ template.name }}
                      </button>
                    </li>
                    <li
                      v-if="!toolbarMenuEntries(item.id).length && !toolbarExportEntries(item.id).length && !toolbarPluginEntries(item.id).length"
                      class="sao-record-toolbar__dropdown-empty"
                    >
                      {{ locale.gettext('No actions') }}
                    </li>
                    <li
                      v-if="toolbarPluginEntries(item.id).length && (toolbarMenuEntries(item.id).length || toolbarExportEntries(item.id).length)"
                      class="sao-record-toolbar__separator"
                      role="separator"
                    />
                  </template>
                  <li
                    v-for="(entry, index) in toolbarPluginEntries(item.id)"
                    :key="`plugin:${entry.name}:${index}`"
                    role="presentation"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      :data-plugin-keyword="entry.keyword"
                      @click="void activatePluginEntry(entry, $event)"
                    >
                      {{ entry.name }}
                    </button>
                  </li>
                </ul>
              </details>
              <button
                v-else-if="item.id"
                :id="item.id"
                class="sao-record-toolbar__button"
                :class="{
                  'sao-record-toolbar__button--dropdown': item.dropdown,
                  'sao-record-toolbar__button--primary': item.id === 'save',
                }"
                type="button"
                :title="tooltip(item)"
                :aria-label="tooltip(item)"
                :aria-keyshortcuts="shortcuts.get(item.id)"
                :aria-haspopup="item.dropdown ? 'menu' : undefined"
                :disabled="!enabled(item.id)"
                @click="activate(item, $event)"
              >
                <SaoIcon
                  v-if="item.icon"
                  :name="item.icon as IconName"
                />
                <span
                  v-if="visibleLabel(item.id)"
                  class="sao-record-toolbar__label"
                >{{ visibleLabel(item.id) }}</span>
                <span
                  v-if="item.id && state.badges?.[item.id]?.text"
                  class="sao-record-toolbar__badge"
                  :class="{ 'sao-record-toolbar__badge--attention': state.badges[item.id]?.attention }"
                >{{ state.badges[item.id]?.text }}</span>
                <span
                  v-if="item.dropdown"
                  class="sao-chevron-down"
                  aria-hidden="true"
                />
              </button>
            </template>
            <template v-if="group.name === 'view'">
              <button
                v-for="mode in viewModes"
                :key="mode.type"
                type="button"
                class="sao-record-toolbar__view"
                :data-view-type="mode.type"
                :title="`${locale.gettext('Switch view')}: ${viewLabel(mode.type)}`"
                :aria-pressed="mode.active"
                :aria-keyshortcuts="shortcuts.get('switch_')"
                :disabled="mode.disabled"
                @click="void showView(mode.type)"
              >
                {{ viewLabel(mode.type) }}
              </button>
            </template>
          </div>
        </Teleport>
      </template>
      <span
        class="sao-record-toolbar__announcement"
        role="status"
      >{{ linkCopied ? locale.gettext('Link copied') : '' }}</span>
    </div>
  </nav>
</template>
