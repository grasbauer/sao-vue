/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it } from 'vitest'
import { DateOnly } from '../core/values/temporal'
import {
  decodeLegacyPath,
  decodeWorkspaceHash,
  encodeModelPath,
  rotateViewIds,
  splitWorkspaceHash,
  workspaceHash,
} from './route'

describe('workspace route codec', () => {
  it('round-trips model deep links with RPC values and legacy parameter order', () => {
    const state = {
      model: 'party.party',
      domain: [['name', 'ilike', '%Müller%'], ['active', '=', true]] as never,
      contextDomain: '[["company", "=", 1]]',
      context: { company: 1, date: new DateOnly({ year: 2024, month: 1, day: 29 }) },
      contextModel: 'company.company',
      name: 'Parties / Customers',
      viewIds: [11, 12],
      viewType: 'tree' as const,
      tabDomain: [['Open', [['state', '=', 'open']], true]],
      searchValue: [['name', 'ilike', '%Müller%']],
    }
    const path = encodeModelPath(state)
    expect(path.startsWith('model/party.party;')).toBe(true)
    expect(path).toContain('domain=')
    expect(path).toContain('context_domain=')
    expect(path).toContain('context=')
    expect(path).toContain('context_model=company.company')
    expect(path).toContain('name=')
    expect(path).toContain('tab_domain=')
    expect(path).toContain('search_value=')
    expect(path).toContain('views=%5B11%2C12%5D')

    const decoded = decodeLegacyPath(path)
    expect(decoded).toMatchObject({
      type: 'model',
      model: 'party.party',
      resId: undefined,
      attributes: {
        model: 'party.party',
        name: 'Parties / Customers',
        context_domain: '[["company", "=", 1]]',
        context_model: 'company.company',
        view_ids: [11, 12],
      },
    })
    if (decoded?.type !== 'model') throw new Error('Expected a model link')
    expect(decoded.attributes.context?.date).toBeInstanceOf(DateOnly)
    expect(decoded.attributes.domain).toEqual(state.domain)
    expect(decoded.attributes.search_value).toEqual(state.searchValue)
    expect(decoded.attributes.tab_domain).toEqual(state.tabDomain)
  })

  it('encodes record form links and rotates the current view first for round-trip order', () => {
    expect(rotateViewIds([11, 12, 13], 12)).toEqual([12, 13, 11])
    const path = encodeModelPath({
      model: 'party.party', recordId: 42, viewType: 'form', viewIds: rotateViewIds([11, 12, 13], 12),
    })
    expect(path).toBe('model/party.party/42;views=%5B12%2C13%2C11%5D')
    expect(decodeLegacyPath(path)).toMatchObject({
      type: 'model', resId: 42,
      attributes: { res_id: 42, mode: ['form', 'tree'], view_ids: [12, 13, 11] },
    })
  })

  it('decodes wizard, report and external URL routes and rejects malformed input', () => {
    expect(decodeLegacyPath('wizard/party.erase;data=%7B%22ids%22%3A%5B1%5D%7D&window=true&name=%22Erase%22')).toEqual({
      type: 'wizard', action: 'party.erase', data: { ids: [1] }, directPrint: false,
      name: 'Erase', window: true, context: {},
    })
    expect(decodeLegacyPath('report/party.label;data=%7B%22ids%22%3A%5B1%5D%7D&direct_print=true')).toEqual({
      type: 'report', name: 'party.label', data: { ids: [1] }, directPrint: true, context: {},
    })
    expect(decodeLegacyPath('url;url=%22https%3A%2F%2Fexample.test%2Frecord%22')).toEqual({
      type: 'url', url: 'https://example.test/record',
    })
    expect(decodeLegacyPath('model/')).toBeNull()
    expect(decodeLegacyPath('model/party.party/not-a-number')).toBeNull()
    expect(decodeLegacyPath('url;url=%7Bbroken')).toBeNull()
    expect(decodeLegacyPath('unknown/party.party')).toBeNull()
  })

  it('splits database-qualified hashes without losing encoded database names', () => {
    expect(workspaceHash('demo database', 'model/party.party')).toBe('#demo%20database/model/party.party')
    expect(splitWorkspaceHash('#demo%20database/model/party.party')).toEqual({
      database: 'demo database', path: 'model/party.party',
    })
    expect(splitWorkspaceHash('#demo%20database')).toEqual({ database: 'demo database', path: '' })
    expect(decodeWorkspaceHash('#demo%20database/model/party.party/4')).toMatchObject({
      type: 'model', model: 'party.party', resId: 4,
    })
    expect(splitWorkspaceHash('#demo%ZZ/model')).toBeNull()
  })
})
