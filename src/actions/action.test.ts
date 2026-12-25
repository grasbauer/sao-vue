/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { parseRpc } from '../protocol/codec'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { ActionDispatcher, evaluateAction } from './action'
import type { ActionSession, ActionValue } from './action'

function rpcSession(
  handler: (request: RpcRequest) => RpcValue | Promise<RpcValue>,
  context: RpcObject = {},
  userId: number | null = 7,
): { session: ActionSession; calls: RpcRequest[] } {
  const calls: RpcRequest[] = []
  return {
    calls,
    session: {
      context,
      userId,
      async call(request) {
        calls.push(request)
        return handler(request)
      },
    },
  }
}

function evalExpression(name: string, fallback: unknown = null) {
  return { __class__: 'Eval', v: name, d: fallback }
}

describe('action dispatcher ported from sao action.js', () => {
  it('decodes window action payloads, evaluates their context and opens the workspace tab', async () => {
    const action = parseRpc(JSON.stringify({
      id: 31,
      type: 'ir.action.act_window',
      name: 'Open parties',
      keyword: 'form_relate',
      'icon.rec_name': 'tryton-party',
      views: [[11, 'tree'], [12, 'form']],
      res_model: 'party.party',
      res_id: 44,
      context_model: 'company.company',
      context_domain: '[["company", "=", 1]]',
      limit: 80,
      pyson_context: JSON.stringify({
        company: evalExpression('company'),
        state: 'open',
      }),
      pyson_domain: JSON.stringify([
        ['create_uid', '=', evalExpression('_user')],
        ['id', '=', evalExpression('active_id')],
      ]),
      pyson_order: JSON.stringify([['name', 'ASC']]),
      pyson_search_value: JSON.stringify([['state', '=', evalExpression('state')]]),
      domains: [[
        'Open',
        JSON.stringify([['state', '=', evalExpression('state')]]),
        true,
      ]],
    })) as ActionValue
    const { session, calls } = rpcSession(request => {
      expect(request.method).toBe('model.party.party.read')
      return [
        { id: 4, rec_name: 'A' },
        { id: 5, rec_name: 'B' },
        { id: 6, rec_name: 'C' },
        { id: 7, rec_name: 'D' },
        { id: 8, rec_name: 'E' },
      ]
    }, { company: 1, language: 'en' })
    const openTab = vi.fn()
    const dispatcher = new ActionDispatcher(session, { openTab })

    await dispatcher.execAction(action, {
      model: 'party.party', id: 4, ids: [4, -1, 5, 6, 7, 8, 9],
    }, {
      company: 9,
      extra: 'kept',
      active_id: 99,
      active_ids: [99],
      active_model: 'removed.model',
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      method: 'model.party.party.read',
      params: [[4, 5, 6, 7, 8], ['rec_name']],
      context: { company: 1, state: 'open', extra: 'kept' },
    })
    expect(calls[0].context).not.toHaveProperty('active_id')
    expect(calls[0].context).not.toHaveProperty('active_ids')
    expect(calls[0].context).not.toHaveProperty('active_model')
    expect(openTab).toHaveBeenCalledOnce()
    expect(openTab.mock.calls[0][0]).toMatchObject({
      icon: 'tryton-party',
      view_ids: [11, 12],
      mode: ['tree', 'form'],
      context: { company: 1, state: 'open', extra: 'kept' },
      domain: [['create_uid', '=', 7], ['id', '=', 4]],
      order: [['name', 'ASC']],
      search_value: [['state', '=', 'open']],
      tab_domain: [['Open', [['state', '=', 'open']], true]],
      model: 'party.party',
      res_id: 44,
      context_model: 'company.company',
      context_domain: '[["company", "=", 1]]',
      limit: 80,
      name: 'Open parties (A, B, C, D, E,...)',
    })
  })

  it('uses the single view id when an action has no view list', async () => {
    const { session, calls } = rpcSession(() => {
      throw new Error('Unexpected RPC')
    })
    const openTab = vi.fn()
    const dispatcher = new ActionDispatcher(session, { openTab })

    await dispatcher.execAction({
      id: 32,
      type: 'ir.action.act_window',
      name: 'Party form',
      view_id: [19, 'Party'],
      res_model: 'party.party',
      pyson_domain: '[]',
      pyson_order: 'null',
      domains: [],
    })

    expect(calls).toHaveLength(0)
    expect(openTab).toHaveBeenCalledOnce()
    expect(openTab.mock.calls[0][0]).toMatchObject({
      view_ids: [19],
      domain: [],
      order: null,
      search_value: [],
      tab_domain: [],
      model: 'party.party',
      name: 'Party form',
    })
    expect(openTab.mock.calls[0][0]).not.toHaveProperty('mode')
  })

  it('executes keyword actions by leaf name through the injected selection port', async () => {
    const urlAction = {
      id: 12,
      type: 'ir.action.url',
      name: 'Party / Documentation',
      url: 'https://example.test/party/4',
    }
    const { session, calls } = rpcSession(request => {
      expect(request.method).toBe('model.ir.action.keyword.get_keyword')
      return parseRpc(JSON.stringify([
        { ...urlAction, name: 'Party / First' },
        { ...urlAction, id: 13, name: 'Party / Documentation' },
      ]))
    })
    const selectAction = vi.fn((...args: [string, Record<string, ActionValue>, boolean]) => args[1].Documentation)
    const openUrl = vi.fn()
    const dispatcher = new ActionDispatcher(session, { selectAction, openUrl })

    await expect(dispatcher.execKeyword(
      'form_action', { model: 'party.party', id: 4, ids: [4] }, { company: 2 }, true, true,
    )).resolves.toBe(true)

    expect(calls[0]).toMatchObject({
      method: 'model.ir.action.keyword.get_keyword',
      params: ['form_action', ['party.party', 4]],
      context: {},
    })
    expect(selectAction).toHaveBeenCalledOnce()
    expect(selectAction.mock.calls[0][0]).toBe('Select your action')
    expect(Object.keys(selectAction.mock.calls[0][1])).toEqual(['First', 'Documentation'])
    expect(selectAction.mock.calls[0][2]).toBe(true)
    expect(openUrl).toHaveBeenCalledExactlyOnceWith('https://example.test/party/4')
  })

  it('warns for empty keyword results and honors the warning flag', async () => {
    const { session } = rpcSession(() => [])
    const alert = vi.fn()
    const dispatcher = new ActionDispatcher(session, { alert })
    const data = { model: 'party.party', id: 4, ids: [4] }

    await expect(dispatcher.execKeyword('form_action', data)).resolves.toBe(false)
    await expect(dispatcher.execKeyword('form_action', data, {}, false)).resolves.toBe(false)

    expect(alert).toHaveBeenCalledExactlyOnceWith('No action defined.')
  })

  it('injects wizard execution and adds the record-name suffix for form actions', async () => {
    const { session } = rpcSession(request => {
      expect(request.method).toBe('model.party.party.read')
      return [{ id: 4, rec_name: 'Party' }]
    })
    const openWizard = vi.fn()
    const dispatcher = new ActionDispatcher(session, { openWizard })
    const data = { model: 'party.party', id: 4, ids: [4] }

    await dispatcher.execAction({
      id: 22,
      type: 'ir.action.wizard',
      wiz_name: 'party.erase',
      name: 'Erase',
      window: true,
    }, data, { company: 2, active_id: 99 })

    expect(openWizard).toHaveBeenCalledOnce()
    expect(openWizard.mock.calls[0][0]).toMatchObject({
      action: 'party.erase',
      window: true,
      name: 'Erase (Party)',
      data: { ...data, action_id: 22 },
      context: { company: 2 },
    })
    expect(data).not.toHaveProperty('action_id')
  })

  it('uses one pair of parentheses around an already wrapped action suffix', async () => {
    const read = vi.fn<(request: RpcRequest) => RpcValue | Promise<RpcValue>>()
    const { session } = rpcSession(read)
    const openTab = vi.fn()
    const openWizard = vi.fn()
    const dispatcher = new ActionDispatcher(session, { openTab, openWizard })
    const data = { model: 'sale.sale', id: 126, ids: [126] }
    const wizard: ActionValue = { type: 'ir.action.wizard', name: 'Kopfdaten bearbeiten' }
    const relate: ActionValue = {
      type: 'ir.action.act_window', name: 'Related', keyword: 'form_relate', pyson_order: 'null',
    }

    read.mockReturnValue([{ rec_name: '(126)' }])
    await dispatcher.execAction(wizard, data)
    expect(openWizard).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Kopfdaten bearbeiten (126)' }))

    read.mockReturnValue([{ rec_name: '((Order (draft)))' }])
    await dispatcher.execAction(relate, data)
    expect(openTab).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Related (Order (draft))' }))

    read.mockReturnValue([{ rec_name: '(A) (B)' }])
    await dispatcher.execAction(relate, data)
    expect(openTab).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Related ((A) (B))' }))

    read.mockReturnValue([])
    await dispatcher.execAction(wizard, data)
    expect(openWizard).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Kopfdaten bearbeiten' }))

    read.mockRejectedValue(new Error('read failed'))
    await expect(dispatcher.execAction(wizard, data)).rejects.toThrow('read failed')
    expect(openWizard).toHaveBeenCalledTimes(2)
  })

  it('generates reports with merged context and downloads decoded bytes under the report filename', async () => {
    const payload = parseRpc('["pdf",{"__class__":"bytes","base64":"AH+A/w=="},false,"Labels"]')
    const { session, calls } = rpcSession(request => {
      expect(request.method).toBe('report.party.label.execute')
      return payload
    }, { company: 1, language: 'en' })
    const download = vi.fn()
    const dispatcher = new ActionDispatcher(session, { download })
    const data = { model: 'party.party', id: 1, ids: [1, 2, -1] }

    await dispatcher.execAction({
      id: 42,
      type: 'ir.action.report',
      report_name: 'party.label',
      direct_print: true,
    }, data, { company: 2, extra: 'kept' })

    expect(calls[0]).toMatchObject({
      method: 'report.party.label.execute',
      params: [
        [1, 2, -1],
        { ...data, action_id: 42 },
      ],
      context: { company: 2, language: 'en', extra: 'kept', direct_print: true },
    })
    expect(download).toHaveBeenCalledOnce()
    expect(download.mock.calls[0][0]).toEqual(Uint8Array.of(0, 127, 128, 255))
    expect(download.mock.calls[0][1]).toBe('Labels.pdf')
    expect(data).not.toHaveProperty('action_id')
  })

  it('looks up numeric actions and applies keyword defaults before dispatch', async () => {
    const action = parseRpc(JSON.stringify({
      type: 'ir.action.url',
      name: 'Documentation',
      url: 'https://example.test/docs',
    })) as ActionValue
    const { session, calls } = rpcSession(request => {
      expect(request.method).toBe('model.ir.action.get_action_value')
      return action as unknown as RpcValue
    })
    const openUrl = vi.fn()
    const dispatcher = new ActionDispatcher(session, { openUrl })

    await dispatcher.execute(55, { model: 'party.party', id: 1, ids: [1] }, { company: 3 }, true)

    expect(calls[0]).toMatchObject({
      method: 'model.ir.action.get_action_value',
      params: [55],
      context: { company: 3 },
    })
    expect(openUrl).toHaveBeenCalledExactlyOnceWith('https://example.test/docs')
  })

  it('evaluates email payloads and keeps upstream subject fallback behavior', () => {
    const expression = { __class__: 'Eval', v: 'email', d: {} }
    const record = {
      exprEval: vi.fn((value: unknown) => value === expression ? { to: 'party@example.test' } : {}),
    }

    const evaluated = evaluateAction({
      type: 'ir.action.report', name: 'Send_email', pyson_email: expression,
    }, 'email', record)

    expect(record.exprEval).toHaveBeenCalledExactlyOnceWith(expression)
    expect(evaluated.email).toEqual({ to: 'party@example.test', subject: 'Sendemail' })
    expect(evaluateAction({
      type: 'ir.action.report', name: 'Send_email', pyson_email: expression,
    }, 'email', {
      exprEval: () => ({ subject: 'Custom', to: 'party@example.test' }),
    }).email.subject).toBe('Custom')
  })
})
