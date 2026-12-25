// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { DataRecord, Group, Model } from '../../data'
import type { RpcValue } from '../../protocol/codec'
import type { RpcRequest } from '../../protocol/transport'
import {
  downloadAttachmentData,
  listRecordAttachments,
  openAttachment,
  uploadAttachments,
} from './attachments'

function fixture(rows: RpcValue = []) {
  const calls: RpcRequest[] = []
  const call = vi.fn(async (request: RpcRequest): Promise<RpcValue> => {
    calls.push(request)
    if (request.method === 'model.ir.attachment.search_read') return rows
    if (request.method === 'model.ir.attachment.read') return [{ id: 8, data: Uint8Array.of(1, 2, 3) }]
    if (request.method === 'model.ir.attachment.create') return [20]
    return null
  })
  const session = { context: { language: 'en', company: 1 }, call }
  const model = new Model('party.party', session)
  const group = new Group(model, { context: { company: 1 } })
  const record = new DataRecord(model, 42, group)
  return { call, calls, record }
}

describe('record attachments', () => {
  it('queries the first twenty attachments for the current resource', async () => {
    const { calls, record } = fixture([
      { id: 8, rec_name: 'contract.pdf', name: 'contract.pdf', type: 'data', link: null },
      { id: 9, rec_name: 'site', name: 'site', type: 'link', link: 'https://example.test/doc' },
    ])

    const entries = await listRecordAttachments(record)

    expect(calls[0]).toMatchObject({
      method: 'model.ir.attachment.search_read',
      params: [
        [['resource', '=', 'party.party,42']],
        0,
        20,
        null,
        ['rec_name', 'name', 'type', 'link'],
        { company: 1 },
      ],
    })
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({ id: 8, name: 'contract.pdf', type: 'data' })
    expect(entries[1]).toMatchObject({ id: 9, type: 'link', link: 'https://example.test/doc' })
  })

  it('opens links in a new browsing context and downloads data attachments', async () => {
    const { record } = fixture()
    const openLink = vi.fn()
    const download = vi.fn()

    await expect(openAttachment(record, {
      id: 9,
      name: 'site',
      type: 'link',
      link: 'https://example.test/doc',
      row: { id: 9 },
    }, openLink)).resolves.toBe(true)
    expect(openLink).toHaveBeenCalledExactlyOnceWith('https://example.test/doc')

    await expect(openAttachment(record, {
      id: 8,
      name: 'contract.pdf',
      type: 'data',
      row: { id: 8 },
    }, openLink, download)).resolves.toBe(true)
    expect(download).toHaveBeenCalledExactlyOnceWith(Uint8Array.of(1, 2, 3), 'contract.pdf')
  })

  it('reads binary data before download with the record context', async () => {
    const { calls, record } = fixture()
    const download = vi.fn()

    await downloadAttachmentData(record, { id: 8, name: 'contract.pdf' }, download)

    expect(calls[0]).toMatchObject({
      method: 'model.ir.attachment.read',
      params: [[8], ['data'], { company: 1 }],
    })
    expect(download).toHaveBeenCalledExactlyOnceWith(Uint8Array.of(1, 2, 3), 'contract.pdf')
  })

  it('creates uploaded files as data attachments on the resource', async () => {
    const { calls, record } = fixture()
    const file = new File([Uint8Array.of(65)], 'a.txt')

    await expect(uploadAttachments(record, [file])).resolves.toEqual([20])

    const create = calls.find(request => request.method === 'model.ir.attachment.create')
    expect(create?.params?.[0]).toEqual([{
      resource: 'party.party,42',
      type: 'data',
      name: 'a.txt',
      data: Uint8Array.of(65),
    }])
    expect(create?.context).toEqual({ language: 'en', company: 1 })
  })
})
