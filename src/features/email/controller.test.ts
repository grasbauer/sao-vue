/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import type { RpcValue } from '../../protocol/codec'
import type { RpcRequest } from '../../protocol/transport'
import { EmailComposeController } from './controller'
import type { EmailComposeRecord } from './controller'

function fixture(handler?: (request: RpcRequest) => RpcValue | Promise<RpcValue>) {
  const calls: RpcRequest[] = []
  const session = {
    context: { language: 'en' },
    async call(request: RpcRequest) {
      calls.push(request)
      if (handler) return handler(request)
      switch (request.method) {
        case 'model.ir.attachment.search_read':
          return [{ id: 7, rec_name: 'contract.pdf' }]
        case 'model.ir.email.template.get_default':
          return {
            to: ['to@example.org'],
            cc: ['cc@example.org'],
            bcc: ['bcc@example.org'],
            subject: 'Default subject',
            body: '<p>Default body</p>',
            reports: [12],
          }
        case 'model.ir.email.complete':
          return [[0.8, 'Example <to@example.org>', 'to@example.org']]
        case 'model.ir.email.send':
          return 42
        default:
          return null
      }
    },
  }
  const record: EmailComposeRecord = {
    id: 4,
    model: { name: 'res.group', session },
    getContext: () => ({ company: 1 }),
  }
  return { calls, record, session }
}

describe('email compose controller', () => {
  it('loads record attachments and default template values with the record context', async () => {
    const { calls, record } = fixture()
    const controller = new EmailComposeController('Groups: Sao Fixture', record, [
      { id: 12, type: 'ir.action.report', name: 'Group Report' },
      { id: 13, type: 'ir.action.report', name: 'Other Report' },
    ])

    await controller.open()

    expect(controller.heading).toBe('Email Groups: Sao Fixture')
    expect(controller.attachments).toEqual([{ id: 7, name: 'contract.pdf' }])
    expect(controller.to).toBe('to@example.org')
    expect(controller.cc).toBe('cc@example.org')
    expect(controller.bcc).toBe('bcc@example.org')
    expect(controller.subject).toBe('Default subject')
    expect(controller.body).toBe('<p>Default body</p>')
    expect([...controller.selectedReports]).toEqual([12])
    expect(calls[0]).toEqual({
      method: 'model.ir.attachment.search_read',
      params: [
        [
          ['resource', '=', 'res.group,4'],
          ['OR', ['data', '!=', null], ['file_id', '!=', null]],
        ],
        0,
        null,
        null,
        ['rec_name'],
      ],
      context: { company: 1 },
    })
    expect(calls[1]).toEqual({
      method: 'model.ir.email.template.get_default',
      params: ['res.group', 4],
      context: { company: 1 },
    })
  })

  it('uses a selected template and reports only matching print actions', async () => {
    const { calls, record } = fixture(request =>
      request.method === 'model.ir.email.template.get'
        ? { to: [], subject: 'Template', body: '', reports: [13] }
        : [])
    const controller = new EmailComposeController('Groups', record, [
      { id: 12, type: 'ir.action.report', name: 'Group Report' },
      { id: 13, type: 'ir.action.report', name: 'Other Report' },
      { id: 14, type: 'ir.action.wizard', name: 'Not a report' },
    ], 10)

    await controller.open()

    expect(controller.reports.map(report => report.id)).toEqual([12, 13])
    expect([...controller.selectedReports]).toEqual([13])
    expect(calls.some(call => call.method === 'model.ir.email.template.get'
      && JSON.stringify(call.params) === JSON.stringify([10, 4]))).toBe(true)
  })

  it('completes addresses only at the end of the input', async () => {
    const { calls, record } = fixture()
    const controller = new EmailComposeController('Groups', record)

    await expect(controller.completeEmail('to', false)).resolves.toEqual([])
    await expect(controller.completeEmail('to', true)).resolves.toEqual([
      { score: 0.8, label: 'Example <to@example.org>', value: 'to@example.org' },
    ])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({
      method: 'model.ir.email.complete',
      params: ['to', 1000],
      context: {},
    })
  })

  it('sends normalized fields, files, string report ids and attachment ids, then closes', async () => {
    const { calls, record } = fixture()
    const error = vi.fn()
    const controller = new EmailComposeController('Groups', record, [
      { id: 12, type: 'ir.action.report', name: 'Group Report' },
    ], undefined, {
      error,
      readFile: async () => new Uint8Array([1, 2, 3]),
    })
    controller.setField('to', 'to@example.org')
    controller.setField('cc', 'cc@example.org')
    controller.setField('bcc', 'bcc@example.org')
    controller.setField('subject', 'Subject')
    controller.setField('body', '<p>Body</p>')
    controller.toggleReport(12, true)
    controller.toggleAttachment(7, true)
    controller.addFile({ name: 'upload.bin' } as File)

    await expect(controller.send()).resolves.toBe(42)

    const send = calls.find(call => call.method === 'model.ir.email.send')
    expect(send).toBeDefined()
    expect(send?.params!.slice(0, 6)).toEqual([
      'to@example.org',
      'cc@example.org',
      'bcc@example.org',
      'Subject',
      '<p>Body</p>',
      [['upload.bin', new Uint8Array([1, 2, 3])]],
    ])
    expect(send?.params![6]).toEqual(['res.group', 4])
    expect(send?.params![7]).toEqual(['12'])
    expect(send?.params![8]).toEqual([7])
    expect(send?.context).toEqual({})
    expect(controller.closed).toBe(true)
    expect(error).not.toHaveBeenCalled()
  })

  it('snapshots the draft before reading files and blocks cancel while sending', async () => {
    const { calls, record } = fixture()
    let finishRead: ((data: Uint8Array) => void) | undefined
    const controller = new EmailComposeController('Groups', record, [
      { id: 12, type: 'ir.action.report', name: 'Group Report' },
    ], undefined, {
      readFile: () => new Promise(resolve => { finishRead = resolve }),
    })
    controller.setField('to', 'old@example.org')
    controller.setField('subject', 'Old subject')
    controller.setField('body', '<p>Old body</p>')
    controller.toggleReport(12, true)
    controller.toggleAttachment(7, true)
    controller.addFile({ name: 'upload.bin' } as File)

    const sending = controller.send()
    controller.setField('to', 'new@example.org')
    controller.setField('subject', 'New subject')
    controller.setField('body', '<p>New body</p>')
    controller.toggleReport(12, false)
    controller.toggleAttachment(7, false)
    controller.removeFile(0)
    controller.close()
    expect(controller.closed).toBe(false)

    finishRead?.(new Uint8Array([1]))
    await expect(sending).resolves.toBe(42)

    const send = calls.find(call => call.method === 'model.ir.email.send')
    expect(send?.params!.slice(0, 6)).toEqual([
      'old@example.org', '', '', 'Old subject', '<p>Old body</p>', [['upload.bin', new Uint8Array([1])]],
    ])
    expect(send?.params![7]).toEqual(['12'])
    expect(send?.params![8]).toEqual([7])
    expect(controller.closed).toBe(true)
  })

  it('keeps the dialog open and reports the failure when sending fails', async () => {
    const failure = new Error('smtp unavailable')
    const { record } = fixture(request => {
      if (request.method === 'model.ir.email.send') throw failure
      return null
    })
    const error = vi.fn()
    const controller = new EmailComposeController('Groups', record, [], undefined, { error })

    await expect(controller.send()).resolves.toBeUndefined()

    expect(controller.closed).toBe(false)
    expect(error).toHaveBeenCalledWith(failure)
    expect(controller.infoBar.messages.map(entry => entry.message)).toContain('Could not send the email.')
  })
})
