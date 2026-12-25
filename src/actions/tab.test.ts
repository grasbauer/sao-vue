/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { parseRpc } from '../protocol/codec'
import type { RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { ActionDispatcher } from './action'
import type { ActionSession } from './action'
import { executeToolbarAction, openRecordEmail, toolbarActionData } from './tab'
import type { EmailRecord, ToolbarScreenLike } from './tab'

function rpcSession(handler: (request: RpcRequest) => RpcValue | Promise<RpcValue>): {
  session: ActionSession
  calls: RpcRequest[]
} {
  const calls: RpcRequest[] = []
  return {
    calls,
    session: {
      context: { language: 'en' },
      userId: 7,
      async call(request) {
        calls.push(request)
        return handler(request)
      },
    },
  }
}

function screen(overrides: Partial<ToolbarScreenLike> = {}): ToolbarScreenLike {
  return {
    model: { name: 'party.party' },
    currentRecord: { id: 4 },
    selectedRecords: [{ id: 4 }, { id: 5 }],
    listedRecords: [{ id: 4 }, { id: 5 }, { id: 6 }],
    selectedPaths: [[4], [5]],
    listedPaths: [[4], [5], [6]],
    contextScreen: { modelName: 'company.company' },
    localContext: { company: 2 },
    context: { company: 1 },
    ...overrides,
  }
}

describe('toolbar action helpers ported from sao tab.js', () => {
  it('collects listed or selected record payloads for toolbar actions', () => {
    const value = screen()
    expect(toolbarActionData(value, { records: 'listed' })).toEqual({
      model: 'party.party',
      model_context: 'company.company',
      id: 4,
      ids: [4, 5, 6],
      paths: [[4], [5], [6]],
    })
    expect(toolbarActionData(value, {})).toEqual({
      model: 'party.party',
      model_context: 'company.company',
      id: 4,
      ids: [4, 5],
      paths: [[4], [5]],
    })
  })

  it('uses the screen local context model when no context screen object is exposed', () => {
    const value = screen({
      contextScreen: null,
      context_screen: null,
      localContext: { context_model: 'company.company' },
    })
    expect(toolbarActionData(value, {}).model_context).toBe('company.company')
  })

  it('saves first and dispatches toolbar reports with the selected-record payload', async () => {
    const payload = parseRpc('["pdf",{"__class__":"bytes","base64":"AA=="},false,"Report"]')
    const { session, calls } = rpcSession(() => payload)
    const download = vi.fn()
    const openTab = vi.fn()
    const dispatcher = new ActionDispatcher(session, { download, openTab })
    const beforeExecute = vi.fn()

    await executeToolbarAction(screen(), {
      type: 'ir.action.report', report_name: 'party.label', records: 'listed',
    }, dispatcher, beforeExecute)

    expect(beforeExecute).toHaveBeenCalledOnce()
    expect(calls[0]).toMatchObject({
      method: 'report.party.label.execute',
      params: [
        [4, 5, 6],
        {
          model: 'party.party',
          model_context: 'company.company',
          id: 4,
          ids: [4, 5, 6],
          paths: [[4], [5], [6]],
        },
      ],
    })
    expect(download).toHaveBeenCalledExactlyOnceWith(Uint8Array.of(0), 'Report.pdf')
  })

  it('injects email composition with report choices, templates and the record title', async () => {
    const report = { id: 21, type: 'ir.action.report', name: 'Label', report_name: 'party.label' }
    const toolbars = {
      action: [],
      relate: [],
      print: [report, { id: 22, type: 'ir.action.act_window', name: 'Open' }],
      exports: [],
      emails: [{ id: 9, name: 'Invoice' }, { id: 10, name: 'Reminder' }],
    }
    const execute = vi.fn(async () => toolbars)
    const record: EmailRecord = { id: 4, recName: async () => 'Party' }
    const emailScreen = {
      ...screen(),
      model: { name: 'party.party', execute },
      currentRecord: record,
    }
    const prepare = vi.fn()
    const selectTemplate = vi.fn(async () => 10)
    const openEmail = vi.fn()

    await expect(openRecordEmail(emailScreen, 'Parties', {
      prepare, selectTemplate, openEmail,
    })).resolves.toBe(true)

    expect(prepare).toHaveBeenCalledOnce()
    expect(execute).toHaveBeenCalledExactlyOnceWith('view_toolbar_get', [], { company: 1 })
    expect(selectTemplate).toHaveBeenCalledExactlyOnceWith('Template', { Invoice: 9, Reminder: 10 }, true)
    expect(openEmail).toHaveBeenCalledExactlyOnceWith('Parties: Party', record, [report], 10)
  })

  it('keeps the upstream email behavior after template selection cancellation', async () => {
    const execute = vi.fn(async () => ({
      action: [], relate: [], print: [], exports: [], emails: [],
    }))
    const record: EmailRecord = { id: 4, recName: async () => 'Party' }
    const openEmail = vi.fn()
    const selectTemplate = vi.fn(async () => {
      throw new Error('cancelled')
    })

    await expect(openRecordEmail({
      ...screen(), model: { name: 'party.party', execute }, currentRecord: record,
    }, 'Parties', { selectTemplate, openEmail })).resolves.toBe(true)

    expect(openEmail).toHaveBeenCalledExactlyOnceWith('Parties: Party', record, [], undefined)
  })
})
