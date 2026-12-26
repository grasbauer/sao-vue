import { describe, expect, it, vi } from 'vitest'
import { Group, Model } from '../data'
import type { SearchControllerOptions } from './controller'
import { SearchController } from './controller'
import { filterChips, filterText, withoutFilterChip } from './filters'
import { Eval, Encoder } from '../domain/pyson'
import type { RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'

const fields = {
  name: { string: 'Name', type: 'char' },
  quantity: { string: 'Quantity', type: 'integer' },
}

function setup(options: SearchControllerOptions = {}) {
  const call = vi.fn<(request: RpcRequest) => Promise<RpcValue>>()
  const model = new Model('product.product', { context: { language: 'en' }, call })
  const group = new Group(model, { context: { company: 2 } })
  const search = new SearchController(group, { fields, limit: 2, ...options })
  return { call, group, search }
}

describe('Screen search', () => {
  it('combines user, action, inactive, view, context and tab domains in Sao order', async () => {
    const base = [['company', '=', 2]] as const
    const view: NonNullable<SearchControllerOptions['viewDomain']> = () => [['visible', '=', true]]
    const tab = { label: 'Open', domain: [['state', '=', 'open']], count: true } as const
    const { call, group, search } = setup({
      domain: [['company', '=', 2]], viewDomain: view, canShowInactive: true, contextModel: 'company.company',
      contextDomain: new Encoder().encode([['organization', '=', new Eval('company', 0)]]),
      tabs: [{ ...tab, domain: [['state', '=', 'open']] }],
      order: [['name', 'DESC']],
    })
    call.mockResolvedValueOnce([7]).mockResolvedValueOnce(101)
    const user = [['name', 'ilike', '%bolts%']]
    const screen = ['AND', ['AND', [['AND', user, base], ['active', '=', false]], view()],
      [['organization', '=', 2]]]
    const context = { language: 'en', company: 2, context_model: 'company.company' }
    const page = await search.search({ text: 'name: bolts', inactive: true })
    expect(call.mock.calls).toEqual([
      [{ method: 'model.product.product.search', params: [['AND', screen, tab.domain], 0, 2, [['name', 'DESC']]],
        context: { ...context, active_test: false } }],
      [{ method: 'model.product.product.search_count', params: [['AND', tab.domain, screen], 0, 1000], context }],
    ])
    expect(page).toMatchObject({ text: 'Name: bolts', ids: [7], inactive: true, tabCounts: [101] })
    expect(group.records.map(record => record.id)).toEqual([7])
    expect(group.context).not.toHaveProperty('active_test')
    expect(search.searchDomain('name: bolts')).toEqual(['AND', screen, tab.domain])
    expect(search.searchDomain('name: bolts', false)).toEqual(screen)
    const text = 'Name: bolts | Name: washers Quantity: >=2'
    const parser = search.parser
    const chips = filterChips(parser, text)
    expect(chips).toHaveLength(2)
    expect(chips.map(({ label }) => label)).toEqual(['(Name: bolts | Name: washers)', 'Quantity: >=2'])
    expect(parser.parse(withoutFilterChip(parser, text, chips[0]!.index))).toEqual([['quantity', '>=', 2]])
    const alternatives = 'Name: bolts | Name: washers'
    expect(filterChips(parser, alternatives)).toEqual([{ index: 0, label: alternatives }])
    expect(withoutFilterChip(parser, alternatives, 0)).toBe('')
    expect(filterChips(parser, '')).toEqual([])
    expect(filterChips(parser, 'Name: \\')).toEqual([])
    const relation = setup({
      fields: { party: { string: 'Party', type: 'many2one', relation_fields: { name: fields.name } } },
    }).search.parser
    expect(relation.parse(filterText(relation, { 'party.name': 'Ada' }, 'en')))
      .toEqual([['party.name', 'ilike', '%Ada%']])
  })

  it('caps count requests, preserves a page for equivalent search text, and backs up if a page vanishes', async () => {
    const { call, group, search } = setup()
    call.mockResolvedValueOnce([1, 2]).mockResolvedValueOnce(5)
      .mockResolvedValueOnce([3, 4]).mockResolvedValueOnce(5)
      .mockResolvedValueOnce([3, 4])
      .mockResolvedValueOnce([5])
      .mockResolvedValueOnce([3, 4]).mockResolvedValueOnce(5)
      .mockResolvedValueOnce([]).mockResolvedValueOnce([3, 4]).mockResolvedValueOnce(4)
      .mockResolvedValueOnce([8])
    expect(await search.search({ text: 'Name: bolt Quantity: >=2' }))
      .toMatchObject({ count: 5, offset: 0, hasPrevious: false, hasNext: true })
    expect(await search.search({ page: 'next', text: 'Quantity: >=2 Name: bolt' }))
      .toMatchObject({ count: 5, offset: 2, hasPrevious: true, hasNext: true })
    await expect(search.findIds()).resolves.toEqual([3, 4])
    expect(await search.search({ page: 'next' }))
      .toMatchObject({ count: 5, offset: 4, ids: [5], hasPrevious: true, hasNext: false })
    expect(await search.search({ page: 'previous' }))
      .toMatchObject({ count: 5, offset: 2, hasPrevious: true, hasNext: true })
    expect(await search.search({ page: 'next' }))
      .toMatchObject({ count: 4, offset: 2, hasPrevious: true, hasNext: false })
    expect(await search.search({ text: 'Quantity: >=3' }))
      .toMatchObject({ count: 1, offset: 0, hasPrevious: false, hasNext: false })
    expect(call.mock.calls.map(([{ params }]) => params?.slice(1))).toEqual([
      [0, 2, null], [0, 200], [2, 2, null], [0, 202], [2, 2, null], [4, 2, null],
      [2, 2, null], [0, 202], [4, 2, null], [2, 2, null], [0, 202], [0, 2, null],
    ])
    expect(group.records.map(record => record.id)).toEqual([8])
  })

  it('loads the ordered search page containing a saved record', async () => {
    const domain: SearchControllerOptions['domain'] = [['company', '=', 2]]
    const order = [['name', 'DESC']] as const
    const { call, group, search } = setup({ domain, order })
    call.mockResolvedValueOnce([1, 2]).mockResolvedValueOnce([4])
      .mockResolvedValueOnce([3, 4]).mockResolvedValueOnce(5)
    await expect(search.search({ containingRecordId: 4 }))
      .resolves.toMatchObject({ ids: [3, 4], count: 5, offset: 2, hasPrevious: true, hasNext: true })
    expect(call.mock.calls.map(([{ params }]) => params)).toEqual([
      [domain, 0, 2, order], [['AND', domain, ['id', '=', 4]], null, 1, null],
      [domain, 2, 2, order], [domain, 0, 202],
    ])
    expect(group.records.map(record => record.id)).toEqual([3, 4])

    const page = search.page
    call.mockResolvedValueOnce([1, 2]).mockResolvedValueOnce([])
    await expect(search.search({ containingRecordId: 8 })).resolves.toBeUndefined()
    expect(search.page).toBe(page)
    expect(group.records.map(record => record.id)).toEqual([3, 4])
  })

  it('uses the initial domain directly and leaves the screen intact for an ids-only lookup', async () => {
    const initialDomain = [['name', 'ilike', '%bolt%']] as const
    const { call, group, search } = setup({ initialDomain: [['name', 'ilike', '%bolt%']], limit: null })
    call.mockResolvedValueOnce([1, 2]).mockResolvedValueOnce([4])
    expect(await search.search({ inactive: true })).toMatchObject({
      text: 'Name: bolt', count: 2, inactive: false, hasNext: false,
    })
    expect(await search.findIds('Name: nut')).toEqual([4])
    expect(call.mock.calls.map(([request]) => request.params)).toEqual([
      [initialDomain, 0, null, null], [[['name', 'ilike', '%nut%']], 0, null, null],
    ])
    expect(group.records.map(record => record.id)).toEqual([1, 2])
  })

  it('discards results when another search wins the race', async () => {
    const { call, group, search } = setup()
    let resolveOld!: (value: RpcValue) => void
    const old = new Promise<RpcValue>(resolve => { resolveOld = resolve })
    call.mockReturnValueOnce(old).mockResolvedValueOnce([9])
    const previous = search.search({ text: 'old' })
    await search.search({ text: 'new' })
    resolveOld([3])
    expect(await previous).toBeUndefined()
    expect(group.records.map(record => record.id)).toEqual([9])
  })
})
