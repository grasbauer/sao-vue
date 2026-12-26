/* global window */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Completion, chooser and reference selection helpers ported from Tryton's sao/src/common.js.
import { ref, shallowRef, watchEffect } from 'vue'
import type { Ref } from 'vue'
import { DEFAULT_DATA_CONFIG, Group, Model } from '../../../data'
import type { DataConfig, DataRecordLike, FieldAdapter } from '../../../data/types'
import { stringifyRpc } from '../../../protocol/codec'
import type { RpcObject, RpcValue } from '../../../protocol/codec'
import { english } from '../../../i18n/locale'
import type { ScreenController } from '../../../screens/controller'
import type { ScreenViewDefinition } from '../../../screens/view'
import type { ModelAccessProvider } from '../../../services/metadata'
import { FormWindowController } from '../../../window/form'
import type { FormWindowOptions } from '../../../window/form'
import { SearchWindowController } from '../../../window/search'
import type { SearchWindowOptions, SearchWindowSelection } from '../../../window/search'
import type { FormField } from '../../schema'
import type { SelectionEntry, SelectionOption } from './selection'

export interface CompletionEntry {
  readonly id: number | null
  readonly name?: unknown
  readonly rec_name?: unknown
  readonly defaults?: RpcObject | null
  readonly [key: string]: unknown
}

export interface ModelAccessLike {
  get(model: string): { readonly read: boolean; readonly create: boolean } | undefined
}

export function removeNewline(value: unknown): string {
  return String(value ?? '').replace(/[\n\r]/gm, '')
}

export function viewIdsFor(
  viewType: 'form' | 'tree',
  attributes: Readonly<Record<string, unknown>>,
): readonly (number | null)[] {
  const mode = String(attributes.mode || 'tree,form').split(',')
  const ids = String(attributes.view_ids || '').split(',').filter(Boolean)
  const index = mode.indexOf(viewType)
  const ordered = index >= 0 && index < ids.length
    ? [...ids.slice(index), ...ids.slice(0, index)]
    : []
  return ordered.map(value => {
    const id = Number(value)
    return Number.isFinite(id) ? id : null
  })
}

export function modelAccess(record: DataRecordLike): ModelAccessLike | undefined {
  return (record.group as { readonly modelAccess?: ModelAccessLike }).modelAccess
}

export function modelAccessRight(
  record: DataRecordLike,
  model: string | null | undefined,
  type: 'read' | 'create',
): boolean {
  if (!model) return true
  const provider = modelAccess(record)
  if (!provider) return true
  const access = provider.get(model)
  if (!access) return type === 'read'
  return Boolean(access[type])
}

export function createAttributeEnabled(value: unknown): boolean {
  if (value === undefined) return true
  if (typeof value === 'string') return Boolean(parseInt(value, 10))
  return Boolean(value)
}

export function completionEnabled(attributes: Readonly<Record<string, unknown>>): boolean {
  const value = attributes.completion
  return !value || String(value) === '1'
}

export async function updateCompletion(
  searchText: string,
  record: DataRecordLike,
  field: FieldAdapter,
  model: string | null,
  allowCreate: boolean,
  domain?: unknown,
): Promise<CompletionEntry[]> {
  if (!searchText || !model) return []
  const searchDomain = domain === undefined ? field.getDomain(record) : domain
  const context = field.getSearchContext(record)
  const order = field.getSearchOrder(record)
  const limit = (record.group as { readonly config?: { readonly limit: number } }).config?.limit
    ?? DEFAULT_DATA_CONFIG.limit
  try {
    const result = await new Model(model, record.model.session).execute<unknown>(
      'autocomplete',
      [searchText, searchDomain as RpcValue, limit, order as RpcValue],
      context,
    )
    if (!Array.isArray(result)) return []
    return (result as CompletionEntry[])
      .filter(value => Boolean(value.id) || allowCreate)
      .map(value => value.id === null
        ? { ...value, name: english.gettext('Create "%1"...', String(value.name ?? searchText)) }
        : value)
  } catch {
    return []
  }
}

export type RelationGroup = {
  readonly modelAccess?: ModelAccessProvider
  readonly config?: DataConfig
}

export function relationGroup(record: DataRecordLike, model: Model, context: RpcObject): Group {
  const source = record.group as RelationGroup
  return new Group(model, {
    context,
    ...(source.config ? { config: source.config } : {}),
    ...(source.modelAccess ? { modelAccess: source.modelAccess } : {}),
  })
}

export function viewsPreload(
  attributes: Readonly<Record<string, unknown>>,
): Readonly<Partial<Record<string, ScreenViewDefinition>>> | undefined {
  const views = attributes.views
  return typeof views === 'object' && views !== null
    ? views as Readonly<Partial<Record<string, ScreenViewDefinition>>>
    : undefined
}

export async function loadFormRecord(screen: ScreenController, id: number): Promise<void> {
  await screen.switchView({ type: 'form', display: false })
  await screen.load([id], false)
  const record = screen.group.get(id)
  if (record) await screen.selectRecord(record)
}

export async function recordChoice(
  record: ScreenController['currentRecord'],
): Promise<readonly [number, string] | null> {
  if (!record || record.id < 0) return null
  return [record.id, await record.recName()]
}

export function useCompletion(source: {
  readonly enabled: Readonly<Ref<boolean>>
  readonly text: Readonly<Ref<string>>
  /** Returns null when there is nothing to complete. */
  readonly search: (text: string) => Promise<CompletionEntry[]> | null
  readonly hasActions: () => boolean
}) {
  const completionOpen = ref(false)
  const completionEntries = ref<CompletionEntry[]>([])
  const activeCompletionIndex = ref(-1)
  let epoch = 0

  async function refresh(text: string): Promise<void> {
    if (!source.enabled.value || text !== source.text.value) return
    const current = ++epoch
    const pending = source.search(text)
    if (!pending) {
      completionEntries.value = []
      completionOpen.value = false
      return
    }
    const entries = await pending
    if (current !== epoch || text !== source.text.value) return
    completionEntries.value = entries
    activeCompletionIndex.value = entries.length ? 0 : -1
    completionOpen.value = Boolean(text && (entries.length || source.hasActions()))
  }

  function scheduleCompletion(): void {
    if (!source.enabled.value) return
    const text = source.text.value
    window.setTimeout(() => void refresh(text), 300)
  }

  function closeCompletion(): void {
    completionOpen.value = false
    activeCompletionIndex.value = -1
  }

  function cancelCompletion(): void {
    epoch += 1
  }

  return {
    completionOpen,
    completionEntries,
    activeCompletionIndex,
    scheduleCompletion,
    closeCompletion,
    cancelCompletion,
  }
}

export function useChooserDialogs() {
  const searchDialog = shallowRef<SearchWindowController | null>(null)
  const formDialog = shallowRef<FormWindowController | null>(null)

  function presentForm(screen: ScreenController, options: FormWindowOptions, onFinish?: () => void): Promise<boolean> {
    return new Promise(resolve => {
      let settled = false
      const finish = (result: boolean) => {
        if (settled) return
        settled = true
        onFinish?.()
        resolve(result)
      }
      formDialog.value = new FormWindowController(screen, finish, {
        ...options,
        onDestroy: () => finish(false),
      })
    })
  }

  function presentSearch(
    screen: ScreenController,
    options: SearchWindowOptions,
    onFinish?: () => void,
  ): Promise<SearchWindowSelection | null> {
    return new Promise(resolve => {
      const finish = (result: SearchWindowSelection | null) => {
        onFinish?.()
        resolve(result)
      }
      searchDialog.value = new SearchWindowController(screen, finish, options)
    })
  }

  function destroyDialogs(): void {
    searchDialog.value?.destroy()
    formDialog.value?.destroy()
  }

  return { searchDialog, formDialog, presentForm, presentSearch, destroyDialogs }
}

type ChangeArgsRecord = { getOnChangeArgs?(names: readonly string[]): RpcObject }
type RevisionSource = { readonly revision: number; readonly displayVersion: number }

function asEntries(value: unknown): SelectionEntry[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is SelectionEntry => Array.isArray(entry) && entry.length >= 2)
    : []
}

export function useReferenceSelection(
  props: { readonly field: FormField; readonly record: DataRecordLike },
  adapter: Readonly<Ref<FieldAdapter | undefined>>,
  controller: RevisionSource,
): { readonly options: Readonly<Ref<SelectionOption[]>>; readonly helps: Readonly<Ref<Record<string, unknown>>> } {
  const options = ref<SelectionOption[]>([])
  const helps = ref<Record<string, unknown>>({})
  const cache = new Map<string, Promise<readonly [SelectionEntry[], Record<string, unknown>]>>()
  let epoch = 0

  function changeArguments(): RpcObject {
    const names = Array.isArray(props.field.attributes.selection_change_with)
      ? props.field.attributes.selection_change_with as readonly string[]
      : []
    if (!names.length) return {}
    const values = { ...((props.record as ChangeArgsRecord).getOnChangeArgs?.(names) ?? {}) }
    delete values.id
    return values
  }

  async function loadSelection(): Promise<readonly [SelectionEntry[], Record<string, unknown>]> {
    const selection = props.field.attributes.selection
    if (typeof selection === 'string' && selection) {
      const values = changeArguments()
      const key = stringifyRpc(values as RpcValue)
      const cached = cache.get(key)
      if (cached) return cached
      const pending = (async (): Promise<readonly [SelectionEntry[], Record<string, unknown>]> => {
        const names = Array.isArray(props.field.attributes.selection_change_with)
          ? props.field.attributes.selection_change_with as readonly string[]
          : []
        const result = await props.record.model.session.call({
          method: `model.${props.record.model.name}.${selection}`,
          params: names.length ? [values as RpcValue] : [],
          context: {},
          processException: false,
        }).catch(() => [])
        const help = typeof props.field.attributes.help_selection === 'object'
          && props.field.attributes.help_selection !== null
          ? props.field.attributes.help_selection as Record<string, unknown>
          : {}
        return [asEntries(result), help]
      })()
      cache.set(key, pending)
      try {
        return await pending
      } catch {
        cache.delete(key)
        return [[], {}]
      }
    }
    const entries = asEntries(selection)
    const help = typeof props.field.attributes.help_selection === 'object'
      && props.field.attributes.help_selection !== null
      ? props.field.attributes.help_selection as Record<string, unknown>
      : {}
    return [entries, help]
  }

  watchEffect(() => {
    void controller.revision
    void controller.displayVersion
    const currentEpoch = ++epoch
    void (async () => {
      const field = adapter.value
      if (!field?.isReference) {
        if (currentEpoch === epoch) {
          options.value = []
          helps.value = {}
        }
        return
      }
      const loaded = await loadSelection()
      let entries = loaded[0]
      const help = loaded[1]
      const sort = props.field.attributes.sort
      if (sort === undefined || Boolean(sort)) {
        entries = entries.slice().sort((a, b) => String(a[1]).localeCompare(String(b[1])))
      }
      const referenceField = field as FieldAdapter & { getModels?(record: DataRecordLike): string[] }
      const models = typeof referenceField.getModels === 'function' ? referenceField.getModels(props.record) : []
      if (models.length) {
        const allowed = new Set(models)
        entries = entries.filter(entry => allowed.has(String(entry[0])))
      }
      if (currentEpoch !== epoch) return
      helps.value = help
      options.value = entries.map(([value, label]) => ({ value, label: String(label) }))
    })()
  })

  return { options, helps }
}
