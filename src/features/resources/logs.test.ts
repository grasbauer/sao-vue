// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { DateTime } from '../../core/values/temporal'
import { DataRecord, Group, Model } from '../../data'
import type { FieldDescription } from '../../data'
import type { RpcValue } from '../../protocol/codec'
import type { RpcRequest } from '../../protocol/transport'
import { TreeViewController } from '../../views/tree/controller'
import { fetchRecordLog, RecordLogController } from './logs'

const created = DateTime.fromEpochMilliseconds(Date.UTC(2024, 0, 2, 3, 4, 5))
const modified = DateTime.fromEpochMilliseconds(Date.UTC(2024, 0, 3, 4, 5, 6))

function parentRecord(call: (request: RpcRequest) => Promise<RpcValue>) {
  const session = { context: { language: 'en', date_format: '%d.%m.%Y' }, call }
  const model = new Model('party.party', session)
  const group = new Group(model, { context: { language: 'en', date_format: '%d.%m.%Y' } })
  return new DataRecord(model, 42, group)
}

function partyRows(ids: readonly number[], fields: readonly string[], name = 'Angela Martin') {
  return ids.map(id => ({
    id,
    ...(fields.includes('rec_name') ? { rec_name: name } : {}),
    ...(fields.includes('create_uid.rec_name') ? { 'create_uid.': { rec_name: 'Ada' } } : {}),
    ...(fields.includes('create_date') ? { create_date: created } : {}),
    ...(fields.includes('write_uid.rec_name') ? { 'write_uid.': { rec_name: 'Grace' } } : {}),
    ...(fields.includes('write_date') ? { write_date: modified } : {}),
    ...(fields.includes('xml_id') ? { xml_id: 'party.party_main' } : {}),
  }))
}

describe('record logs', () => {
  it('reads audit users, dates and the XML identity of the record', async () => {
    const calls: RpcRequest[] = []
    const call = vi.fn(async (request: RpcRequest): Promise<RpcValue> => {
      calls.push(request)
      if (request.method === 'model.party.party.read') {
        return partyRows(request.params?.[0] as number[], request.params?.[1] as string[])
          .map(row => ({ ...row, xml_id: 'party.party_main.extra' }))
      }
      return null
    })
    const model = new Model('party.party', { context: { language: 'en' }, call })
    const record = new DataRecord(model, 42, new Group(model))

    const info = await fetchRecordLog(record)

    expect(calls[0]).toMatchObject({
      method: 'model.party.party.read',
      params: [[42], [
        'create_uid.rec_name', 'create_date', 'write_uid.rec_name', 'write_date', 'xml_id',
      ]],
    })
    expect(info).toMatchObject({
      model: 'party.party',
      id: 42,
      module: 'party',
      xmlId: 'party_main',
      createdBy: 'Ada',
      modifiedBy: 'Grace',
    })
    expect(info.createdAt).toContain('2024')
    expect(info.modifiedAt).toContain('2024')
  })

  it('opens the server-defined ir.model.log tree for the record and loads upstream metadata', async () => {
    const logFields: Record<string, FieldDescription> = {
      resource: {
        name: 'resource', type: 'reference', string: 'Resource', selection: [['party.party', 'Party']],
      },
      last_modification: { name: 'last_modification', type: 'datetime', string: 'Last Modification' },
      user: { name: 'user', type: 'many2one', relation: 'res.user', string: 'User' },
      event: {
        name: 'event', type: 'selection', string: 'Event',
        selection: [['create', 'Created'], ['write', 'Modified'], ['delete', 'Deleted']],
      },
      action: { name: 'action', type: 'char', string: 'Action' },
    }
    const calls: RpcRequest[] = []
    const call = vi.fn(async (request: RpcRequest): Promise<RpcValue> => {
      calls.push(request)
      if (request.method === 'model.party.party.read') {
        return partyRows(request.params?.[0] as number[], request.params?.[1] as string[], '(Angela Martin)')
      }
      if (request.method === 'model.ir.model.log.fields_view_get') {
        const type = request.params?.[1] === 'form' ? 'form' : 'tree'
        return {
          type,
          view_id: type === 'tree' ? 61 : 62,
          arch: type === 'tree'
            ? '<tree>'
              + '<field name="resource" expand="2"/>'
              + '<field name="last_modification" widget="date" string="Date"/>'
              + '<field name="last_modification" widget="time" string="Hour"/>'
              + '<field name="user" expand="1"/>'
              + '<field name="event"/>'
              + '<field name="action" expand="1"/>'
              + '</tree>'
            : '<form><field name="user"/><field name="event"/><field name="action"/></form>',
          fields: logFields,
        } as unknown as RpcValue
      }
      if (request.method === 'model.ir.model.log.search') return [5]
      throw new Error(`Unexpected RPC: ${request.method}`)
    })
    const record = parentRecord(call)
    const controller = new RecordLogController(record, { datePattern: '%d.%m.%Y' })

    await controller.open()
    await vi.waitFor(() => expect(controller.title).toBe('Logs (Angela Martin)'))

    expect(controller.info).toMatchObject({
      model: 'party.party',
      id: 42,
      module: 'party',
      xmlId: 'party_main',
      createdBy: 'Ada',
      modifiedBy: 'Grace',
    })
    expect(controller.screen.currentView).toMatchObject({ type: 'tree', id: 61 })
    expect(controller.screen.currentViewController).toBeInstanceOf(TreeViewController)
    expect(controller.screen.group.records.map(entry => entry.id)).toEqual([5])
    const search = calls.find(request => request.method === 'model.ir.model.log.search')
    expect(search?.params?.[0]).toEqual([['resource', '=', 'party.party,42']])
    expect(search?.context).toMatchObject({ language: 'en', date_format: '%d.%m.%Y' })
    expect(controller.screen.group.readonly).toBe(false)
  })

  it('still shows record metadata when the server has no ir.model.log support', async () => {
    const call = vi.fn(async (request: RpcRequest): Promise<RpcValue> => {
      if (request.method === 'model.party.party.read') {
        return partyRows(request.params?.[0] as number[], request.params?.[1] as string[])
      }
      if (request.method.startsWith('model.ir.model.log.')) throw new Error('missing model')
      throw new Error(`Unexpected RPC: ${request.method}`)
    })
    const record = parentRecord(call)
    const controller = new RecordLogController(record)

    await controller.open()

    expect(controller.error).toBe('')
    expect(controller.info?.model).toBe('party.party')
    expect(controller.screen.currentView).toBeNull()
    expect(controller.screen.group.records).toEqual([])
  })
})
