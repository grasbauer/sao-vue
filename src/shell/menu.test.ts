// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import {
  flattenMenuEntries,
  getFavorites,
  globalSearch,
  globalSearchTabAttributes,
  loadMenuEntries,
  menuKeywordData,
  menuTabAttributes,
  setFavorite,
  startupActionIds,
} from './menu'

const menuAction = JSON.stringify({
  type: 'ir.action.act_window',
  name: 'Menu',
  res_model: 'ir.ui.menu',
  views: [[10, 'tree']],
  view_id: [10, 'tree'],
  pyson_context: '{"company": 1}',
  pyson_domain: '[["parent", "=", null]]',
  pyson_order: '[["sequence", "ASC"]]',
  pyson_search_value: '[]',
  domains: [],
  limit: 200,
})

function session(result: (request: RpcRequest) => RpcValue | Promise<RpcValue>) {
  return {
    database: 'fixture',
    context: { language: 'en' } as RpcObject,
    userId: 12,
    call: vi.fn(async request => result(request)),
  }
}

describe('menu service', () => {
  it('decodes the preference menu action into workspace attributes', async () => {
    const attributes = await menuTabAttributes(session(() => null), {
      pyson_menu: menuAction,
      actions: [],
    })
    expect(attributes).toMatchObject({
      model: 'ir.ui.menu',
      name: 'Menu',
      view_ids: [10],
      mode: ['tree'],
      domain: [['parent', '=', null]],
      order: [['sequence', 'ASC']],
      limit: 200,
    })
    expect(attributes.context).toMatchObject({ company: 1 })
  })

  it('loads nested menu rows with the upstream fields and preserves server-filtered rows', async () => {
    const rpc = session(async request => {
      if (request.method === 'model.ir.ui.menu.search_read') {
        expect(request.params).toEqual([
          [['parent', '=', null]], null, null, null,
          ['name', 'icon', 'favorite', 'childs'],
        ])
        return [
          { id: 1, name: 'Administration', icon: 'tryton-settings', favorite: false, childs: [2, 3] },
          { id: 4, name: 'Hidden elsewhere', icon: null, favorite: false, childs: [] },
        ]
      }
      if (request.method === 'model.ir.ui.menu.read') {
        expect(request.params?.[0]).toEqual([2, 3])
        return [
          { id: 2, name: 'Users', icon: 'tryton-users', favorite: true, childs: [] },
          { id: 3, name: 'Groups', icon: null, favorite: null, childs: [] },
        ]
      }
      throw new Error(`Unexpected RPC: ${request.method}`)
    })
    const loaded = await loadMenuEntries(rpc, {
      model: 'ir.ui.menu', domain: [['parent', '=', null]], context: {},
    })
    expect(loaded.entries).toEqual([
      {
        id: 1, name: 'Administration', icon: 'tryton-settings', favorite: false,
        children: [
          { id: 2, name: 'Users', icon: 'tryton-users', favorite: true, children: [] },
          { id: 3, name: 'Groups', icon: null, favorite: null, children: [] },
        ],
      },
      { id: 4, name: 'Hidden elsewhere', icon: null, favorite: false, children: [] },
    ])
  })

  it('flattens expanded menu entries and creates menu keyword data', () => {
    const entries = [{
      id: 1, name: 'Administration', icon: null, favorite: false,
      children: [{ id: 2, name: 'Users', icon: null, favorite: false, children: [] }],
    }]
    expect(flattenMenuEntries(entries, new Set([1])).map(({ entry, depth }) => [entry.id, depth])).toEqual([[1, 0], [2, 1]])
    expect(flattenMenuEntries(entries, new Set())).toHaveLength(1)
    expect(menuKeywordData('ir.ui.menu', 2)).toEqual({ model: 'ir.ui.menu', id: 2 })
  })

  it('gets, sets, and unsets favorites with upstream model methods', async () => {
    const calls: string[] = []
    const rpc = session(async request => {
      calls.push(request.method)
      if (request.method === 'model.ir.ui.menu.favorite.get') return [[2, 'Users', 'tryton-users']]
      return null
    })
    expect(await getFavorites(rpc, 'ir.ui.menu')).toEqual([{ id: 2, name: 'Users', icon: 'tryton-users' }])
    await setFavorite(rpc, 'ir.ui.menu', 2, true)
    await setFavorite(rpc, 'ir.ui.menu', 2, false)
    expect(calls).toEqual([
      'model.ir.ui.menu.favorite.get',
      'model.ir.ui.menu.favorite.set',
      'model.ir.ui.menu.favorite.unset',
    ])
  })

  it('maps global search rows and converts non-menu rows to shared tab attributes', async () => {
    const rpc = session(async request => {
      expect(request).toMatchObject({
        method: 'model.ir.model.global_search',
        params: ['Example', 1000, 'ir.ui.menu'],
        processException: false,
      })
      return [
        [0.9, 'party.party', 'Party', 4, 'Example Party', 'tryton-users'],
        [0.8, 'ir.ui.menu', 'Menu', 2, 'Administration / Users', 'tryton-users'],
      ]
    })
    const results = await globalSearch(rpc, 'Example', 'ir.ui.menu', { company: 1 })
    expect(results).toEqual([
      { model: 'party.party', modelName: 'Party', recordId: 4, recordName: 'Example Party', icon: 'tryton-users' },
      { model: 'ir.ui.menu', modelName: 'Menu', recordId: 2, recordName: 'Administration / Users', icon: 'tryton-users' },
    ])
    expect(globalSearchTabAttributes(results[0], { language: 'en' })).toMatchObject({
      model: 'party.party', res_id: 4, mode: ['form', 'tree'], name: 'Party',
      context: { language: 'en' },
    })
  })

  it('extracts startup actions from preferences', () => {
    expect(startupActionIds({ actions: [5, 8], pyson_menu: menuAction })).toEqual([5, 8])
    expect(startupActionIds({ pyson_menu: menuAction })).toEqual([])
  })
})
