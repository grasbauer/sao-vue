/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Framework-free toolbar action and email behavior ported from Tryton's sao/src/tab.js.
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { ActionDispatcher, ActionValue } from './action'

export interface ToolbarRecord {
  readonly id: number
}

export interface ToolbarModel {
  readonly name: string
  execute?(
    method: string,
    params?: readonly RpcValue[],
    context?: RpcObject,
    processException?: boolean,
  ): Promise<RpcValue>
}

export interface ToolbarScreenLike {
  readonly model: ToolbarModel
  readonly currentRecord: ToolbarRecord | null
  readonly selectedRecords: readonly ToolbarRecord[]
  readonly listedRecords?: readonly ToolbarRecord[]
  readonly selectedPaths?: RpcValue
  readonly listedPaths?: RpcValue
  readonly contextScreen?: { readonly modelName?: string; readonly model?: { readonly name: string } } | null
  readonly context_screen?: { readonly model_name?: string } | null
  readonly localContext: RpcObject
  readonly context: RpcObject
}

export interface ModelToolbars {
  action: ActionValue[]
  relate: ActionValue[]
  print: ActionValue[]
  exports: ActionValue[]
  emails: ActionValue[]
  [key: string]: unknown
}

function actions(value: unknown): ActionValue[] {
  return Array.isArray(value)
    ? value.filter((action): action is ActionValue => action !== null && typeof action === 'object' && !Array.isArray(action)) as ActionValue[]
    : []
}

export function normalizeToolbars(value: RpcValue): ModelToolbars {
  const source = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
  return {
    ...source,
    action: actions(source.action),
    relate: actions(source.relate),
    print: actions(source.print),
    exports: actions(source.exports),
    emails: actions(source.emails),
  }
}

export async function viewToolbarGet(screen: ToolbarScreenLike): Promise<ModelToolbars> {
  if (!screen.model.execute) throw new TypeError('Toolbar actions require a model execute port')
  const result = await screen.model.execute('view_toolbar_get', [], screen.context)
  return normalizeToolbars(result)
}

function modelContext(screen: ToolbarScreenLike): string | null {
  const localContextModel = screen.localContext.context_model
  return screen.contextScreen?.modelName
    ?? screen.contextScreen?.model?.name
    ?? screen.context_screen?.model_name
    ?? (typeof localContextModel === 'string' ? localContextModel : null)
}

export function toolbarActionData(screen: ToolbarScreenLike, action: ActionValue): Record<string, RpcValue> {
  const listed = action.records === 'listed'
  const records = listed
    ? screen.listedRecords ?? (screen.currentRecord ? [screen.currentRecord] : [])
    : screen.selectedRecords
  const paths = listed ? screen.listedPaths : screen.selectedPaths
  return {
    model: screen.model.name,
    model_context: modelContext(screen),
    id: screen.currentRecord?.id ?? null,
    ids: records.map(record => record.id),
    paths: paths ?? [],
  }
}

export async function executeToolbarAction(
  screen: ToolbarScreenLike,
  action: ActionValue,
  dispatcher: ActionDispatcher,
  beforeExecute?: () => void | Promise<void>,
): Promise<void> {
  await beforeExecute?.()
  await dispatcher.execute(
    { ...action },
    toolbarActionData(screen, action),
    { ...screen.localContext },
  )
}

export interface EmailRecord extends ToolbarRecord {
  recName?(): Promise<string>
  rec_name?(): Promise<string>
}

export interface RecordEmailPorts {
  readonly locale?: Locale
  prepare?(): void | Promise<void>
  selectTemplate?(
    title: string,
    templates: Readonly<Record<string, number>>,
    alwaysAsk: boolean,
  ): number | undefined | Promise<number | undefined>
  openEmail(
    title: string,
    record: EmailRecord,
    reports: readonly ActionValue[],
    template: number | undefined,
  ): void | Promise<void>
}

async function recordName(record: EmailRecord): Promise<string> {
  if (record.recName) return record.recName()
  if (record.rec_name) return record.rec_name()
  return String(record.id)
}

export async function openRecordEmail(
  screen: ToolbarScreenLike & { readonly currentRecord: EmailRecord | null },
  title: string,
  ports: RecordEmailPorts,
): Promise<boolean> {
  const locale = ports.locale ?? english
  await ports.prepare?.()
  const record = screen.currentRecord
  if (!record || record.id < 0) return false
  const toolbars = await viewToolbarGet(screen)
  const reports = toolbars.print.filter(action => action.type === 'ir.action.report')
  const templates: Record<string, number> = {}
  for (const template of toolbars.emails) {
    if (typeof template.name === 'string' && typeof template.id === 'number') templates[template.name] = template.id
  }
  const name = await recordName(record)
  let template: number | undefined
  try {
    template = await ports.selectTemplate?.(locale.gettext('Template'), templates, true)
  } catch {
    template = undefined
  }
  await ports.openEmail(`${title}: ${name}`, record, reports, template)
  return true
}
