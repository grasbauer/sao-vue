/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { reactive, watch } from 'vue'
import type { Ref } from 'vue'
import type { DataRecordLike, FieldAdapter } from '../../../data/types'
import type { FormField } from '../../schema'
import type { FieldWidgetState } from '../state'

export interface ScalarWidgetProps {
  readonly field: FormField
  readonly record: DataRecordLike
  readonly state: FieldWidgetState
  readonly labelId?: string
  readonly controlId?: string
  readonly accesskey?: string
}

export function scalarField(record: DataRecordLike, node: FormField): FieldAdapter | undefined {
  return Object.hasOwn(record.model.fields, node.name)
    ? record.model.fields[node.name]
    : undefined
}

export function relationBreadcrumb(record: DataRecordLike, field: FormField): readonly string[] {
  const name = record.values.rec_name
  if (typeof name !== 'string' || !name.trim()) return []
  const label = field.attributes.string || scalarField(record, field)?.description.string
  return typeof label === 'string' && label ? [name, label] : [name]
}

export function useSyncedDraft(source: Ref<string>): { value: string } {
  const draft = reactive({ value: source.value })
  watch(source, value => {
    if (draft.value !== value) draft.value = value
  })
  return draft
}

export function bc47(language: unknown): string {
  return typeof language === 'string' && language ? language.replaceAll('_', '-') : 'en'
}

export function recordLanguage(record: DataRecordLike): string {
  return bc47(record.getContext().language)
}

export function evalNumberAttribute(record: DataRecordLike, value: unknown): number | null {
  const evaluated = record.exprEval(value)
  const number = Number(evaluated)
  return Number.isFinite(number) && number > 0 ? number : null
}

export function normalizeNewlines(content: string): string {
  return content.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function temporalCanonical(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'object' && 'kind' in value && 'valueOf' in value) {
    return `${String((value as { kind: unknown }).kind)}:${String((value as { valueOf(): unknown }).valueOf())}`
  }
  return JSON.stringify(value) ?? String(value)
}
