/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/model.js and sao/src/common.js; see COPYRIGHT and LICENSE.
import type { Domain } from '../domain'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcTransport } from '../protocol/transport'
import type { ModelAccessProvider } from '../services/metadata'
import type { Model } from './model'

export interface DataSession extends RpcTransport {
  readonly context: RpcObject
  readonly locale?: RpcObject
  readonly database?: string
  notificationFields?(model: string): readonly string[] | Promise<readonly string[]>
  // Returns a shared model instance so related groups reuse field metadata.
  getModel?(name: string): Model
}

export interface DataConfig {
  readonly limit: number
  readonly displaySize: number
}

export const DEFAULT_DATA_CONFIG: DataConfig = {
  limit: 1000,
  displaySize: 20,
}

export type FieldType =
  | 'char'
  | 'selection'
  | 'multiselection'
  | 'datetime'
  | 'timestamp'
  | 'date'
  | 'time'
  | 'timedelta'
  | 'float'
  | 'numeric'
  | 'integer'
  | 'boolean'
  | 'many2one'
  | 'one2one'
  | 'one2many'
  | 'many2many'
  | 'reference'
  | 'binary'
  | 'dict'
  | (string & {})

export interface FieldViewDescription {
  fields?: Record<string, FieldDescription>
  [key: string]: unknown
}

export interface FieldDescription {
  name: string
  type: FieldType
  loading?: 'eager' | 'lazy'
  readonly?: boolean
  required?: boolean
  invisible?: boolean
  relation?: string
  relation_field?: string
  context?: string | RpcObject
  search_context?: string | RpcObject
  search_order?: string | SearchOrder | null
  domain?: string | Domain
  states?: string | Record<string, unknown>
  visible?: boolean
  views?: Record<string, FieldViewDescription>
  on_change?: readonly string[]
  on_change_with?: readonly string[]
  autocomplete?: readonly string[]
  [key: string]: unknown
}

export type SearchOrderItem = readonly [field: string, direction: string | null | undefined]
export type SearchOrder = readonly SearchOrderItem[]

export interface SearchOptions {
  readonly offset?: number | null
  readonly limit?: number | null
  readonly order?: SearchOrder | null
  readonly context?: RpcObject
}

export interface RecordReadRow {
  readonly id: number
  readonly _timestamp?: string | null
  readonly _write?: boolean
  readonly _delete?: boolean
  readonly rec_name?: string
  readonly [field: string]: unknown
}

export type RecordPathSegment = readonly [childName: string, id: number]

export interface GroupScreenObserver {
  readonly attributes?: {
    readonly domain?: Domain
  }
  recordModified?(): void
  recordNotify?(notifications: RpcValue): void
  display?(): void | Promise<void>
}

export interface GroupOptions {
  readonly context?: RpcObject
  readonly records?: readonly DataRecordLike[]
  readonly modelAccess?: ModelAccessProvider
  readonly config?: Partial<DataConfig>
}

export interface DataRecordLike {
  id: number
  readonly model: ModelLike
  group: GroupLike
  readonly values: Record<string, unknown>
  readonly loaded: Record<string, boolean>
  readonly modifiedFields: Record<string, boolean>
  readonly stateAttrs: Record<string, Record<string, unknown>>
  readonly destroyed: boolean
  readonly readonly: boolean
  readonly modified: boolean
  getContext(local?: boolean): RpcObject
  getEval(): Record<string, unknown>
  getOnChangeValue(skip?: readonly string[]): Record<string, unknown>
  exprEval(expr: unknown): unknown
  fieldChanged(name: string, after?: () => void | Promise<void>): void | Promise<void>
  setModified(field?: string): void | Promise<void>
  validate(fieldNames?: readonly string[] | null, softvalidation?: boolean, preValidate?: Domain): boolean
  destroy(): void
}

export interface GroupLike {
  readonly model: ModelLike
  readonly parent: DataRecordLike | null
  readonly parentName: string
  readonly childName: string
  readonly readonly: boolean
  readonly context: RpcObject
  readonly localContext: RpcObject
  readonly domain: Domain
  domain4Inversion(): Domain
  recordModified(): void | Promise<void>
}

export interface ModelLike {
  readonly name: string
  readonly session: DataSession
  readonly fields: Record<string, FieldAdapter>
}

export interface FieldAdapter {
  readonly name: string
  readonly description: FieldDescription
  readonly views: Set<unknown>
  readonly isOne2Many: boolean
  readonly isMany2Many: boolean
  readonly isMany2One: boolean
  readonly isReference: boolean
  readonly isSelection: boolean
  readonly isBinary: boolean
  get(record: DataRecordLike): unknown
  set(record: DataRecordLike, value: unknown, defaults?: boolean, preloaded?: unknown): void | Promise<void>
  getClient(record: DataRecordLike): unknown
  setClient(record: DataRecordLike, value: unknown, forceChange?: boolean): void | Promise<void>
  setDefault(record: DataRecordLike, value: unknown): void | Promise<void>
  setOnChange(record: DataRecordLike, value: unknown): void | Promise<void>
  changed(record: DataRecordLike, after?: () => void | Promise<void>): void | Promise<void>
  getEval(record: DataRecordLike): unknown
  getOnChangeValue(record: DataRecordLike): unknown
  getTimestamp(record: DataRecordLike): Record<string, string | null>
  getSize?(record: DataRecordLike): number | null
  getData?(record: DataRecordLike): unknown | Promise<unknown>
  getContext(record: DataRecordLike, recordContext?: RpcObject, local?: boolean): RpcObject
  getSearchContext(record: DataRecordLike): RpcObject
  getSearchOrder(record: DataRecordLike): SearchOrder | null
  getDomains(record: DataRecordLike, preValidate?: Domain): [Domain, Domain]
  getDomain(record: DataRecordLike): Domain
  validationDomains(record: DataRecordLike, preValidate?: Domain): Domain
  setState(record: DataRecordLike, states?: readonly string[]): void
  getStateAttrs(record: DataRecordLike): Record<string, unknown>
  checkRequired(record: DataRecordLike): boolean
  validate(record: DataRecordLike, softvalidation?: boolean, preValidate?: Domain): boolean
}

export type FieldFactory = (description: FieldDescription) => FieldAdapter
