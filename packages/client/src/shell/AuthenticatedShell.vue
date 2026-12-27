<script setup lang="ts">
/* global window, setTimeout, clearTimeout */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { ActionDispatcher } from '../actions/action'
import type { ActionValue } from '../actions/action'
import { formActionPorts, screenActionPorts } from '../actions/ports'
import { executeToolbarAction as dispatchToolbarAction } from '../actions/tab'
import type { ToolbarScreenLike } from '../actions/tab'
import { actionDeepLinkPorts } from '../actions/routes'
import type { FormActionPorts } from '../views/form'
import { WizardManager, WizardWorkspaceTab } from '../wizards'
import WizardFormView from '../wizards/WizardFormView.vue'
import WizardManagerHost from '../wizards/WizardManagerHost.vue'
import type { WizardReloadScreen } from '../wizards'
import { exportPredefinedCsv } from '../features/csv/controller'
import type { CsvToolbarExport } from '../features/csv/controller'
import CsvDialogHost from '../features/csv/CsvDialogHost.vue'
import { CsvDialogs, workspaceCsvPorts } from '../features/csv/dialogs'
import EmailDialogHost from '../features/email/EmailDialogHost.vue'
import { EmailDialogs, workspaceEmailPorts } from '../features/email/dialogs'
import InventoryApp from '@sao-vue/app-inventory'
import { english } from '@sao-vue/sdk'
import type { Locale, RpcObject, SaoHostContext, SaoHostJump } from '@sao-vue/sdk'
import type { ScreenController } from '../screens/controller'
import { createScreenView } from '../screens/view-factory'
import { ModelAccess, ModelChat, ModelHistory, ModelName } from '@sao-vue/sdk'
import type { BusMessage, BusService } from '@sao-vue/sdk'
import { showNotification } from '@sao-vue/sdk'
import WorkspaceView from '../workspace/WorkspaceView.vue'
import ScreenTabPanel from '../workspace/ScreenTabPanel.vue'
import { ClientAppWorkspaceTab, clientAppTab } from '../workspace/app-tab'
import { BoardWorkspaceTab, createWorkspaceTab } from '../workspace/board-tab'
import { WorkspacePersistence } from '../workspace/persistence'
import { treeOpenRecordTabAttributes } from '../workspace/screen-tab'
import { FormWorkspaceTab, Workspace } from '../workspace/tabs'
import { SaoBoard } from '../views/board'
import type { WorkspaceTab } from '../workspace/tabs'
import { WorkspaceRouter, workspaceDeepLinkOpen } from '../workspace/router'
import type { WorkspaceTabAttributes } from '../workspace/route'
import { installWorkspaceShortcuts } from '../workspace/shortcuts'
import { closeWorkspaceTabsWithWarning, workspaceDialogPorts } from '../workspace/dialog-ports'
import { CommonDialogs } from '../window/common'
import CommonDialogHost from '../window/CommonDialogHost.vue'
import FormDialog from '../window/FormDialog.vue'
import type { FormWindowController } from '../window/form'
import type { DataRecord } from '@sao-vue/sdk'
import type { DateTime } from '@sao-vue/sdk'
import { localeDateFormat as preferredLocaleDateFormat } from '@sao-vue/sdk'
import {
  AttachmentWindowController,
  NoteWindowController,
  PreferencesController,
  RecordLogController,
  reloadAfterPreferences,
} from '../features/resources'
import type { RevisionEntry } from '../features/resources'
import PreferencesDialog from '../features/resources/PreferencesDialog.vue'
import RecordLogDialog from '../features/resources/RecordLogDialog.vue'
import RevisionDialog from '../features/resources/RevisionDialog.vue'
import type { SessionController } from '../auth/session'
import type { SessionIdentity } from '../auth/repository'
import MenuTree from './MenuTree.vue'
import AppsLauncherPanel from './AppsLauncherPanel.vue'
import SidebarApps from './SidebarApps.vue'
import { createSidebarAppAccessLoader, defaultSidebarAppRegistry } from './apps'
import type { SidebarAppEntry, SidebarAppRegistry } from './apps'
import ResolvedIcon from './ResolvedIcon.vue'
import SaoIcon from './SaoIcon.vue'
import SaoShell from './SaoShell.vue'
import UserMenu from './UserMenu.vue'
import { IconFactory } from './icons'
import {
  findMenuEntry,
  getFavorites,
  getPreferences,
  globalSearch,
  globalSearchTabAttributes,
  loadMenuEntries,
  menuKeywordData,
  menuTabAttributes,
  replaceMenuEntry,
  setFavorite,
  startupActionIds,
} from './menu'
import type { FavoriteEntry, GlobalSearchEntry, MenuEntry, UserPreferences } from './menu'
import {
  allNotificationsTabAttributes,
  getNotificationCount,
  getNotifications,
  openNotification as openUserNotification,
  userNotificationBodies,
  userNotificationCount,
} from './notification-menu'
import type { UserNotification } from './notification-menu'

const props = withDefaults(defineProps<{
  session: SessionController
  identity: SessionIdentity
  locale?: Locale
  title?: string
  bus?: BusService
  appRegistry?: SidebarAppRegistry
}>(), {
  locale: () => english,
  title: 'Tryton',
  bus: undefined,
  appRegistry: () => defaultSidebarAppRegistry,
})

const emit = defineEmits<{ logout: []; 'locale-changed': [] }>()

const shell = ref<{ clearSearch(): void; openHelp(): void; closeMenu(): void; collapseMenu(): void }>()
const dialogs = new CommonDialogs(props.locale)
const dialogPorts = workspaceDialogPorts(dialogs)
const emailDialogs = new EmailDialogs({
  locale: props.locale,
  error: async error => { await dialogs.error(error) },
})
const csvDialogs = new CsvDialogs({
  locale: props.locale,
  warning: async (message, title) => { await dialogs.warning(message, title) },
  message: async message => { await dialogs.message(message) },
  ask: async (question, name) => await dialogs.ask(question, name),
  confirm: async message => await dialogPorts.confirm?.(message) ?? false,
})
const csvWorkspaceCommand = workspaceCsvPorts(csvDialogs).command
const emailWorkspaceCommand = workspaceEmailPorts(emailDialogs, selectEmailTemplate).command
const icons = new IconFactory(props.session)
const modelAccess = new ModelAccess(props.session)
const sidebarAppAccess = createSidebarAppAccessLoader(props.session)
const modelChat = new ModelChat(props.session)
const chatModelsReady = modelChat.loadNames().catch(() => [])
const modelHistory = new ModelHistory(props.session)
const modelName = new ModelName(props.session)

const preferences = shallowRef<UserPreferences>()
const company = computed(() => [
  preferences.value?.['company.rec_name'],
  props.session.context['company.rec_name'],
].find((label): label is string => typeof label === 'string' && !!label.trim())?.trim())
const menuEntries = ref<MenuEntry[]>([])
const menuModel = ref('')
const menuContext = ref<RpcObject>({})
const expanded = ref(new Set<number>())
const activeMenuId = ref<number | null>(null)
const loadingMenu = ref(true)
const shellError = ref('')
const notice = ref('')
const favorites = ref<FavoriteEntry[] | null>(null)
const searchResults = ref<GlobalSearchEntry[]>([])
const searchQuery = ref('')
const searchError = ref(false)
const searchActive = ref(0)
const searching = ref(false)
const notifications = shallowRef<readonly UserNotification[] | null>(null)
const notificationsLoading = ref(false)
const notificationCount = ref(0)
const notificationBadgeVisible = ref(false)
const resourceController = shallowRef<FormWindowController>()
const logController = shallowRef<RecordLogController>()
const preferencesController = shallowRef<PreferencesController>()

interface RevisionChoiceState {
  readonly revisions: readonly RevisionEntry[]
  readonly current: DateTime | null
  readonly resolve: (revision: DateTime | null) => void
}
const revisionChoice = shallowRef<RevisionChoiceState>()

interface ActionChoiceState {
  readonly title: string
  readonly values: Readonly<Record<string, ActionValue>>
  readonly resolve: (action: ActionValue | undefined) => void
}
const actionChoice = shallowRef<ActionChoiceState>()

interface TemplateChoiceState {
  readonly title: string
  readonly values: Readonly<Record<string, number>>
  readonly resolve: (template: number | undefined) => void
}
const templateChoice = shallowRef<TemplateChoiceState>()

let workspace!: Workspace
let dispatcher!: ActionDispatcher
let formPorts!: FormActionPorts
let wizardManager!: WizardManager
let router: WorkspaceRouter | undefined
const workspacePersistence = new WorkspacePersistence(props.identity.database, props.identity.userId)
let initialization: Promise<void> | undefined
let initialized = false
let loggingOut = false
let mounted = false

function describe(error: unknown): string {
  void error
  return props.locale.gettext('The action failed.')
}

function selectAction(
  title: string,
  values: Readonly<Record<string, ActionValue>>,
): Promise<ActionValue | undefined> {
  shell.value?.closeMenu()
  return new Promise(resolve => {
    actionChoice.value = { title, values, resolve }
  })
}

function chooseAction(action?: ActionValue) {
  const current = actionChoice.value
  actionChoice.value = undefined
  current?.resolve(action)
}

function selectEmailTemplate(
  title: string,
  values: Readonly<Record<string, number>>,
  alwaysAsk: boolean,
): Promise<number | undefined> {
  const keys = Object.keys(values).sort()
  if (!keys.length) return Promise.resolve(undefined)
  if (keys.length === 1 && !alwaysAsk) return Promise.resolve(values[keys[0]])
  return new Promise(resolve => {
    templateChoice.value = { title, values, resolve }
  })
}

function chooseTemplate(template?: number) {
  const current = templateChoice.value
  templateChoice.value = undefined
  current?.resolve(template)
}

workspace = new Workspace(async (attributes, { restoring }) => {
  try {
    if (typeof attributes.model === 'string') {
      await Promise.all([modelAccess.load(attributes.model), chatModelsReady])
    }
    if (typeof attributes.app === 'string') {
      return new ClientAppWorkspaceTab(attributes)
    }
    const tab = await createWorkspaceTab(attributes, {
      session: props.session,
      restoring,
      userId: () => props.identity.userId,
      login: () => props.identity.login,
      chatBus: props.bus,
      modelAccess,
      modelChat: { hasOwn: model => modelChat.hasOwn(model) },
      modelHistory,
      modelName,
      formPorts,
      createView: (view, screen) => createScreenView(view, screen, formPorts),
      commands: {
        ...screenActionPorts(dispatcher),
        confirm: dialogPorts.confirm,
        reloadMenu: () => void reloadMenu(),
        reloadContext: () => props.session.reloadContext(),
      },
      ports: {
        ...dialogPorts,
        command: async (id, tab) => {
          await csvWorkspaceCommand?.(id, tab)
          await emailWorkspaceCommand?.(id, tab)
        },
        modelAccess,
        locale: props.locale,
        openAttachments,
        openNotes,
        showLogs,
        selectRevision,
        executeToolbarAction: async (tab, action) => {
          await dispatchToolbarAction(tab.screen as unknown as ToolbarScreenLike, action, dispatcher)
        },
        executeToolbarExport: async (tab, template) => {
          await exportPredefinedCsv(
            tab.screen as unknown as ScreenController,
            template as unknown as CsvToolbarExport,
          )
        },
      },
    })
    if (restoring && !mounted) {
      tab.dispose()
      throw new Error('Workspace was unmounted')
    }
    return tab
  } catch (error) {
    if (!restoring) shellError.value = describe(error)
    throw error
  }
})

dispatcher = new ActionDispatcher(props.session, {
  locale: props.locale,
  userId: () => props.identity.userId,
  openTab: async attributes => { await workspace.create(attributes) },
  openWizard: attributes => wizardManager.openWizard(attributes),
  selectAction: (title, values) => selectAction(title, values),
})

formPorts = {
  ...formActionPorts(dispatcher),
  openRecord: async params => {
    const attributes = treeOpenRecordTabAttributes(params)
    if (attributes.model) await workspace.create(attributes)
  },
  locale: props.locale,
  warning: async (message, title) => { await dialogs.warning(message, title) },
  error: async error => { await dialogs.error(error) },
  gettext: message => props.locale.gettext(message),
  getIconUrl: async icon => await icons.getIconUrl(icon) ?? undefined,
}

wizardManager = new WizardManager(props.session, {
  workspace,
  locale: props.locale,
  formPorts,
  activeScreen: () => workspace.current instanceof FormWorkspaceTab
    ? workspace.current.screen as unknown as WizardReloadScreen
    : null,
  mainMenuScreen: () => ({
    model: { name: menuModel.value },
    currentRecord: null,
    reload: () => undefined,
    clientAction: async action => {
      if (action === 'reload menu') {
        await props.session.reloadContext()
        await reloadMenu()
      } else if (action === 'reload context') {
        await props.session.reloadContext()
      }
    },
  }),
  reloadContext: () => props.session.reloadContext(),
  reloadMenu: () => reloadMenu(),
  onError: error => {
    void dialogs.error(error)
    return null
  },
  warn: message => { window.console.warn(message) },
  actionPorts: {
    locale: props.locale,
    userId: () => props.identity.userId,
    openTab: async attributes => { await workspace.create(attributes) },
    selectAction: (title, values) => selectAction(title, values),
  },
})

function contextualDateFormat(context: RpcObject): string {
  return typeof context.date_format === 'string'
    ? context.date_format
    : preferredLocaleDateFormat(props.session.locale) ?? '%x'
}

function openAttachments(record: DataRecord, tab: FormWorkspaceTab) {
  const controller = new AttachmentWindowController(record, () => {
    void tab.refreshResources(true)
  }, { access: modelAccess, locale: props.locale })
  resourceController.value = controller
  return controller
}

function openNotes(record: DataRecord, tab: FormWorkspaceTab) {
  resourceController.value = new NoteWindowController(record, () => {
    void tab.refreshResources(true)
  }, { access: modelAccess, locale: props.locale })
}

function showLogs(record: DataRecord) {
  const context = props.session.context
  logController.value = new RecordLogController(record, {
    datePattern: contextualDateFormat(context),
    locale: props.locale,
    access: modelAccess,
  })
}

function selectRevision(revisions: readonly RevisionEntry[], current: DateTime | null): Promise<DateTime | null> {
  return new Promise(resolve => {
    revisionChoice.value = { revisions, current, resolve }
  })
}

function answerRevision(revision: DateTime | null) {
  const choice = revisionChoice.value
  revisionChoice.value = undefined
  choice?.resolve(revision)
}

function formTab(tab: WorkspaceTab): FormWorkspaceTab | null {
  return tab instanceof FormWorkspaceTab ? tab : null
}

function wizardTab(tab: WorkspaceTab): WizardWorkspaceTab | null {
  return tab instanceof WizardWorkspaceTab ? tab : null
}

function boardTab(tab: WorkspaceTab): BoardWorkspaceTab | null {
  return tab instanceof BoardWorkspaceTab ? tab : null
}

async function openAppsLauncher() {
  shellError.value = ''
  shell.value?.closeMenu()
  try {
    await workspace.create({ app: 'apps', name: props.locale.gettext('Apps') })
  } catch (error) {
    shellError.value = describe(error)
  }
}

async function openInventoryApp() {
  shellError.value = ''
  try {
    await workspace.create({ app: 'inventory', name: 'Inventur' })
  } catch (error) {
    shellError.value = describe(error)
    throw error
  }
}

const builtinSidebarApps: readonly SidebarAppEntry[] = [
  {
    id: 'inventory',
    name: 'Inventur',
    description: 'Inventuren zählen und Differenzen prüfen',
    icon: 'tryton-barcode-scanner',
    permissions: { models: [{ model: 'stock.inventory', read: true, write: true }] },
    open: openInventoryApp,
  },
]

const hostContext: SaoHostContext = {
  transport: props.session,
  get database() { return props.session.database },
  get userId() { return props.identity.userId },
  get login() { return props.identity.login },
  get context() { return props.session.context },
  locale: props.locale,
  async jump(target: SaoHostJump) {
    const attributes: WorkspaceTabAttributes = {
      model: target.model,
      mode: target.resId === undefined ? ['tree'] : ['form', 'tree'],
    }
    if (target.resId !== undefined) attributes.res_id = target.resId
    if (target.name) attributes.name = target.name
    await workspace.create(attributes)
  },
}

async function reloadMenu() {
  loadingMenu.value = true
  shellError.value = ''
  try {
    const currentPreferences = await getPreferences(props.session)
    preferences.value = currentPreferences
    const attributes = await menuTabAttributes(props.session, currentPreferences)
    const [loaded, pinned] = await Promise.all([
      loadMenuEntries(props.session, attributes),
      attributes.model ? getFavorites(props.session, attributes.model).catch(() => null) : null,
    ])
    menuEntries.value = loaded.entries
    menuModel.value = loaded.model
    menuContext.value = loaded.context
    expanded.value = new Set()
    favorites.value = pinned
  } catch (error) {
    shellError.value = describe(error)
    throw error
  } finally {
    loadingMenu.value = false
  }
}

async function initialize() {
  let menuLoaded = false
  try {
    await Promise.all([
      modelAccess.loadModels().catch(() => []),
      chatModelsReady,
      modelHistory.loadHistory().catch(() => []),
      modelName.loadNames().catch(() => ({})),
    ])
    await reloadMenu()
    menuLoaded = true
    if (!mounted) return
    const restored = await workspacePersistence.restore(workspace, () => mounted)
    const currentPreferences = preferences.value
    if (mounted && !restored && currentPreferences) {
      for (const action of startupActionIds(currentPreferences)) {
        await dispatcher.execute(action, {}, {})
      }
    }
  } catch {
    // reloadMenu already reports the failure in the shell.
  } finally {
    if (mounted) {
      initialized = menuLoaded
      if (initialized && !loggingOut) workspacePersistence.save(workspace)
      router?.start(true)
    }
  }
}

async function activateMenu(entry: Pick<MenuEntry, 'id'>) {
  shellError.value = ''
  try {
    const opened = await dispatcher.execKeyword(
      'tree_open', menuKeywordData(menuModel.value, entry.id), menuContext.value, false)
    if (opened) {
      activeMenuId.value = entry.id
      shell.value?.closeMenu()
    }
  } catch (error) {
    shellError.value = describe(error)
  }
}

function toggleExpanded(entry: MenuEntry) {
  const next = new Set(expanded.value)
  if (next.has(entry.id)) next.delete(entry.id)
  else next.add(entry.id)
  expanded.value = next
}

function updateEntry(id: number, favorite: boolean) {
  const entry = findMenuEntry(menuEntries.value, id)
  if (!entry) return
  menuEntries.value = replaceMenuEntry(menuEntries.value, { ...entry, favorite })
}

async function toggleFavorite(entry: MenuEntry) {
  if (changingFavorites.has(entry.id)) return
  changingFavorites.add(entry.id)
  const favorite = !entry.favorite
  const previous = favorites.value?.find(item => item.id === entry.id)
  updateEntry(entry.id, favorite)
  updatePinned(entry, favorite)
  try {
    await setFavorite(props.session, menuModel.value, entry.id, favorite)
  } catch (error) {
    updateEntry(entry.id, !favorite)
    updatePinned(previous ?? entry, !!previous)
    shellError.value = describe(error)
  } finally {
    changingFavorites.delete(entry.id)
  }
}

const changingFavorites = new Set<number>()

function updatePinned(entry: FavoriteEntry, favorite: boolean) {
  const pinned = (favorites.value ?? []).filter(item => item.id !== entry.id)
  if (favorite) pinned.push({ id: entry.id, name: entry.name, icon: entry.icon })
  favorites.value = pinned
}

let searchGeneration = 0
let searchTimer: ReturnType<typeof setTimeout> | undefined

function clearSearchResults() {
  if (searchTimer) clearTimeout(searchTimer)
  searchGeneration += 1
  searchQuery.value = ''
  searchError.value = false
  searchResults.value = []
  searchActive.value = 0
  searching.value = false
}

function searchInput(input: string, delay = 200) {
  const query = input.trim()
  clearSearchResults()
  if (!query || !menuModel.value) return
  searchQuery.value = query
  searching.value = true
  const generation = searchGeneration
  searchTimer = setTimeout(() => {
    void globalSearch(props.session, query, menuModel.value, menuContext.value)
      .then(results => {
        if (generation !== searchGeneration) return
        searchResults.value = results
        searchActive.value = results.length ? 0 : -1
      })
      .catch(() => {
        if (generation !== searchGeneration) return
        searchError.value = true
      })
      .finally(() => {
        if (generation === searchGeneration) searching.value = false
      })
  }, delay)
}

function navigateSearch(direction: 1 | -1) {
  const count = searchResults.value.length
  if (!count) return
  searchActive.value = (searchActive.value + direction + count) % count
}

async function openSearchResult(entry: GlobalSearchEntry) {
  shellError.value = ''
  try {
    if (entry.model === menuModel.value) {
      await dispatcher.execKeyword(
        'tree_open', menuKeywordData(menuModel.value, entry.recordId), menuContext.value, true)
    } else {
      await workspace.create(globalSearchTabAttributes(entry, props.session.context))
    }
    shell.value?.clearSearch()
    clearSearchResults()
  } catch (error) {
    shellError.value = describe(error)
  }
}

function submitSearch(query: string) {
  const entry = searchResults.value[searchActive.value] ?? searchResults.value[0]
  if (query === searchQuery.value && entry) void openSearchResult(entry)
  else if (!searching.value || query !== searchQuery.value) searchInput(query, 0)
}

const notificationChannel = `notification:${props.identity.userId}`

function updateNotificationCount(count: number) {
  notificationCount.value = count
  notificationBadgeVisible.value = count > 0
}

function notifyUser(message: BusMessage) {
  const count = userNotificationCount(message)
  if (count === null) return
  updateNotificationCount(count)
  for (const body of userNotificationBodies(message)) {
    showNotification(props.title, body)
  }
}

async function refreshNotificationCount() {
  try {
    updateNotificationCount(await getNotificationCount(props.session))
  } catch (error) {
    window.console.error(error)
  }
}

let notificationFillGeneration = 0

async function fillNotifications() {
  notificationBadgeVisible.value = false
  notificationsLoading.value = true
  const generation = ++notificationFillGeneration
  try {
    const loaded = await getNotifications(props.session)
    if (generation === notificationFillGeneration) notifications.value = loaded
  } catch (error) {
    if (generation === notificationFillGeneration) notifications.value = []
    window.console.error(error)
  } finally {
    if (generation === notificationFillGeneration) notificationsLoading.value = false
  }
}

function openNotificationMenu() {
  void fillNotifications()
}

async function activateNotification(notification: UserNotification) {
  shell.value?.closeMenu()
  shellError.value = ''
  try {
    await openUserNotification(
      props.session,
      notification,
      async attributes => { await workspace.create(attributes) },
      action => dispatcher.execute(action),
    )
    notifications.value = notifications.value?.map(item => item.id === notification.id
      ? { ...item, unread: false }
      : item) ?? null
  } catch (error) {
    if (!shellError.value) shellError.value = describe(error)
  }
}

async function activateAllNotifications() {
  shell.value?.closeMenu()
  shellError.value = ''
  try {
    await workspace.create(allNotificationsTabAttributes(props.session.context, props.identity.userId))
    notificationBadgeVisible.value = false
  } catch (error) {
    shellError.value = describe(error)
  }
}

async function requestPreferences() {
  shell.value?.closeMenu()
  notice.value = ''
  shellError.value = ''
  const closed = await closeWorkspaceTabsWithWarning(
    workspace,
    dialogs,
    props.locale.gettext('The following action requires to close all tabs.\nDo you want to continue?'),
  )
  if (!closed) return
  try {
    preferencesController.value = await PreferencesController.create(props.session, props.identity.userId)
  } catch (error) {
    shellError.value = describe(error)
  }
}

async function preferencesClosed() {
  preferencesController.value = undefined
  try {
    await reloadAfterPreferences(props.session, () => reloadMenu())
    emit('locale-changed')
  } catch (error) {
    shellError.value = describe(error)
  }
}

async function requestLogout() {
  if (loggingOut) return
  loggingOut = true
  let closed = false
  try {
    await initialization
    if (!mounted) return
    if (initialized) workspacePersistence.save(workspace)
    closed = await workspace.closeAll(() => window.confirm(props.locale.gettext('Close all tabs?')))
    if (closed) emit('logout')
  } finally {
    if (!closed) {
      loggingOut = false
      if (mounted && initialized) workspacePersistence.save(workspace)
    }
  }
}

const disposePersistence = workspace.subscribe(() => {
  if (initialized && !loggingOut) workspacePersistence.save(workspace)
})
let hostedAppSidebarCurrent: WorkspaceTab | null = null
let hostedAppSidebarGeneration = 0
let hostedAppSidebarTimer: ReturnType<typeof setTimeout> | undefined
const disposeHostedAppSidebar = workspace.subscribe(() => {
  const current = workspace.current
  if (current === hostedAppSidebarCurrent) return
  hostedAppSidebarCurrent = current
  const generation = ++hostedAppSidebarGeneration
  const app = current ? clientAppTab(current) : null
  if (!app || app.appId === 'apps') return
  hostedAppSidebarTimer = setTimeout(() => {
    if (generation !== hostedAppSidebarGeneration) return
    if (!current || workspace.current !== current || !workspace.tabs.includes(current)) return
    shell.value?.collapseMenu()
  }, 0)
})
let disposeShortcuts: (() => void) | undefined
onMounted(() => {
  mounted = true
  disposeShortcuts = installWorkspaceShortcuts(window, workspace)
  props.bus?.register(notificationChannel, notifyUser)
  void refreshNotificationCount()
  const open = workspaceDeepLinkOpen(workspace, {
    ...actionDeepLinkPorts(dispatcher),
    openExternal: url => { window.open(url, '_blank', 'noreferrer,noopener') },
  })
  router = new WorkspaceRouter(workspace, {
    window,
    title: props.title,
    open: async link => { await open(link) },
    database: () => props.session.database,
  })
  initialization = initialize()
})

onBeforeUnmount(() => {
  mounted = false
  disposePersistence()
  disposeHostedAppSidebar()
  if (hostedAppSidebarTimer) clearTimeout(hostedAppSidebarTimer)
  disposeShortcuts?.()
  props.bus?.unregister(notificationChannel, notifyUser)
  clearSearchResults()
  router?.dispose()
  icons.clear()
  for (const tab of workspace.tabs) tab.dispose()
})
</script>

<template>
  <SaoShell
    ref="shell"
    :locale="locale"
    :notification-count="notificationCount"
    :notification-badge-visible="notificationBadgeVisible"
    searchable
    version="8.3"
    doc-url="https://docs.tryton.org/8.3"
    @search="submitSearch"
    @search-input="searchInput"
    @search-navigate="navigateSearch"
    @search-dismiss="clearSearchResults"
    @search-focus="query => { if (!searchQuery) searchInput(query) }"
  >
    <template #search-results>
      <div
        v-if="searchQuery"
        id="search-results"
        class="sao-global-search-results"
      >
        <p>
          <small>{{ locale.gettext('Arrow keys to select · Enter to open · Esc to close') }}</small>
        </p>
        <p
          v-if="searching && !searchResults.length"
          role="status"
        >
          {{ locale.gettext('Loading...') }}
        </p>
        <div
          v-else-if="searchError"
          role="alert"
        >
          <span>{{ locale.gettext('Search request failed. Your current tab is unaffected.') }}</span>
          <button
            type="button"
            @click="searchInput(searchQuery, 0)"
          >
            {{ locale.gettext('Retry') }}
          </button>
        </div>
        <p
          v-else-if="!searchResults.length"
          role="status"
        >
          {{ locale.gettext('No records or menu items matched "%1". Try a record number, party name, or module title.', searchQuery) }}
        </p>
        <div
          v-else
          role="listbox"
          :aria-label="locale.gettext('Global search')"
        >
          <button
            v-for="(result, index) in searchResults"
            :key="`${result.model},${result.recordId}`"
            type="button"
            role="option"
            :aria-selected="index === searchActive"

            @click="void openSearchResult(result)"
            @mousemove="searchActive = index"
          >
            <ResolvedIcon
              :factory="icons"
              :name="result.icon"
            />
            <span>{{ result.recordName }}</span>
            <small>{{ result.modelName }}</small>
          </button>
        </div>
      </div>
    </template>
    <template #menu-footer="{ collapsed }">
      <UserMenu
        kind="account"
        :avatar-only="collapsed"
        :company="company"
        :status="String(preferences?.status_bar || identity.login)"
        :avatar-url="typeof preferences?.avatar_url === 'string' ? preferences.avatar_url : null"
        :avatar-badge-url="typeof preferences?.avatar_badge_url === 'string' ? preferences.avatar_badge_url : null"
        :icons="icons"
        :locale="locale"
        @preferences="requestPreferences"
        @help="shell?.openHelp()"
        @logout="requestLogout"
      />
      <UserMenu
        :status="locale.gettext('Notifications')"
        kind="notifications"
        :icons="icons"
        :locale="locale"
        :notifications="notifications"
        :notifications-loading="notificationsLoading"
        :notification-count="notificationCount"
        :notification-badge-visible="notificationBadgeVisible"
        @menu-open="openNotificationMenu"
        @open-notification="void activateNotification($event)"
        @open-all-notifications="void activateAllNotifications()"
      />
    </template>
    <template #menu="{ collapsed, expand }">
      <p
        v-if="loadingMenu"
        role="status"
        :data-collapsed="collapsed"
      >
        <SaoIcon
          v-if="collapsed"
          name="tryton-refresh"
          :label="locale.gettext('Loading...')"
          :title="locale.gettext('Loading...')"
        />
        <template v-else>
          {{ locale.gettext('Loading...') }}
        </template>
      </p>
      <p
        v-else-if="shellError && !menuEntries.length"
        role="alert"
        :data-collapsed="collapsed"
      >
        <SaoIcon
          v-if="collapsed"
          name="tryton-warning"
          :label="shellError"
          :title="shellError"
        />
        <template v-else>
          {{ shellError }}
        </template>
      </p>
      <MenuTree
        v-else
        :entries="menuEntries"
        :favorites="favorites ?? []"
        :expanded="expanded"
        :active-id="activeMenuId"
        :collapsed="collapsed"
        :icons="icons"
        :locale="locale"
        @activate="void activateMenu($event)"
        @expand="expand()"
        @toggle="toggleExpanded"
        @favorite="void toggleFavorite($event)"
        @activate-favorite="void activateMenu($event)"
      />
      <SidebarApps
        :access="sidebarAppAccess"
        :collapsed="collapsed"
        :entries="builtinSidebarApps"
        :groups="session.context.groups"
        :administrator="session.context.administrator"
        :locale="locale"
        :registry="appRegistry"
        @activate="void openAppsLauncher()"
        @error="shellError = describe($event)"
      />
    </template>

    <section class="sao-authenticated-workspace">
      <p
        v-if="shellError && menuEntries.length"
        class="sao-shell-error"
        role="alert"
      >
        {{ shellError }}
      </p>
      <p
        v-if="notice"
        role="status"
      >
        {{ notice }}
      </p>
      <WorkspaceView
        :workspace="workspace"
        :locale="locale"
        :locale-date-format="preferredLocaleDateFormat(session.locale)"
      >
        <template #panel="{ tab }">
          <ScreenTabPanel
            v-if="formTab(tab)"
            :tab="formTab(tab)!"
            :locale="locale"
            :locale-date-format="preferredLocaleDateFormat(session.locale)"
          />
          <SaoBoard
            v-else-if="boardTab(tab)?.board"
            :board="boardTab(tab)!.board!"
            :locale="locale"
            :locale-date-format="preferredLocaleDateFormat(session.locale)"
          />
          <WizardFormView
            v-else-if="wizardTab(tab)"
            :controller="wizardTab(tab)!.wizard"
            :locale="locale"
            :form-ports="formPorts"
          />
          <AppsLauncherPanel
            v-else-if="clientAppTab(tab)?.appId === 'apps'"
            :key="`${tab.id}-${clientAppTab(tab)!.renderVersion}`"
            :access="sidebarAppAccess"
            :entries="builtinSidebarApps"
            :groups="session.context.groups"
            :administrator="session.context.administrator"
            :icons="icons"
            :locale="locale"
            :registry="appRegistry"
            @error="shellError = describe($event)"
          />
          <InventoryApp
            v-else-if="clientAppTab(tab)?.appId === 'inventory'"
            :key="`${tab.id}-${clientAppTab(tab)!.renderVersion}`"
            :host="hostContext"
            embedded
          />
        </template>
        <template #empty>
          <p class="sao-empty-workspace">
            {{ locale.gettext('Select a menu entry to start working.') }}
          </p>
        </template>
      </WorkspaceView>
    </section>

    <FormDialog
      v-if="resourceController"
      :controller="resourceController"
      :locale="locale"
      @closed="resourceController = undefined"
    />
    <RecordLogDialog
      v-if="logController"
      :controller="logController"
      :locale="locale"
      @closed="logController = undefined"
    />
    <RevisionDialog
      v-if="revisionChoice"
      :revisions="revisionChoice.revisions"
      :current="revisionChoice.current"
      :locale="locale"
      :date-pattern="contextualDateFormat(session.context)"
      @choose="answerRevision"
    />
    <PreferencesDialog
      v-if="preferencesController"
      :controller="preferencesController"
      :locale="locale"
      @closed="void preferencesClosed()"
      @error="shellError = describe($event)"
    />

    <CommonDialogHost
      :dialogs="dialogs"
      :locale="locale"
    />

    <EmailDialogHost
      :dialogs="emailDialogs"
      :locale="locale"
    />

    <CsvDialogHost
      :dialogs="csvDialogs"
      :locale="locale"
    />

    <WizardManagerHost
      :manager="wizardManager"
      :locale="locale"
      :form-ports="formPorts"
    />

    <div
      v-if="templateChoice"
      class="sao-action-choice"
      role="dialog"
      aria-modal="true"
      :aria-label="templateChoice.title"
    >
      <div>
        <h2>{{ templateChoice.title }}</h2>
        <button
          v-for="(template, name) in templateChoice.values"
          :key="name"
          type="button"
          @click="chooseTemplate(template)"
        >
          {{ name }}
        </button>
        <button
          type="button"
          @click="chooseTemplate()"
        >
          {{ locale.gettext('Cancel') }}
        </button>
      </div>
    </div>

    <div
      v-if="actionChoice"
      class="sao-action-choice"
      role="dialog"
      aria-modal="true"
      :aria-label="actionChoice.title"
    >
      <div>
        <h2>{{ actionChoice.title }}</h2>
        <button
          v-for="(action, name) in actionChoice.values"
          :key="name"
          type="button"
          @click="chooseAction(action)"
        >
          {{ name }}
        </button>
        <button
          type="button"
          @click="chooseAction()"
        >
          {{ locale.gettext('Cancel') }}
        </button>
      </div>
    </div>
  </SaoShell>
</template>

<style scoped>
p[data-collapsed='true'] {
  margin-inline: 0;
  text-align: center;
}

.sao-authenticated-workspace {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-block-size: 100%;
}

.sao-authenticated-workspace > .sao-workspace-tabs {
  flex: 1;
}

.sao-shell-error {
  color: var(--sao-danger);
}

.sao-empty-workspace {
  display: flex;
  align-items: center;
  justify-content: center;
  min-block-size: 16rem;
  margin: 1rem;
  padding: 1.5rem;
  border: 1px dashed color-mix(in srgb, var(--sao-primary) 28%, var(--sao-border));
  border-radius: 1rem;
  background:
    radial-gradient(circle at 50% 20%, color-mix(in srgb, var(--sao-primary) 8%, transparent), transparent 14rem),
    var(--sao-surface-subtle, var(--sao-menu-surface));
  color: var(--sao-muted, #666);
  font-size: 1rem;
  font-weight: 600;
  text-align: center;
}

.sao-global-search-results {
  background: var(--sao-surface, #f8f8f8);
  border: 1px solid var(--sao-border, #ddd);
  border-radius: 0.85rem;
  box-shadow: 0 18px 50px rgb(24 28 55 / 18%);
  color: var(--sao-text);
  inline-size: var(--sao-search-results-width, 100%);
  inset-block-start: calc(100% + 0.35rem);
  inset-inline-start: 0;
  max-block-size: 60vh;
  overflow: auto;
  padding: 0.35rem;
  position: absolute;
  z-index: 30;
}

.sao-global-search-results p {
  margin: 0;
  padding: 0.5rem 0.75rem;
}

.sao-global-search-results p small {
  border-block-end: 1px solid var(--sao-border);
  color: var(--sao-muted);
  font-size: 0.75rem;
}

.sao-global-search-results [role='alert'] {
  align-items: center;
  background: color-mix(in srgb, var(--sao-danger) 8%, var(--sao-surface));
  display: flex;
  gap: 0.5rem;
  justify-content: space-between;
  padding: 0.5rem 0.75rem;
}

.sao-global-search-results [role='option'] {
  align-items: center;
  background: transparent;
  border: 0;
  border-radius: 0.6rem;
  display: flex;
  font: inherit;
  gap: 0.5rem;
  inline-size: 100%;
  padding: 0.5rem 0.65rem;
  text-align: start;
}

.sao-global-search-results [role='option'] small {
  color: var(--sao-muted, #666);
  margin-inline-start: auto;
}

.sao-global-search-results [role='option']:hover,
.sao-global-search-results [role='option'][aria-selected='true'] {
  background: var(--sao-selection, #eaf2ff);
}

.sao-action-choice {
  align-items: center;
  background: rgb(0 0 0 / 45%);
  display: flex;
  inset: 0;
  justify-content: center;
  position: fixed;
  z-index: 100;
}

.sao-action-choice > div {
  background: var(--sao-surface);
  border: 1px solid var(--sao-border);
  border-radius: 1rem;
  box-shadow: 0 24px 80px rgb(28 32 70 / 24%);
  display: grid;
  gap: 0.5rem;
  min-inline-size: min(24rem, calc(100vw - 2rem));
  padding: 1rem;
}

.sao-action-choice > div h2 {
  margin: 0;
}
</style>
