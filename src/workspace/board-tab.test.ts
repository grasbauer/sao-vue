// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import type { RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { createBoardWorkspaceTab } from './board-tab'

const tree = {
  type: 'tree', view_id: 17, arch: '<tree><field name="name"/></tree>',
  fields: { name: { name: 'name', type: 'char' } },
} as const

const actWindow = {
  type: 'ir.action.act_window',
  name: 'Parties',
  res_model: 'party.party',
  views: [[17, 'tree']],
  pyson_context: '{}',
  pyson_domain: '[]',
  pyson_order: 'null',
  pyson_search_value: '[]',
  domains: [],
  limit: null,
} as const

function fixture() {
  const calls: RpcRequest[] = []
  const session = {
    context: { language: 'en' },
    userId: 7,
    async call(request: RpcRequest): Promise<RpcValue> {
      calls.push(request)
      if (request.method === 'model.ir.ui.view.view_get') {
        return { arch: '<board><action name="parties"/></board>', view_id: 11 } as RpcValue
      }
      if (request.method === 'model.ir.action.act_window.get') return actWindow as RpcValue
      if (request.method === 'model.party.party.fields_view_get') return tree as unknown as RpcValue
      if (request.method === 'model.party.party.search') return [1]
      throw new Error(`Unexpected RPC: ${request.method}`)
    },
  }
  return { calls, session }
}

describe('board workspace tab', () => {
  it('loads the board view and its action panes before opening', async () => {
    const { calls, session } = fixture()
    const tab = await createBoardWorkspaceTab({
      name: 'Dashboard', view_ids: [11, 12], context: { company: 5 },
    }, { session, createView: () => ({}) })

    expect(tab.name).toBe('Dashboard')
    expect(tab.viewId).toBe(11)
    expect(tab.board?.actions).toHaveLength(1)
    expect(tab.board?.actions[0].screen?.currentView).toMatchObject({ id: 17, type: 'tree' })
    expect(calls.map(call => call.method)).toEqual([
      'model.ir.ui.view.view_get',
      'model.ir.action.act_window.get',
      'model.party.party.fields_view_get',
      'model.party.party.search',
    ])
    expect(calls[0]).toMatchObject({ params: [11], context: { company: 5 } })
  })

  it('compares board identity like upstream and only exposes reload and close commands', async () => {
    const { session } = fixture()
    const tab = await createBoardWorkspaceTab({
      name: 'Dashboard', view_ids: [11], context: { company: 5 },
    }, { session, createView: () => ({}) })

    expect(tab.compare({ view_ids: [11], context: { company: 5 } })).toBe(true)
    expect(tab.compare({ view_ids: [12], context: { company: 5 } })).toBe(false)
    expect(tab.compare({ view_ids: [11], context: { company: 6 } })).toBe(false)
    expect(tab.compare({ model: 'party.party', view_ids: [11], context: { company: 5 } })).toBe(false)
    expect(tab.compare({ view_ids: [11] })).toBe(false)
    expect(tab.state.commands?.reload).toBe(true)
    expect(tab.state.commands?.close).toBe(true)
    expect(tab.state.commands?.save).toBe(false)
    expect(tab.state.commands?.action).toBe(false)
  })

  it('reloads every pane and delegates record messages to linked domains', async () => {
    const { calls, session } = fixture()
    const tab = await createBoardWorkspaceTab({
      name: 'Dashboard', view_ids: [11], context: {},
    }, { session, createView: () => ({}) })
    const initialSearches = calls.filter(call => call.method === 'model.party.party.search').length

    await tab.runCommand('reload')
    expect(calls.filter(call => call.method === 'model.party.party.search')).toHaveLength(initialSearches + 1)

    const recordMessage = vi.spyOn(tab.board!, 'recordMessage')
    tab.recordMessage()
    expect(recordMessage).toHaveBeenCalledOnce()
  })
})
