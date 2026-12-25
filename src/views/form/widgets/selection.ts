/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Selection loading ported from Tryton's sao/src/common.js selection_mixin.
import { ref, watchEffect } from 'vue'
import type { Ref } from 'vue'
import type { DataRecordLike, FieldAdapter } from '../../../data/types'
import { evaluateDomain } from '../../../domain'
import type { Domain } from '../../../domain'
import { stringifyRpc } from '../../../protocol/codec'
import type { RpcObject, RpcValue } from '../../../protocol/codec'
import type { FormField } from '../../schema'

export interface SelectionOption {
  readonly value: unknown
  readonly label: string
  readonly disabled?: boolean
}

export type SelectionEntry = readonly [value: unknown, label: unknown]
type ChangeArgsRecord = { getOnChangeArgs?(names: readonly string[]): RpcObject }
type RevisionSource = { readonly revision: number; readonly displayVersion: number }

interface SelectionSourceProps {
  readonly field: FormField
  readonly record: DataRecordLike
}

export function selectionKey(value: unknown): string {
  return JSON.stringify(value ?? null)
}

function asEntries(value: unknown): SelectionEntry[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is SelectionEntry => Array.isArray(entry) && entry.length >= 2)
    : []
}

function materialize(entries: SelectionEntry[], inactive?: SelectionEntry): SelectionOption[] {
  const result: SelectionOption[] = entries.map(([value, label]) => ({ value, label: String(label) }))
  if (inactive && !result.some(option => option.value === inactive[0])) {
    result.push({ value: inactive[0], label: String(inactive[1]), disabled: true })
  }
  return result
}

export function useSelectionOptions(
  props: SelectionSourceProps,
  adapter: Readonly<Ref<FieldAdapter | undefined>>,
  controller: RevisionSource,
  { nullable = true }: { readonly nullable?: boolean } = {},
) {
  const options = ref<SelectionOption[]>([])
  const helps = ref<Record<string, unknown>>({})
  const selectionCache = new Map<string, Promise<readonly [SelectionEntry[], Record<string, unknown>]>>()
  const domainCache = new Map<string, Promise<readonly [SelectionEntry[], Record<string, unknown>]>>()
  let loadEpoch = 0

  function sortEnabled(): boolean {
    const sort = props.field.attributes.sort
    return sort === undefined || Boolean(sort)
  }

  function prepareStatic(entries: SelectionEntry[]): SelectionEntry[] {
    const prepared = entries.slice()
    if (sortEnabled()) prepared.sort((a, b) => String(a[1]).localeCompare(String(b[1])))
    return prepared
  }

  function filterByDomain(entries: SelectionEntry[]): SelectionEntry[] {
    const currentField = adapter.value
    if (!currentField) return entries
    const domain = currentField.getDomain(props.record) as Domain
    if (!domain.length) return entries
    return entries.filter(entry => Boolean(evaluateDomain(domain, { [props.field.name]: entry[0] })))
  }

  function changeArguments(): RpcObject {
    const names = Array.isArray(props.field.attributes.selection_change_with)
      ? props.field.attributes.selection_change_with as readonly string[]
      : []
    if (!names.length) return {}
    const record = props.record as ChangeArgsRecord
    const values = { ...(record.getOnChangeArgs?.(names) ?? {}) }
    delete values.id
    return values
  }

  async function dynamicSelection(method: string): Promise<readonly [SelectionEntry[], Record<string, unknown>]> {
    const values = changeArguments()
    const key = stringifyRpc(values)
    const cached = selectionCache.get(key)
    if (cached) return cached
    const changeWith = Array.isArray(props.field.attributes.selection_change_with)
      ? props.field.attributes.selection_change_with as readonly string[]
      : []
    const pending = (async (): Promise<readonly [SelectionEntry[], Record<string, unknown>]> => {
      const result = await props.record.model.session.call({
        method: `model.${props.record.model.name}.${method}`,
        params: changeWith.length ? [values as RpcValue] : [],
        context: {},
        processException: false,
      }).catch(() => [])
      const entries = asEntries(result)
      const help = typeof props.field.attributes.help_selection === 'object' && props.field.attributes.help_selection !== null
        ? props.field.attributes.help_selection as Record<string, unknown>
        : {}
      return [prepareStatic(entries), help]
    })()
    selectionCache.set(key, pending)
    try {
      return await pending
    } catch {
      selectionCache.delete(key)
      return [[], {}]
    }
  }

  async function relationSelection(relation: string): Promise<readonly [SelectionEntry[], Record<string, unknown>]> {
    const currentField = adapter.value
    if (!currentField) return [[], {}]
    const domain = currentField.getDomain(props.record)
    const context = currentField.getContext(props.record)
    const cacheKey = stringifyRpc([domain as RpcValue, context, nullable])
    const cached = domainCache.get(cacheKey)
    if (cached) return cached
    const helpField = typeof props.field.attributes.help_field === 'string' ? props.field.attributes.help_field : undefined
    const fields = helpField ? ['rec_name', helpField] : ['rec_name']
    const pending = (async (): Promise<readonly [SelectionEntry[], Record<string, unknown>]> => {
      const result = await props.record.model.session.call({
        method: `model.${relation}.search_read`,
        params: [domain as unknown as RpcValue, 0, null, null, fields as unknown as RpcValue],
        context,
        processException: false,
      }).catch(() => [])
      const rows = Array.isArray(result) ? result as Record<string, unknown>[] : []
      const entries: SelectionEntry[] = rows.map(row => [row.id, row.rec_name])
      if (nullable) entries.push([null, ''])
      const help: Record<string, unknown> = {}
      if (helpField) {
        for (const row of rows) help[String(row.id)] = row[helpField]
      }
      return [entries, help]
    })()
    domainCache.set(cacheKey, pending)
    try {
      return await pending
    } catch {
      domainCache.delete(cacheKey)
      return [nullable ? [[null, ''] as SelectionEntry] : [], {}]
    }
  }

  async function inactiveSelection(value: unknown): Promise<SelectionEntry | undefined> {
    const relation = props.field.attributes.relation
    if (value === null || value === undefined) return nullable ? [null, ''] : undefined
    if (typeof relation !== 'string' || !relation) return undefined
    const result = await props.record.model.session.call({
      method: `model.${relation}.read`,
      params: [[value as RpcValue], ['rec_name'] as unknown as RpcValue],
      context: props.record.getContext(),
      processException: false,
    }).catch(() => undefined)
    const row = Array.isArray(result) ? result[0] : undefined
    return row && typeof row === 'object'
      ? [(row as Record<string, unknown>).id, (row as Record<string, unknown>).rec_name]
      : undefined
  }

  watchEffect(() => {
    void controller.revision
    void controller.displayVersion
    const epoch = ++loadEpoch
    const load = async () => {
      const selection = props.field.attributes.selection
      const relation = props.field.attributes.relation
      let entries: SelectionEntry[]
      let help: Record<string, unknown>
      if (typeof relation === 'string' && relation) {
        [entries, help] = await relationSelection(relation)
      } else if (typeof selection === 'string' && selection) {
        [entries, help] = await dynamicSelection(selection)
        entries = filterByDomain(entries)
      } else {
        entries = filterByDomain(prepareStatic(asEntries(selection)))
        help = typeof props.field.attributes.help_selection === 'object' && props.field.attributes.help_selection !== null
          ? props.field.attributes.help_selection as Record<string, unknown>
          : {}
      }

      const currentField = adapter.value
      const current = currentField?.get(props.record)
      const inactive = !Array.isArray(current) && current !== undefined && !entries.some(entry => entry[0] === current)
        ? await inactiveSelection(current)
        : undefined
      if (epoch !== loadEpoch) return
      helps.value = help
      options.value = materialize(entries, inactive)
    }
    void load()
  })

  return { options, helps }
}
