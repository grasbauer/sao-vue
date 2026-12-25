/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/window.js Attachment and Note windows.
import { unwrapParenthesizedLabel } from '../../core/labels'
import { Group, Model } from '../../data'
import type { DataRecord } from '../../data'
import type { Locale } from '../../i18n/locale'
import { english } from '../../i18n/locale'
import { ScreenController } from '../../screens/controller'
import type { ModelAccessProvider } from '../../services/metadata'
import { FormWindowController } from '../../window/form'
import { createWindowScreenView } from '../../window/screen-view'
import { resourceReference } from './attachments'

export interface ResourceWindowOptions {
  readonly access?: ModelAccessProvider
  readonly locale?: Locale
  readonly onClose?: () => void
}

type ResourceCallback = () => void

function resourceTitle(record: DataRecord, label: (name: string) => string): Promise<string> {
  return record.recName().then(name => label(unwrapParenthesizedLabel(name)))
}

async function searchResourceScreen(screen: ScreenController): Promise<void> {
  await screen.search({ text: '' })
  await Promise.all(screen.group.records.map(record => record.reload()))
}

export class AttachmentWindowController extends FormWindowController {
  readonly resource: string
  completion: Promise<void> | null = null
  #openPromise: Promise<void> | null = null

  constructor(
    record: DataRecord,
    attachmentCallback?: ResourceCallback,
    options: ResourceWindowOptions = {},
  ) {
    const locale = options.locale ?? english
    const resource = resourceReference(record)
    const model = new Model('ir.attachment', record.model.session)
    const group = new Group(model, {
      context: { ...record.getContext() },
      ...(options.access ? { modelAccess: options.access } : {}),
    })
    const write = options.access?.get(record.model.name)?.write === true
    const screen = new ScreenController(group, {
      domain: [['resource', '=', resource]],
      mode: ['tree', 'form'],
      readonly: !write,
      createView: createWindowScreenView,
    })
    super(screen, result => {
      this.completion = (async () => {
        try {
          if (result) await this.screen.saveCurrent()
        } finally {
          attachmentCallback?.()
        }
      })()
    }, {
      viewType: 'tree',
      title: resourceTitle(record, name => locale.gettext('Attachments (%1)', name)),
      ...(options.access ? { access: options.access } : {}),
      locale,
      ...(options.onClose ? { onDestroy: options.onClose } : {}),
    })
    this.resource = resource
  }

  override async open(): Promise<void> {
    this.#openPromise ??= super.open().then(() => searchResourceScreen(this.screen))
    return this.#openPromise
  }

  async addData(data: Uint8Array | string, filename: string): Promise<void> {
    await this.open()
    const record = await this.screen.newRecord()
    if (!record) return
    const dataField = record.model.fields.data
    const filenameField = typeof dataField?.description.filename === 'string'
      ? dataField.description.filename
      : 'name'
    await record.fieldSetClient(filenameField, filename)
    await record.fieldSetClient('data', data)
    await this.screen.display()
  }

  async addUri(uri: string): Promise<void> {
    await this.open()
    await this.screen.selectRecord(null)
    await this.screen.switchView({ type: 'form' })
    const record = await this.screen.newRecord()
    if (!record) return
    await record.fieldSetClient('link', uri)
    await record.fieldSetClient('type', 'link')
    await this.screen.display()
  }

  async addText(text: string): Promise<void> {
    await this.open()
    await this.screen.selectRecord(null)
    await this.screen.switchView({ type: 'form' })
    const record = await this.screen.newRecord()
    if (!record) return
    await record.fieldSetClient('description', text)
    await this.screen.display()
  }
}

export class NoteWindowController extends FormWindowController {
  readonly resource: string
  completion: Promise<void> | null = null
  #openPromise: Promise<void> | null = null

  constructor(
    record: DataRecord,
    noteCallback?: ResourceCallback,
    options: ResourceWindowOptions = {},
  ) {
    const locale = options.locale ?? english
    const resource = resourceReference(record)
    const model = new Model('ir.note', record.model.session)
    const group = new Group(model, {
      context: { ...record.getContext() },
      ...(options.access ? { modelAccess: options.access } : {}),
    })
    const screen = new ScreenController(group, {
      domain: [['resource', '=', resource]],
      mode: ['tree', 'form'],
      createView: createWindowScreenView,
    })
    super(screen, result => {
      this.completion = (async () => {
        try {
          if (result) await this.markReadAndSave()
        } finally {
          noteCallback?.()
        }
      })()
    }, {
      viewType: 'tree',
      title: resourceTitle(record, name => locale.gettext('Notes (%1)', name)),
      ...(options.access ? { access: options.access } : {}),
      locale,
      ...(options.onClose ? { onDestroy: options.onClose } : {}),
    })
    this.resource = resource
  }

  override async open(): Promise<void> {
    this.#openPromise ??= super.open().then(() => searchResourceScreen(this.screen))
    return this.#openPromise
  }

  async markReadAndSave(): Promise<boolean> {
    for (const record of this.screen.group) {
      if ((record.getLoaded() || record.id < 0) && !record.modifiedFields.unread) {
        await record.fieldSetClient('unread', false)
      }
    }
    return this.screen.saveCurrent()
  }
}
