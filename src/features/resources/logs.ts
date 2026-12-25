/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Record log window ported from Tryton's sao/src/window.js Sao.Window.Log.
import { unwrapParenthesizedLabel } from '../../core/labels'
import { formatDateTime } from '../../core/values/temporal-format'
import { Group, Model } from '../../data'
import type { DataRecord } from '../../data'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import { ScreenController } from '../../screens/controller'
import type { ModelAccessProvider } from '../../services/metadata'
import { FormWindowController } from '../../window/form'
import { createWindowScreenView } from '../../window/screen-view'
import { normalizeDateTime } from './revision'
import { resourceReference } from './attachments'

export interface RecordLogInfo {
  readonly model: string
  readonly id: number
  readonly module?: string
  readonly xmlId?: string
  readonly createdBy: string
  readonly createdAt: string
  readonly modifiedBy: string
  readonly modifiedAt: string
}

export interface RecordLogControllerOptions {
  readonly datePattern?: string
  readonly locale?: Locale
  readonly access?: ModelAccessProvider
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function recName(value: unknown): string {
  if (typeof value === 'string') return value
  const related = object(value)
  return typeof related.rec_name === 'string' ? related.rec_name : ''
}

function dateTime(value: unknown, datePattern: string, locale: string): string {
  const parsed = normalizeDateTime(value)
  return parsed ? formatDateTime(`${datePattern} %H:%M:%S`, parsed, locale) : ''
}

export async function fetchRecordLog(
  record: DataRecord,
  { datePattern = '%x', locale = 'en' }: { datePattern?: string; locale?: string } = {},
): Promise<RecordLogInfo> {
  const rows = await record.model.execute('read', [[record.id], [
    'create_uid.rec_name', 'create_date', 'write_uid.rec_name', 'write_date', 'xml_id',
  ]], record.getContext())
  const row = object(Array.isArray(rows) ? rows[0] : undefined)
  const xmlId = typeof row.xml_id === 'string' ? row.xml_id : ''
  const [module, xmlName] = xmlId.split('.', 2)
  return {
    model: record.model.name,
    id: record.id,
    ...(xmlId && module ? { module } : {}),
    ...(xmlId && xmlName ? { xmlId: xmlName } : {}),
    createdBy: recName(row['create_uid.']),
    createdAt: dateTime(row.create_date, datePattern, locale),
    modifiedBy: recName(row['write_uid.']),
    modifiedAt: dateTime(row.write_date, datePattern, locale),
  }
}

export class RecordLogController extends FormWindowController {
  info: RecordLogInfo | null = null
  error = ''
  readonly resource: string
  #openPromise: Promise<void> | null = null

  constructor(
    readonly record: DataRecord,
    private readonly logOptions: RecordLogControllerOptions = {},
  ) {
    const locale = logOptions.locale ?? english
    const resource = resourceReference(record)
    const model = new Model('ir.model.log', record.model.session)
    const group = new Group(model, {
      context: { ...record.getContext() },
      ...(logOptions.access ? { modelAccess: logOptions.access } : {}),
    })
    const screen = new ScreenController(group, {
      domain: [['resource', '=', resource]],
      mode: ['tree', 'form'],
      createView: createWindowScreenView,
    })
    super(screen, undefined, {
      viewType: 'tree',
      title: record.recName().then(name => locale.gettext('Logs (%1)', unwrapParenthesizedLabel(name))),
      ...(logOptions.access ? { access: logOptions.access } : {}),
      locale,
    })
    this.resource = resource
  }

  override async open(): Promise<void> {
    this.#openPromise ??= (async () => {
      this.error = ''
      const metadata = fetchRecordLog(this.record, {
        datePattern: this.logOptions.datePattern ?? '%x',
        locale: this.locale.language,
      }).then(info => {
        this.info = info
      }).catch(error => {
        this.error = error instanceof Error ? error.message : String(error)
      })
      try {
        await super.open()
        if (!this.destroyed) await this.screen.search({ text: '' })
      } catch {
        // Keep the record metadata usable even when the log entries can not be loaded.
      }
      await metadata
      this.notifyChanged()
    })()
    return this.#openPromise
  }
}
