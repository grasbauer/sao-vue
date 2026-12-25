/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { ActionDispatcher } from './action'
import type { ActionSession } from './action'
import { formActionPorts, screenActionPorts } from './ports'

function rpcSession(handler: (request: RpcRequest) => RpcValue | Promise<RpcValue>): {
  session: ActionSession
  calls: RpcRequest[]
} {
  const calls: RpcRequest[] = []
  return {
    calls,
    session: {
      context: { company: 1 },
      userId: 7,
      async call(request) {
        calls.push(request)
        return handler(request)
      },
    },
  }
}

describe('action command port adapters', () => {
  it('bridges screen row keywords and object actions to the dispatcher', async () => {
    const { session, calls } = rpcSession(request => {
      if (request.method !== 'model.ir.action.keyword.get_keyword') throw new Error('Unexpected RPC')
      return [{ type: 'ir.action.url', name: 'Open', url: 'https://example.test/open' }]
    })
    const openUrl = vi.fn()
    const dispatcher = new ActionDispatcher(session, { openUrl })
    const ports = screenActionPorts(dispatcher)
    const data = { model: 'party.party', id: 4, ids: [4] }

    await ports.openKeyword?.('tree_open', data, { company: 2 } as RpcObject)
    await ports.executeAction?.({ type: 'ir.action.url', name: 'Direct', url: 'https://example.test/direct' }, data, {})

    expect(calls).toHaveLength(1)
    expect(calls[0].params).toEqual(['tree_open', ['party.party', 4]])
    expect(openUrl).toHaveBeenNthCalledWith(1, 'https://example.test/open')
    expect(openUrl).toHaveBeenNthCalledWith(2, 'https://example.test/direct')
  })

  it('bridges form links with keyword semantics and exposes decoded action values', async () => {
    const action = {
      type: 'ir.action.act_window',
      name: 'Parties',
      res_model: 'party.party',
      pyson_domain: '[]',
      pyson_order: 'null',
      domains: [],
    }
    const { session, calls } = rpcSession(request => {
      switch (request.method) {
        case 'model.ir.action.get_action_value': return action as unknown as RpcValue
        case 'model.party.party.read': return [{ id: 4, rec_name: 'Party' }]
        default: throw new Error(`Unexpected RPC: ${request.method}`)
      }
    })
    const openTab = vi.fn()
    const dispatcher = new ActionDispatcher(session, { openTab })
    const ports = formActionPorts(dispatcher)
    const data = { model: 'party.party', id: 4, ids: [4] }

    await expect(ports.loadAction?.(33, {})).resolves.toMatchObject({ name: 'Parties' })
    await ports.executeAction?.(33, data, {})

    expect(calls.map(call => call.method)).toEqual([
      'model.ir.action.get_action_value',
      'model.ir.action.get_action_value',
      'model.party.party.read',
    ])
    expect(openTab).toHaveBeenCalledOnce()
    expect(openTab.mock.calls[0][0].name).toBe('Parties (Party)')
  })
})
