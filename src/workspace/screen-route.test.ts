// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { Group, Model } from '../data'
import type { RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { ScreenController } from '../screens/controller'
import { decodeLegacyPath } from './route'

const tree = {
  type: 'tree', view_id: 17, arch: '<tree><field name="name"/></tree>',
  fields: { name: { name: 'name', type: 'char' } },
} as const
const form = {
  type: 'form', view_id: 29, arch: '<form><field name="name"/></form>',
  fields: { name: { name: 'name', type: 'char' } },
} as const

function setup() {
  const call = vi.fn<(request: RpcRequest) => Promise<RpcValue>>(async request => {
    throw new Error(`Unexpected RPC: ${request.method}`)
  })
  const model = new Model('party.party', { context: { language: 'en' }, call })
  const group = new Group(model, { context: { company: 1 } })
  const screen = new ScreenController(group, {
    viewIds: [17, 29],
    viewsPreload: { 17: tree, 29: form },
    domain: [['active', '=', true]],
    tabDomain: [['Open', [['state', '=', 'open']], true]],
    searchValue: [['name', 'ilike', '%A%']],
    search: {
      contextDomain: '[["company", "=", 1]]',
      contextModel: 'company.company',
    },
  })
  return { screen, group, call }
}

describe('screen route generation', () => {
  it('serializes searchable tree state into the legacy model route', async () => {
    const { screen } = setup()
    await screen.switchView()
    const path = screen.getUrl('Parties / Customers')
    expect(path.startsWith('model/party.party;')).toBe(true)
    expect(decodeLegacyPath(path)).toMatchObject({
      type: 'model', model: 'party.party',
      attributes: {
        name: 'Parties / Customers',
        domain: [['active', '=', true]],
        context: { company: 1 },
        context_domain: '[["company", "=", 1]]',
        context_model: 'company.company',
        search_value: [['name', 'ilike', '%A%']],
        tab_domain: [['Open', [['state', '=', 'open']], true]],
        view_ids: [17, 29],
      },
    })
  })

  it('serializes the current search after the initial deep-link search is consumed', async () => {
    const { screen, call } = setup()
    await screen.switchView()
    call.mockResolvedValueOnce([8])
    await screen.search({ text: 'Name: Beatrice' })
    const decoded = decodeLegacyPath(screen.getUrl('Parties'))
    if (decoded?.type !== 'model') throw new Error('Expected a model link')
    expect(decoded.attributes.search_value).toEqual([['name', 'ilike', '%Beatrice%']])
  })

  it('uses the positive form record id and rotates its view first', async () => {
    const { screen, group } = setup()
    await screen.switchView({ type: 'form' })
    const [record] = group.load([42])
    await screen.selectRecord(record)
    const path = screen.getUrl('Parties')
    expect(path.startsWith('model/party.party/42;')).toBe(true)
    expect(path).not.toContain('search_value=')
    expect(path).not.toContain('tab_domain=')
    const decoded = decodeLegacyPath(path)
    if (decoded?.type !== 'model') throw new Error('Expected a model link')
    expect(decoded.attributes.view_ids).toEqual([29, 17])

    await screen.switchView({ type: 'tree' })
    expect(decodeLegacyPath(screen.getUrl('Parties'))).toMatchObject({
      attributes: { view_ids: [17, 29] },
    })
  })
})
