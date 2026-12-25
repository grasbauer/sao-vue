// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { DataRecord, Group, Model } from '../../data'
import type { FieldDescription } from '../../data'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import type { RpcRequest } from '../../protocol/transport'
import { AttachmentWindowController, NoteWindowController } from './windows'

const writableAccess = {
  get: () => ({ read: true, write: true, create: true, delete: true }),
}

function parentRecord(call: (request: RpcRequest) => Promise<RpcValue>) {
  const session = { context: { language: 'en', company: 1 }, call }
  const model = new Model('party.party', session)
  const group = new Group(model, { context: { company: 1 } })
  return new DataRecord(model, 42, group)
}

const noteFields: Record<string, FieldDescription> = {
  resource: { name: 'resource', type: 'char', string: 'Resource' },
  message: { name: 'message', type: 'text', string: 'Message' },
  unread: { name: 'unread', type: 'boolean', string: 'Unread' },
}

function noteView(type: 'tree' | 'form') {
  return {
    type,
    view_id: type === 'tree' ? 71 : 72,
    arch: type === 'tree'
      ? '<tree><field name="message"/><field name="unread"/></tree>'
      : '<form><field name="message"/><field name="unread"/></form>',
    fields: noteFields,
  } as const
}

function noteRpc(noteIds: number[] = [7]) {
  const calls: RpcRequest[] = []
  const writes: RpcObject[] = []
  let unread = true
  const call = vi.fn(async (request: RpcRequest): Promise<RpcValue> => {
    calls.push(request)
    if (request.method === 'model.party.party.read') {
      return ((request.params?.[0] ?? []) as number[]).map(id => ({ id, rec_name: `(Party ${id})` }))
    }
    if (request.method === 'model.ir.note.fields_view_get') {
      return noteView(request.params?.[1] === 'form' ? 'form' : 'tree') as unknown as RpcValue
    }
    if (request.method === 'model.ir.note.search') return noteIds
    if (request.method === 'model.ir.note.search_count') return noteIds.length
    if (request.method === 'model.ir.note.read') {
      return ((request.params?.[0] ?? []) as number[]).map(id => ({
        id,
        resource: 'party.party,42',
        message: 'Call back',
        unread,
        rec_name: 'Call back',
        _write: true,
        _delete: true,
      }))
    }
    if (request.method === 'model.ir.note.write') {
      writes.push(request.params?.[1] as RpcObject)
      unread = false
      return null
    }
    if (request.method === 'model.ir.note.default_get') return { message: '', unread: true }
    throw new Error(`Unexpected RPC: ${request.method}`)
  })
  return { call, calls, writes }
}

describe('resource form windows', () => {
  it('marks loaded notes as read and writes them when the note window closes', async () => {
    const rpc = noteRpc([7])
    const record = parentRecord(rpc.call)
    const callback = vi.fn()
    const controller = new NoteWindowController(record, callback, { access: writableAccess })

    await controller.open()
    await vi.waitFor(() => expect(controller.title).toBe('Notes (Party 42)'))
    expect(controller.screen.group.records[0]?.fieldGet('unread')).toBe(true)

    expect(await controller.response('RESPONSE_OK')).toBe(true)
    await controller.completion

    expect(callback).toHaveBeenCalledOnce()
    expect(rpc.writes).toEqual([{ unread: false }])
  })

  it('adds binary data with its filename and creates the attachment on close', async () => {
    const fields: Record<string, FieldDescription> = {
      resource: { name: 'resource', type: 'char', string: 'Resource' },
      type: { name: 'type', type: 'selection', string: 'Type', selection: [['data', 'Data'], ['link', 'Link']] },
      name: { name: 'name', type: 'char', string: 'Name' },
      data: { name: 'data', type: 'binary', string: 'Data', filename: 'name' },
      link: { name: 'link', type: 'char', string: 'Link' },
    }
    const calls: RpcRequest[] = []
    const creates: RpcObject[] = []
    const call = vi.fn(async (request: RpcRequest): Promise<RpcValue> => {
      calls.push(request)
      if (request.method === 'model.party.party.read') {
        return ((request.params?.[0] ?? []) as number[]).map(id => ({ id, rec_name: `(Party ${id})` }))
      }
      if (request.method === 'model.ir.attachment.fields_view_get') {
        const type = request.params?.[1] === 'form' ? 'form' : 'tree'
        return {
          type,
          view_id: type === 'tree' ? 81 : 82,
          arch: type === 'tree'
            ? '<tree><field name="name"/></tree>'
            : '<form><field name="name"/><field name="type"/><field name="data"/><field name="link"/></form>',
          fields,
        } as unknown as RpcValue
      }
      if (request.method === 'model.ir.attachment.search') return []
      if (request.method === 'model.ir.attachment.search_count') return 0
      if (request.method === 'model.ir.attachment.default_get') return { type: 'data' }
      if (request.method === 'model.ir.attachment.create') {
        creates.push((request.params?.[0] as RpcObject[])[0])
        return [33]
      }
      if (request.method === 'model.ir.attachment.read') {
        return [{ id: 33, rec_name: 'a.txt', name: 'a.txt', type: 'data', data: null, link: null, _write: true, _delete: true }]
      }
      throw new Error(`Unexpected RPC: ${request.method}`)
    })
    const record = parentRecord(call)
    const callback = vi.fn()
    const controller = new AttachmentWindowController(record, callback, { access: writableAccess })

    await controller.addData(Uint8Array.of(65, 66), 'a.txt')
    await vi.waitFor(() => expect(controller.title).toBe('Attachments (Party 42)'))
    expect(controller.screen.currentRecord?.fieldGetClient('name')).toBe('a.txt')
    expect(controller.screen.currentRecord?.fieldGetClient('data')).toEqual(Uint8Array.of(65, 66))

    expect(await controller.response('RESPONSE_OK')).toBe(true)
    await controller.completion

    expect(callback).toHaveBeenCalledOnce()
    expect(creates).toEqual([expect.objectContaining({
      type: 'data',
      name: 'a.txt',
      data: Uint8Array.of(65, 66),
    })])
    expect(calls.some(request => request.method === 'model.ir.attachment.create')).toBe(true)
  })
})
