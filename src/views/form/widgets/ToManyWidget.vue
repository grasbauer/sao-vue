<script setup lang="ts">
/* global Event, HTMLElement, HTMLInputElement, KeyboardEvent, window */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.One2Many/Many2Many)
// and the nested-form parts of sao/src/window.js.
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { DataRecord, Group, Model } from '../../../data'
import type { SearchOrder } from '../../../data'
import type { DataConfig, FieldAdapter } from '../../../data/types'
import { DomainParser } from '../../../domain'
import type { Domain } from '../../../domain'
import { english } from '../../../i18n/locale'
import type { RpcObject } from '../../../protocol/codec'
import { humanize } from '../../../core/values/humanize'
import { ScreenController } from '../../../screens/controller'
import type { ScreenView, ScreenViewDefinition } from '../../../screens/view'
import type { ModelAccessProvider, ModelAccessRights } from '../../../services/metadata'
import { iconUrl } from '../../../shell/assets'
import { FormWindowController } from '../../../window/form'
import type { FormWindowOptions } from '../../../window/form'
import { SearchWindowController } from '../../../window/search'
import type { SearchWindowSelection } from '../../../window/search'
import SearchDialog from '../../../window/SearchDialog.vue'
import FormDialog from '../../../window/FormDialog.vue'
import type { ViewDescriptor, ViewId, ViewType } from '../../schema'
import type { TreeView as TreeDescriptor } from '../../schema'
import type { FormDescriptor } from '../state'
import { TreeViewController } from '../../tree/controller'
import SaoTree from '../../tree/TreeView.vue'
import { FormViewController } from '../controller'
import SaoForm from '../FormView.vue'
import { useFormContext } from '../context'
import { relationBreadcrumb, scalarField } from './common'
import type { ScalarWidgetProps } from './common'
import {
  completionEnabled,
  createAttributeEnabled,
  modelAccessRight,
  removeNewline,
  updateCompletion,
} from './relational'
import type { CompletionEntry } from './relational'

const props = defineProps<ScalarWidgetProps>()
const context = useFormContext()
const { controller: parentController, widgets, ports } = context

type AccessType = keyof ModelAccessRights
type RelationGroup = {
  readonly modelAccess?: ModelAccessProvider
  readonly config?: DataConfig
}

const adapter = computed(() => scalarField(props.record, props.field))
const isMany2Many = computed(() => Boolean(adapter.value?.isMany2Many))
const relation = computed(() => {
  const value = props.field.attributes.relation
  return typeof value === 'string' && value ? value : null
})
const relationField = computed(() => {
  const value = props.field.attributes.relation_field
  return typeof value === 'string' && value ? value : undefined
})
const label = computed(() => String(props.field.attributes.string ?? props.field.name))
const matchingTabId = computed(() => {
  const tab = context.notebookTab
  const title = tab?.title.trim().toLowerCase()
  return title && title === label.value.trim().toLowerCase() ? tab?.id : undefined
})
const modes = computed<readonly ViewType[]>(() => {
  if (isMany2Many.value) return ['tree']
  const configured = String(props.field.attributes.mode || 'tree,form').split(',')
  const result = configured.filter((mode): mode is ViewType =>
    mode === 'tree' || mode === 'form' || mode === 'list-form')
  return result.length ? result : ['tree', 'form']
})
const hasFormMode = computed(() => modes.value.includes('form'))
const hasAddRemove = computed(() => isMany2Many.value || Boolean(props.field.attributes.add_remove))
const completionActive = computed(() => completionEnabled(props.field.attributes))
const readonly = computed(() => Boolean(props.state.readonly || parentController.screen.readonly))

function access(type: AccessType): boolean {
  const model = relation.value
  if (!model) return true
  const provider = (props.record.group as RelationGroup).modelAccess
  if (!provider) return true
  const rights = provider.get(model)
  if (!rights) return type === 'read'
  return Boolean(rights[type])
}

const readAccess = computed(() => modelAccessRight(props.record, relation.value, 'read'))
const createAccess = computed(() => createAttributeEnabled(props.field.attributes.create) && access('create'))
const writeAccess = computed(() => access('write'))
const deleteAccess = computed(() => createAttributeEnabled(props.field.attributes.delete) && access('delete'))

function parentContext(): RpcObject {
  const screen = parentController.screen as Partial<ScreenController>
  return { ...(screen.context ?? props.record.getContext()) }
}

function parentGroupReadonly(): boolean {
  const screen = parentController.screen as Partial<ScreenController>
  return Boolean(screen.group?.readonly)
}

function viewIds(modesList: readonly ViewType[]): readonly ViewId[] {
  const raw = String(props.field.attributes.view_ids || '').split(',')
  const configuredModes = String(props.field.attributes.mode || 'tree,form').split(',')
  return modesList.map(type => {
    const index = configuredModes.indexOf(type)
    const value = Number(raw[index])
    return Number.isFinite(value) && value ? value : null
  })
}

function viewsPreload(): Readonly<Partial<Record<string, ScreenViewDefinition>>> | undefined {
  const views = props.field.attributes.views
  return typeof views === 'object' && views !== null
    ? views as Readonly<Partial<Record<string, ScreenViewDefinition>>>
    : undefined
}

function makeNestedView(view: ViewDescriptor, owner: ScreenController): ScreenView {
  if (view.type === 'tree') {
    return new TreeViewController(view as TreeDescriptor, owner, {
      ...(ports.openRecord ? { openRecord: ports.openRecord } : {}),
    })
  }
  if (view.type === 'form' || view.type === 'list-form') {
    return new FormViewController(view as FormDescriptor, owner, ports)
  }
  return {}
}

function makeGroup(model: Model, context: RpcObject): Group {
  const source = props.record.group as RelationGroup
  return new Group(model, {
    context,
    ...(source.config ? { config: source.config } : {}),
    ...(source.modelAccess ? { modelAccess: source.modelAccess } : {}),
  })
}

function order(): SearchOrder | null {
  const value = props.field.attributes.order
  return Array.isArray(value) ? value as SearchOrder : null
}

function makeScreen(
  screenModes: readonly ViewType[],
  context: RpcObject,
  options: {
    readonly domain?: Domain
    readonly order?: SearchOrder | null
    readonly readonly?: boolean
    readonly detached?: boolean
    readonly group?: Group
  } = {},
): ScreenController {
  const modelName = relation.value ?? ''
  const group = options.group ?? makeGroup(new Model(modelName, props.record.model.session), context)
  return new ScreenController(group, {
    mode: screenModes,
    viewIds: viewIds(screenModes),
    viewsPreload: viewsPreload(),
    domain: options.domain,
    order: options.order === undefined ? order() : options.order,
    readonly: options.readonly ?? false,
    excludeField: options.detached ? undefined : relationField.value,
    preValidate: props.field.attributes.pre_validate === true || props.field.attributes.pre_validate === 1 || props.field.attributes.pre_validate === '1',
    rowActivate: () => void edit(),
    search: { limit: null },
    createView: makeNestedView,
  })
}

const screen = makeScreen(modes.value, parentContext(), {
  readonly: isMany2Many.value ? true : parentGroupReadonly(),
})

const ready = ref(false)
const revision = ref(0)
const entry = ref('')
const popup = ref(false)
const completionOpen = ref(false)
const completionEntries = ref<CompletionEntry[]>([])
const activeCompletionIndex = ref(-1)
const searchDialog = shallowRef<SearchWindowController | null>(null)
const formDialog = shallowRef<FormWindowController | null>(null)
const initializedGroups = new WeakSet<Group>()
let completionEpoch = 0

const unsubscribeScreen = screen.subscribe(() => {
  revision.value += 1
})

function fieldAdapter(): FieldAdapter | undefined {
  return adapter.value
}

function collectionGroup(): Group | null {
  const field = fieldAdapter()
  if (!field?.isOne2Many) return null
  const value = field.getClient(props.record)
  return value instanceof Group ? value : null
}

function currentIds(): number[] {
  const field = fieldAdapter()
  if (!field) return []
  const value = field.getEval(props.record)
  return Array.isArray(value) ? value.map(Number).filter(Number.isFinite) : []
}

function evaluatedAddRemove(): Domain {
  const value = props.record.exprEval(props.field.attributes.add_remove)
  return Array.isArray(value) && value.length ? value as Domain : []
}

function withExistingExcluded(domain: Domain): Domain {
  const existing = currentIds()
  const parts: unknown[] = []
  if (domain.length) parts.push(domain)
  if (existing.length) parts.push([['id', 'not in', existing]])
  if (!parts.length) return []
  if (parts.length === 1) return parts[0] as Domain
  return parts as Domain
}

function addDomain(): Domain {
  const field = fieldAdapter()
  if (!field) return []
  const base = field.getDomain(props.record)
  const extra = evaluatedAddRemove()
  const combined = base.length && extra.length ? [base, extra] as Domain
    : base.length ? base : extra
  return withExistingExcluded(combined)
}

function activeDomain(): Domain {
  return [['id', 'in', currentIds()]]
}

function cartesianProduct<T>(pools: readonly (readonly T[])[]): T[][] {
  let result: T[][] = [[]]
  for (const pool of pools) {
    const next: T[][] = []
    for (const prefix of result) {
      for (const value of pool) next.push([...prefix, value])
    }
    result = next
  }
  return result
}

async function syncGroup(display = true): Promise<void> {
  const field = fieldAdapter()
  if (!field?.isOne2Many) {
    if (screen.group.parent) {
      screen.newGroup(parentContext())
      screen.group.setParent(null)
    }
    if (display) await screen.display(false)
    return
  }
  const record = props.record
  if (screen.group.parent !== record && record instanceof DataRecord &&
      !record.isLoaded(props.field.name)) {
    await record.load(props.field.name)
    if (record !== props.record || record.destroyed) return
  }
  const group = collectionGroup()
  if (!group) return
  if (screen.group !== group) screen.setGroup(group)
  group.excludeField = relationField.value ?? null
  group.readonly = isMany2Many.value ? true : parentGroupReadonly()
  screen.screenReadonly = isMany2Many.value ? true : readonly.value
  const dialogScreen = formDialog.value?.screen
  if (dialogScreen?.group === group) dialogScreen.screenReadonly = screen.screenReadonly
  screen.setDomain(field.getDomain(props.record))
  if (!initializedGroups.has(group)) {
    initializedGroups.add(group)
    const first = group.at(0)
    if (!screen.currentRecord && first) await screen.selectRecord(first)
  }
  if (display) await screen.display(false)
}

watch(
  () => [props.record, props.state.readonly, parentController.revision, parentController.displayVersion],
  () => { void syncGroup() },
  { immediate: true, flush: 'post' },
)

void screen.switchView({ display: false }).then(async () => {
  ready.value = true
  await syncGroup()
  revision.value += 1
}).catch(() => {
  ready.value = true
})

const view = computed(() => {
  void revision.value
  return ready.value ? screen.currentView : null
})
const viewController = computed(() => {
  void revision.value
  return screen.currentViewController
})
const treeController = computed(() => viewController.value instanceof TreeViewController
  ? viewController.value : undefined)
const formController = computed(() => viewController.value instanceof FormViewController
  ? viewController.value : undefined)
const treeView = computed(() => view.value?.type === 'tree' ? view.value as TreeDescriptor : null)
const formView = computed(() => view.value && (view.value.type === 'form' || view.value.type === 'list-form')
  ? view.value as FormDescriptor : null)

const position = computed(() => {
  void revision.value
  return screen.position
})
const selectedRecords = computed(() => {
  void revision.value
  return screen.selectedRecords
})
const listedRecords = computed(() => {
  void revision.value
  return screen.listedRecords
})
const remainingSlots = computed(() => {
  void revision.value
  const evaluated = props.record.exprEval(props.field.attributes.size)
  if (evaluated === null || evaluated === undefined) return Infinity
  const size = Number(evaluated)
  return Number.isFinite(size) && size >= 0 ? Math.max(0, Math.ceil(size) - currentIds().length) : Infinity
})
const sizeLimit = computed(() => remainingSlots.value === 0)
const positionLabel = computed(() => {
  const { position: current, size } = position.value
  let name = '_'
  if (current) {
    name = ` ${Array.isArray(current) ? current.join('.') : current}`
    if (selectedRecords.value.length > 1) name += `#${selectedRecords.value.length}`
  }
  return `${name} / ${humanize(size)}`
})

const first = computed(() => {
  const current = position.value.position
  return typeof current === 'number' ? current <= 1 : false
})
const last = computed(() => {
  const current = position.value.position
  return typeof current === 'number' ? current >= position.value.size : false
})
const hasSelection = computed(() => selectedRecords.value.length > 0)
const searchableRecords = computed(() => listedRecords.value.every(record => record.id >= 0))
const removable = computed(() => {
  void revision.value
  return screen.group.records.some(record => !record.deleted && !record.removed) &&
    (hasSelection.value || searchableRecords.value)
})
const restorable = computed(() => selectedRecords.value.some(record => record.deleted || record.removed))
const canSwitch = computed(() => Boolean(props.record && (position.value.position || view.value?.type === 'form') &&
  screen.numberOfViews > 1))
const canNew = computed(() => Boolean(!readonly.value && props.record && createAccess.value && !sizeLimit.value))
const canDelete = computed(() => {
  void revision.value
  return Boolean(!readonly.value && props.record && deleteAccess.value && screen.deletable && removable.value)
})
const canUndelete = computed(() => Boolean(!readonly.value && props.record && !sizeLimit.value &&
  restorable.value && position.value.position))
const canOpen = computed(() => Boolean(props.record && position.value.position && readAccess.value && hasFormMode.value))
const canPrevious = computed(() => Boolean(props.record && position.value.size && !first.value))
const canNext = computed(() => Boolean(props.record && position.value.size && !last.value))
const canLink = computed(() => readAccess.value && (isMany2Many.value || writeAccess.value))
const canAdd = computed(() => Boolean(!readonly.value && props.record && !sizeLimit.value &&
  canLink.value))
const canRemove = computed(() => Boolean(!readonly.value && props.record && canLink.value && removable.value))

const contentStyle = computed(() => {
  const height = Number(props.field.attributes.height)
  return Number.isFinite(height) && height > 0
    ? { minHeight: `${height}px`, maxHeight: `${height}px` }
    : {}
})

function sequenceField(): string | null {
  const current = screen.currentView
  if (current?.type === 'tree' && typeof current.attributes.sequence === 'string') {
    return current.attributes.sequence
  }
  return null
}

async function applySequence(): Promise<void> {
  if (isMany2Many.value && !writeAccess.value) return
  const sequence = sequenceField()
  if (sequence) await screen.group.setSequence(sequence, screen.newPosition)
}

async function validate(): Promise<boolean> {
  await parentController.commit()
  await syncGroup(false)
  return screen.validateCurrent()
}

function presentForm(target: ScreenController, options: FormWindowOptions): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false
    const finish = (result: boolean) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    formDialog.value = new FormWindowController(target, finish, {
      title: label.value,
      breadcrumb: relationBreadcrumb(props.record, props.field),
      access: (props.record.group as RelationGroup).modelAccess,
      ...options,
      onDestroy: () => finish(false),
    })
  })
}

async function presentOne2ManyForm(options: FormWindowOptions, record = screen.currentRecord): Promise<boolean> {
  if (!hasFormMode.value) return false
  const formScreen = makeScreen(['form'], screen.context, { group: screen.group })
  formScreen.order = screen.order
  formScreen.screenReadonly = screen.screenReadonly
  try {
    if (record && !await formScreen.selectRecord(record)) return false
    const saved = await presentForm(formScreen, options)
    if (saved && options.new && formScreen.currentRecord && formScreen.group === screen.group) {
      await screen.selectRecord(formScreen.currentRecord)
    }
    return saved
  } finally {
    formScreen.dispose()
    await syncGroup()
  }
}

function presentSearch(
  target: ScreenController,
  options: {
    readonly title: string
    readonly button: 'add' | 'remove' | 'delete'
    readonly searchFilter?: string
    readonly allowNew?: boolean
  },
): Promise<SearchWindowSelection | null> {
  return new Promise(resolve => {
    const finish = (result: SearchWindowSelection | null) => {
      resolve(result)
    }
    searchDialog.value = new SearchWindowController(target, finish, {
      title: options.title,
      breadcrumb: relationBreadcrumb(props.record, props.field),
      selectionMultiple: true,
      button: options.button,
      allowNew: options.allowNew,
      searchFilter: options.searchFilter,
      openForm: async () => openCreateDetached({ rec_name: entry.value }),
    })
  })
}

function makeChooserScreen(domain: Domain): ScreenController {
  const field = fieldAdapter()
  const context = field?.getSearchContext(props.record) ?? parentContext()
  return makeScreen(['tree'], context, {
    domain,
    order: field?.getSearchOrder(props.record) ?? null,
    readonly: true,
    detached: true,
  })
}

function makeRelationChooser(
  modelName: string,
  domain: Domain,
  context: RpcObject,
  searchOrder: SearchOrder | null,
): ScreenController {
  const model = new Model(modelName, props.record.model.session)
  const group = makeGroup(model, context)
  return new ScreenController(group, {
    mode: ['tree'],
    domain,
    order: searchOrder,
    readonly: true,
    search: { limit: null },
    createView: makeNestedView,
  })
}

async function openCreateDetached(defaults: RpcObject = {}): Promise<readonly [number, string] | null> {
  const field = fieldAdapter()
  const context = field ? field.getSearchContext(props.record) : parentContext()
  const createScreen = makeScreen(['form'], context, { readonly: false, detached: true })
  try {
    const saved = await presentForm(createScreen, {
      new: true,
      saveCurrent: true,
      defaults,
    })
    const record = createScreen.currentRecord
    if (!saved || !record || record.id < 0) return null
    return [record.id, await record.recName()]
  } finally {
    createScreen.dispose()
  }
}

async function addRecords(): Promise<void> {
  await syncGroup(false)
  if (!canAdd.value || popup.value) return
  popup.value = true
  const group = screen.group
  const parser = new DomainParser()
  const chooser = makeChooserScreen(addDomain())
  try {
    const result = await presentSearch(chooser, {
      title: english.gettext('%1 to add', label.value),
      button: 'add',
      searchFilter: parser.quote(entry.value),
      allowNew: canNew.value,
    })
    if (result?.length && group === collectionGroup()) {
      screen.group.load(result.map(([id]) => id), true)
      await applySequence()
      await screen.display(true)
    }
    entry.value = ''
  } finally {
    chooser.dispose()
    popup.value = false
  }
}

async function removeRecords(unlink: boolean): Promise<void> {
  const manyThreshold = isMany2Many.value ? 20 : 2
  const selected = selectedRecords.value
  const useChooser = (selected.length <= 0 || selected.length >= manyThreshold) && searchableRecords.value
  if (!useChooser) {
    await screen.remove(false, unlink, false)
    revision.value += 1
    return
  }
  if (popup.value) return
  popup.value = true
  const group = screen.group
  const chooser = makeChooserScreen(activeDomain())
  try {
    const result = await presentSearch(chooser, {
      title: unlink
        ? english.gettext('%1 to remove', label.value)
        : english.gettext('%1 to delete', label.value),
      button: unlink ? 'remove' : 'delete',
      searchFilter: '',
      allowNew: false,
    })
    if (result?.length && group === collectionGroup()) {
      const records = result.map(([id]) => screen.group.get(id)).filter((record): record is DataRecord => Boolean(record))
      await screen.remove(false, unlink, false, records)
    }
  } finally {
    chooser.dispose()
    popup.value = false
    revision.value += 1
  }
}

async function newProduct(defaults: RpcObject): Promise<void> {
  const configured = String(props.field.attributes.product || '')
    .split(',').map(name => name.trim()).filter(Boolean)
  if (!configured.length) return
  const first = await screen.newRecord(false, false)
  if (!first) return
  const defaultValues = { ...(await first.defaultGet(defaults) ?? {}) }
  const selected: Record<string, SearchWindowSelection> = {}
  const pendingFields = [...configured]
  while (pendingFields.length) {
    const name = pendingFields.pop()!
    const field = first.model.fields[name]
    const targetModel = field?.description.relation
    if (!field || !targetModel) continue
    const chooser = makeRelationChooser(
      targetModel,
      field.getDomain(first),
      field.getSearchContext(first),
      field.getSearchOrder(first),
    )
    try {
      const result = await presentSearch(chooser, {
        title: label.value,
        button: 'add',
        searchFilter: '',
        allowNew: false,
      })
      if (result?.length) selected[name] = result
    } finally {
      chooser.dispose()
    }
  }
  screen.group.remove(first, true)
  const names = Object.keys(selected)
  if (!names.length) {
    await screen.display(false)
    return
  }
  const combinations = cartesianProduct(names.map(name => selected[name]))
  for (const combination of combinations) {
    const record = await screen.newRecord(false, false)
    if (!record) continue
    const values: Record<string, unknown> = { ...defaultValues }
    for (const [index, name] of names.entries()) {
      const [id, recName] = combination[index]
      values[name] = id
      values[`${name}.rec_name`] = recName
    }
    await record.setDefault(values)
  }
  await applySequence()
  await screen.display(true)
}

async function newRecord(defaults: RpcObject = {}): Promise<void> {
  await syncGroup(false)
  if (!canNew.value || popup.value) return
  const initial = { ...defaults }
  if (hasAddRemove.value && initial.rec_name === undefined) initial.rec_name = entry.value
  if (!await validate()) return
  popup.value = true
  try {
    if (!isMany2Many.value && props.field.attributes.product) {
      await newProduct(initial)
    } else if (isMany2Many.value) {
      const context = fieldAdapter()?.getContext(props.record) ?? parentContext()
      const createScreen = makeScreen(['form'], context, { readonly: false, detached: true })
      try {
        const saved = await presentForm(createScreen, {
          new: true,
          saveCurrent: true,
          defaults: initial,
        })
        const record = createScreen.currentRecord
        if (saved && record && record.id >= 0) {
          screen.group.load([record.id], true)
          await screen.display(true)
        }
      } finally {
        createScreen.dispose()
      }
    } else if (screen.creatable) {
      await screen.newRecord(initial)
      await applySequence()
    } else {
      await presentOne2ManyForm({
        new: true,
        defaults: initial,
        many: Number.isFinite(remainingSlots.value) ? Math.max(0, remainingSlots.value - 1) : -1,
        canCreateAnother: () => canNew.value,
      })
    }
    entry.value = ''
  } finally {
    popup.value = false
    revision.value += 1
  }
}

async function editOne2Many(records: readonly DataRecord[]): Promise<void> {
  const total = records.length
  for (const [index, record] of records.entries()) {
    if (!await screen.selectRecord(record)) break
    const saved = await presentOne2ManyForm({
      title: total > 1 ? `(${index + 1}/${total})` : label.value,
    }, record)
    if (!saved) break
  }
}

async function editMany2Many(): Promise<void> {
  const current = screen.currentRecord
  if (!current) return
  const context = fieldAdapter()?.getContext(props.record) ?? parentContext()
  const editScreen = makeScreen(['form'], context, { readonly: false, detached: true })
  try {
    await editScreen.switchView({ type: 'form', display: false })
    await editScreen.load([current.id], false)
    const record = editScreen.group.get(current.id)
    if (record) await editScreen.selectRecord(record)
    const saved = await presentForm(editScreen, { saveCurrent: true })
    if (saved) {
      const added = Object.hasOwn(current.modifiedFields, 'id')
      current.cancel()
      if (added) current.modifiedFields.id = true
      await screen.display()
    }
  } finally {
    editScreen.dispose()
  }
}

async function edit(): Promise<void> {
  if (!readAccess.value || popup.value) return
  if (!await validate()) return
  const records = [...selectedRecords.value]
  if (!records.length) return
  popup.value = true
  try {
    if (isMany2Many.value) await editMany2Many()
    else await editOne2Many(records)
  } finally {
    popup.value = false
    revision.value += 1
  }
}

async function removeAction(): Promise<void> {
  await syncGroup(false)
  if (!canRemove.value) return
  await removeRecords(true)
}

async function deleteAction(): Promise<void> {
  await syncGroup(false)
  if (!canDelete.value) return
  await removeRecords(false)
}

async function undeleteAction(): Promise<void> {
  await syncGroup(false)
  if (!canUndelete.value) return
  screen.unremove()
  await screen.display(false)
  revision.value += 1
}

async function previous(): Promise<void> {
  if (await validate()) await screen.navigate('previous')
}

async function next(): Promise<void> {
  if (await validate()) await screen.navigate('next')
}

async function switchView(): Promise<void> {
  await syncGroup(false)
  await screen.switchView()
}

async function refreshCompletion(text: string): Promise<void> {
  if (!completionActive.value || text !== entry.value) return
  const epoch = ++completionEpoch
  const field = fieldAdapter()
  const model = relation.value
  if (!field || !model || !text) {
    completionEntries.value = []
    completionOpen.value = false
    return
  }
  const entries = await updateCompletion(text, props.record, field, model, createAccess.value, addDomain())
  if (epoch !== completionEpoch || text !== entry.value) return
  completionEntries.value = entries
  activeCompletionIndex.value = entries.length ? 0 : -1
  completionOpen.value = Boolean(text && (entries.length || readAccess.value || createAccess.value))
}

function scheduleCompletion(): void {
  if (!completionActive.value) return
  const text = entry.value
  window.setTimeout(() => void refreshCompletion(text), 300)
}

function onInput(event: Event): void {
  entry.value = (event.target as HTMLInputElement).value
  scheduleCompletion()
}

function closeCompletion(): void {
  completionOpen.value = false
  activeCompletionIndex.value = -1
}

async function selectCompletion(value: CompletionEntry): Promise<void> {
  closeCompletion()
  await syncGroup(false)
  if (value.id !== null) {
    screen.group.load([value.id], true)
    entry.value = ''
    await applySequence()
    await screen.display(true)
  } else {
    await newRecord(value.defaults ?? {})
  }
  revision.value += 1
}

function completionAction(action: 'search' | 'create'): void {
  closeCompletion()
  if (action === 'search') void addRecords()
  else void newRecord()
}

async function keyPress(event: KeyboardEvent): Promise<void> {
  if (event.key === 'F3' && canNew.value) {
    event.preventDefault()
    await newRecord()
  } else if (event.key === 'F2' && canAdd.value) {
    event.preventDefault()
    await addRecords()
  } else if ((event.key === 'Tab' || (!completionActive.value && event.key === 'Enter')) && entry.value) {
    await addRecords()
  }
}

async function focusEntry(): Promise<void> {
  await nextTick()
  const input = documentInput()
  input?.focus()
}

function documentInput(): HTMLInputElement | undefined {
  return root.value?.querySelector('input[type="text"]') ?? undefined
}

const root = ref<HTMLElement>()

const searchDialogKeys = new WeakMap<SearchWindowController, number>()
const formDialogKeys = new WeakMap<FormWindowController, number>()
let nextDialogKey = 0

function dialogKey<T extends object>(keys: WeakMap<T, number>, controller: T): number {
  let key = keys.get(controller)
  if (key === undefined) {
    key = ++nextDialogKey
    keys.set(controller, key)
  }
  return key
}

function searchClosed(controller: SearchWindowController): void {
  if (searchDialog.value === controller) searchDialog.value = null
}

function formClosed(controller: FormWindowController): void {
  if (formDialog.value === controller) formDialog.value = null
}

async function commit(): Promise<void> {
  await syncGroup(false)
  await screen.currentViewController?.commit?.()
}

function modified(): boolean {
  return Boolean(screen.currentViewController?.modified)
}

onBeforeUnmount(() => {
  completionEpoch += 1
  unsubscribeScreen()
  searchDialog.value?.destroy()
  formDialog.value?.destroy()
  screen.dispose()
})

defineExpose({ commit, modified, focus: focusEntry })
</script>

<template>
  <div
    ref="root"
    class="form-to-many panel panel-default"
    :class="isMany2Many ? 'form-many2many' : 'form-one2many'"
    role="group"
    :aria-labelledby="matchingTabId ?? labelId"
  >
    <div class="form-to-many__menu panel-heading">
      <div
        v-if="!matchingTabId"
        class="form-to-many__heading"
      >
        <label
          :id="labelId"
          class="form-to-many__string"
          :for="controlId"
        >{{ label }}</label>
      </div>
      <div class="form-to-many__toolbar">
        <div class="input-group input-group-sm">
          <div
            v-if="!isMany2Many"
            class="input-group-btn"
          >
            <button
              class="btn btn-default btn-sm"
              type="button"
              tabindex="-1"
              :disabled="!canSwitch"
              :aria-label="english.gettext('Switch')"
              :title="english.gettext('Switch')"
              @click="void switchView()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-switch')"
                alt=""
                aria-hidden="true"
              >
            </button>
            <button
              class="btn btn-default btn-sm"
              type="button"
              tabindex="-1"
              :disabled="!canPrevious"
              :aria-label="english.gettext('Previous')"
              :title="english.gettext('Previous')"
              @click="void previous()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-back')"
                alt=""
                aria-hidden="true"
              >
            </button>
            <span class="hidden-xs form-to-many__badge-wrapper">
              <span
                class="badge"
                :title="positionLabel"
              >{{ positionLabel }}</span>
            </span>
            <button
              class="btn btn-default btn-sm"
              type="button"
              tabindex="-1"
              :disabled="!canNext"
              :aria-label="english.gettext('Next')"
              :title="english.gettext('Next')"
              @click="void next()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-forward')"
                alt=""
                aria-hidden="true"
              >
            </button>
          </div>

          <input
            v-if="hasAddRemove"
            :id="controlId"
            type="text"
            class="form-control input-sm form-to-many__entry"
            :name="field.name"
            :value="entry"
            :disabled="!canAdd"
            autocomplete="off"
            role="combobox"
            :aria-labelledby="matchingTabId"
            :aria-expanded="completionActive ? completionOpen : undefined"
            @input="onInput"
            @keydown="void keyPress($event)"
          >
          <div
            v-if="hasAddRemove"
            class="input-group-btn"
          >
            <button
              class="btn btn-default btn-sm form-to-many__add"
              type="button"
              tabindex="-1"
              :disabled="!canAdd"
              :aria-label="english.gettext('Add')"
              :title="english.gettext('Add')"
              @click="void addRecords()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-add')"
                alt=""
                aria-hidden="true"
              >
            </button>
            <button
              class="btn btn-default btn-sm form-to-many__remove"
              type="button"
              tabindex="-1"
              :disabled="!canRemove"
              :aria-label="english.gettext('Remove')"
              :title="english.gettext('Remove')"
              @click="void removeAction()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-remove')"
                alt=""
                aria-hidden="true"
              >
            </button>
          </div>

          <div
            v-if="isMany2Many"
            class="input-group-btn"
          >
            <span class="hidden-xs form-to-many__badge-wrapper">
              <span
                class="badge"
                :title="positionLabel"
              >{{ positionLabel }}</span>
            </span>
            <button
              class="btn btn-default btn-sm form-to-many__restore"
              type="button"
              tabindex="-1"
              :disabled="!canUndelete"
              :aria-label="english.gettext('Restore')"
              :title="english.gettext('Restore')"
              @click="void undeleteAction()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-undo')"
                alt=""
                aria-hidden="true"
              >
            </button>
          </div>
          <div
            v-else
            class="input-group-btn"
          >
            <button
              class="btn btn-default btn-sm form-to-many__new"
              type="button"
              tabindex="-1"
              :disabled="!canNew"
              :aria-label="english.gettext('New')"
              :title="english.gettext('New')"
              @click="void newRecord()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-create')"
                alt=""
                aria-hidden="true"
              >
            </button>
            <button
              class="btn btn-default btn-sm form-to-many__open"
              type="button"
              tabindex="-1"
              :disabled="!canOpen"
              :aria-label="english.gettext('Open')"
              :title="english.gettext('Open')"
              @click="void edit()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-open')"
                alt=""
                aria-hidden="true"
              >
            </button>
            <button
              class="btn btn-default btn-sm form-to-many__delete"
              type="button"
              tabindex="-1"
              :disabled="!canDelete"
              :aria-label="english.gettext('Delete')"
              :title="english.gettext('Delete')"
              @click="void deleteAction()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-delete')"
                alt=""
                aria-hidden="true"
              >
            </button>
            <button
              class="btn btn-default btn-sm form-to-many__undelete"
              type="button"
              tabindex="-1"
              :disabled="!canUndelete"
              :aria-label="english.gettext('Undelete')"
              :title="english.gettext('Undelete')"
              @click="void undeleteAction()"
            >
              <img
                class="icon"
                :src="iconUrl('tryton-undo')"
                alt=""
                aria-hidden="true"
              >
            </button>
          </div>
        </div>
        <ul
          v-if="completionActive && completionOpen"
          class="dropdown-menu dropdown-completion form-to-many__completion"
          role="listbox"
        >
          <li
            v-for="(completion, index) in completionEntries"
            :key="completion.id ?? `create-${index}`"
            class="completion"
          >
            <a
              href="#"
              role="option"
              :aria-selected="activeCompletionIndex === index"
              @click.prevent="void selectCompletion(completion)"
              @focus="activeCompletionIndex = index"
            >{{ removeNewline(completion.name ?? completion.rec_name) }}</a>
          </li>
          <li
            v-if="readAccess || createAccess"
            class="dropdown-header dropdown-action"
          >
            <ul class="list-unstyled">
              <li
                v-if="readAccess"
                class="action action-search"
              >
                <a
                  href="#"
                  @click.prevent="completionAction('search')"
                >{{ english.gettext('Search...') }}</a>
              </li>
              <li
                v-if="createAccess"
                class="action action-create"
              >
                <a
                  href="#"
                  @click.prevent="completionAction('create')"
                >{{ english.gettext('Create...') }}</a>
              </li>
            </ul>
          </li>
        </ul>
      </div>
    </div>

    <div
      class="form-to-many__content panel-body"
      :style="contentStyle"
    >
      <SaoTree
        v-if="treeView"
        :key="`tree-${treeView.id}`"
        :view="treeView"
        :screen="screen"
        :controller="treeController"
      />
      <SaoForm
        v-else-if="formView"
        :key="`${formView.type}-${formView.id}`"
        :view="formView"
        :screen="screen"
        :controller="formController"
        :widgets="widgets"
        :ports="ports"
      />
    </div>

    <SearchDialog
      v-if="searchDialog"
      :key="dialogKey(searchDialogKeys, searchDialog)"
      :controller="searchDialog"
      :can-create="createAccess"
      @closed="searchClosed"
    />
    <FormDialog
      v-if="formDialog"
      :key="dialogKey(formDialogKeys, formDialog)"
      :controller="formDialog"
      :widgets="widgets"
      :form-ports="ports"
      @closed="formClosed"
    />
  </div>
</template>

<style scoped>
.form-to-many {
  min-width: 20rem;
  margin-block: 1rem;
}

.form-to-many__menu {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  padding-block-end: 0.5rem;
}

.form-to-many__string {
  margin: 0;
}

.form-to-many__toolbar {
  margin-inline-start: auto;
  min-width: 0;
  position: relative;
}

.form-to-many__badge-wrapper {
  align-self: center;
  padding-inline: 0.25rem;
  color: var(--sao-muted);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: default;
  pointer-events: none;
}

.form-to-many__content {
  overflow: auto;
}

.form-to-many__content > :deep(.tree-container > .treeview) {
  border: 0;
  border-block: 1px solid var(--sao-border-strong);
  border-radius: 0;
}

.form-to-many__content > :deep(.tree-container > .treeview thead th) {
  border-block-end-color: var(--sao-border-strong);
  background: var(--sao-menu-surface);
}

.form-to-many__content > :deep(.tree-container > .treeview :is(tbody, tfoot):last-child > tr:last-child > :is(th, td)) {
  border-block-end: 0;
}

.form-to-many__completion {
  display: block;
  position: absolute;
  right: 0;
  z-index: 20;
}

.icon {
  height: 1em;
  width: 1em;
}
</style>
