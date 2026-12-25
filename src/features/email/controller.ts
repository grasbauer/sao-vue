/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Framework-free email composition controller ported from sao/src/window.js.
import { readFileData } from '../../core/files'
import type { DataSession } from '../../data'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import { sanitizeHtml } from '../../security/html-sanitizer'
import { normalizeRichText } from '../../views/form/widgets/richtext'
import { InfoBar } from '../../window/InfoBar'

export interface EmailComposeRecord {
  readonly id: number
  readonly model: {
    readonly name: string
    readonly session: DataSession
  }
  getContext(local?: boolean): RpcObject
}

export interface EmailPrintAction {
  readonly id: number
  readonly name?: string
  readonly type?: string
  readonly report_name?: string
  readonly [key: string]: unknown
}

export interface EmailAttachmentChoice {
  readonly id: number
  readonly name: string
}

export interface EmailCompletion {
  readonly score: number
  readonly label: string
  readonly value: string
}

export interface EmailControllerOptions {
  readonly locale?: Locale
  readonly completionLimit?: number
  readonly rtl?: boolean
  readonly readFile?: (file: File) => Promise<Uint8Array | string>
  readonly warning?: (message: string, title: string) => void | Promise<void>
  readonly error?: (error: unknown) => void | Promise<void>
  readonly onClose?: () => void
  readonly focusOnClose?: () => HTMLElement | null | undefined
}

function strings(value: unknown): readonly string[] {
  if (Array.isArray(value)) return value.map(String)
  return typeof value === 'string' && value ? [value] : []
}

function normalizeBody(body: string, rtl: boolean): string {
  return typeof document === 'undefined' ? body : normalizeRichText(body, rtl)
}

function asObject(value: RpcValue): Record<string, RpcValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, RpcValue>
    : {}
}

let nextEmailComposeId = 0

export class EmailComposeController {
  readonly instanceId = nextEmailComposeId++
  readonly infoBar = new InfoBar()
  readonly locale: Locale
  readonly reports: readonly EmailPrintAction[]
  readonly selectedReports = new Set<number>()
  readonly selectedAttachments = new Set<number>()
  readonly files: File[] = []
  attachments: EmailAttachmentChoice[] = []
  to = ''
  cc = ''
  bcc = ''
  subject = ''
  body = ''
  opened = false
  closed = false
  busy = false
  readonly #listeners = new Set<() => void>()

  constructor(
    readonly title: string,
    readonly record: EmailComposeRecord,
    reports: readonly EmailPrintAction[] = [],
    readonly template: number | undefined = undefined,
    readonly options: EmailControllerOptions = {},
  ) {
    this.locale = options.locale ?? english
    this.reports = reports.filter(report => report.type === 'ir.action.report' || report.report_name)
  }

  get heading(): string {
    return this.locale.gettext('Email %1', this.title)
  }

  get session(): DataSession {
    return this.record.model.session
  }

  get context(): RpcObject {
    return this.record.getContext()
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  changed(): void {
    for (const listener of this.#listeners) listener()
  }

  #finishClose(): void {
    if (this.closed) return
    this.closed = true
    this.changed()
    this.options.onClose?.()
  }

  close(): void {
    if (this.busy) return
    this.#finishClose()
  }

  async open(): Promise<void> {
    if (this.opened) return
    this.opened = true
    this.changed()
    await Promise.all([
      this.loadAttachments(),
      this.fillWith(this.template),
    ])
  }

  async loadAttachments(): Promise<void> {
    try {
      const result = await this.session.call({
        method: 'model.ir.attachment.search_read',
        params: [
          [
            ['resource', '=', `${this.record.model.name},${this.record.id}`],
            ['OR', ['data', '!=', null], ['file_id', '!=', null]],
          ] as unknown as RpcValue,
          0,
          null,
          null,
          ['rec_name'],
        ],
        context: this.context,
      })
      this.attachments = (Array.isArray(result) ? result : []).flatMap(row => {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) return []
        const value = row as Record<string, RpcValue>
        return typeof value.id === 'number'
          ? [{ id: value.id, name: String(value.rec_name ?? value.name ?? value.id) }]
          : []
      })
    } catch (error) {
      this.infoBar.add(this.locale.gettext('Could not fetch attachments.'), 'danger')
      await this.options.error?.(error)
    } finally {
      this.changed()
    }
  }

  async fillWith(template: number | undefined): Promise<void> {
    try {
      const result = await this.session.call(template
        ? {
            method: 'model.ir.email.template.get',
            params: [template, this.record.id],
            context: this.context,
          }
        : {
            method: 'model.ir.email.template.get_default',
            params: [this.record.model.name, this.record.id],
            context: this.context,
          })
      const values = asObject(result)
      this.to = strings(values.to).join(', ')
      this.cc = strings(values.cc).join(', ')
      this.bcc = strings(values.bcc).join(', ')
      this.subject = typeof values.subject === 'string' ? values.subject : ''
      this.body = sanitizeHtml(typeof values.body === 'string' ? values.body : '')
      const reports = new Set((Array.isArray(values.reports) ? values.reports : [])
        .filter((id): id is number => typeof id === 'number'))
      this.selectedReports.clear()
      for (const report of this.reports) {
        if (reports.has(report.id)) this.selectedReports.add(report.id)
      }
    } catch (error) {
      this.infoBar.add(this.locale.gettext('Could not load the email template.'), 'danger')
      await this.options.error?.(error)
    } finally {
      this.changed()
    }
  }

  setField(field: 'to' | 'cc' | 'bcc' | 'subject' | 'body', value: string): void {
    this[field] = value
    this.changed()
  }

  toggleReport(id: number, selected?: boolean): void {
    const enabled = selected ?? !this.selectedReports.has(id)
    if (enabled) this.selectedReports.add(id)
    else this.selectedReports.delete(id)
    this.changed()
  }

  toggleAttachment(id: number, selected?: boolean): void {
    const enabled = selected ?? !this.selectedAttachments.has(id)
    if (enabled) this.selectedAttachments.add(id)
    else this.selectedAttachments.delete(id)
    this.changed()
  }

  addFile(file: File | undefined): void {
    if (!file) return
    this.files.push(file)
    this.changed()
  }

  replaceFile(index: number, file: File | undefined): void {
    if (!file || index < 0 || index >= this.files.length) return
    this.files[index] = file
    this.changed()
  }

  removeFile(index: number): void {
    if (index >= 0 && index < this.files.length) this.files.splice(index, 1)
    this.changed()
  }

  async completeEmail(text: string, cursorAtEnd = true): Promise<EmailCompletion[]> {
    if (!cursorAtEnd || !text) return []
    try {
      const result = await this.session.call({
        method: 'model.ir.email.complete',
        params: [text, this.options.completionLimit ?? 1000],
        context: {},
      })
      return (Array.isArray(result) ? result : []).flatMap(row => {
        if (!Array.isArray(row)) return []
        const [score, label, value] = row
        return typeof score === 'number' && typeof label === 'string' && typeof value === 'string'
          ? [{ score, label, value }]
          : []
      })
    } catch (error) {
      this.infoBar.add(this.locale.gettext('Unable to complete email entry'), 'warning')
      await this.options.error?.(error)
      this.changed()
      return []
    }
  }

  async send(): Promise<number | undefined> {
    if (this.busy || this.closed) return undefined
    this.busy = true
    this.infoBar.clear()
    this.changed()
    try {
      const read = this.options.readFile ?? (file => readFileData(file))
      const to = this.to
      const cc = this.cc
      const bcc = this.bcc
      const subject = this.subject
      const body = normalizeBody(this.body, this.options.rtl ?? this.locale.direction === 'rtl')
      const reports = [...this.selectedReports].map(String)
      const attachments = [...this.selectedAttachments]
      const pendingFiles = [...this.files]
      const files = await Promise.all(pendingFiles.map(async file => [file.name, await read(file)]))
      const result = await this.session.call({
        method: 'model.ir.email.send',
        params: [
          to,
          cc,
          bcc,
          subject,
          body,
          files as RpcValue,
          [this.record.model.name, this.record.id],
          reports,
          attachments,
        ],
        context: {},
      })
      this.#finishClose()
      return typeof result === 'number' ? result : undefined
    } catch (error) {
      this.infoBar.add(this.locale.gettext('Could not send the email.'), 'danger')
      await this.options.error?.(error)
      this.changed()
      return undefined
    } finally {
      this.busy = false
      this.changed()
    }
  }
}
