import { expect, test } from 'vitest'
import { DateOnly, DateTime } from '../core/values/temporal'
import { canonicalizeDomain, evaluateDomain, extractReferenceModels, filterLeaf, inverseLeaf,
  invertDomain, localizeDomain, mergeDomain, prepareReferenceDomain, uniqueValue } from './index'
import type { Domain, DomainGroup } from './index'

test('reference domain: group values by model, with wildcards overriding concrete IDs', () => {
  const domain: Domain = [
    ['origin', 'in', ['party.party,3', ['sale.sale', 7], ['party.party', '%'], 'sale.sale,9']],
    ['origin', 'not in', ['party.party,%', 'sale.sale,4']],
    ['state', '=', 'draft'],
  ]
  const prepared = prepareReferenceDomain(domain, 'origin')
  expect(prepared).toEqual([
    ['OR', ['origin.id', '!=', null, 'party.party'], ['origin.id', 'in', [7, 9], 'sale.sale']],
    ['AND', ['origin', 'not like', 'party.party,%'], ['origin.id', 'not in', [4], 'sale.sale']],
    ['state', '=', 'draft'],
  ])
  expect(extractReferenceModels(prepared, 'origin')).toEqual(['party.party', 'sale.sale'])
  expect(prepareReferenceDomain([['origin', 'in', ['sale.sale,7', 'invalid']]], 'origin'))
    .toEqual([[]])
})

test('reference domain: invert, filter by target and localize for a related model', () => {
  const domain: DomainGroup = [
    ['origin.id', 'in', [7], 'sale.sale'],
    ['state', '=', 'draft'],
  ]
  const inverted = invertDomain(domain, 'origin', { state: 'draft' })
  expect(inverted).toEqual([['origin.id', 'in', [7], 'sale.sale']])
  if (typeof inverted === 'boolean') throw new TypeError('Expected a reference constraint')
  expect(uniqueValue(inverted)).toEqual([true, 'origin.id', ['sale.sale', 7]])
  expect(localizeDomain(filterLeaf(inverted, 'origin', 'sale.sale'), 'origin', true))
    .toEqual([['id', 'in', [7]]])
  expect(filterLeaf(inverted, 'origin', 'party.party')).toEqual([['id', '=', null]])
  expect(filterLeaf(inverted, 'origin', null)).toEqual([['id', '=', null]])
})

test('reference domain: preserve hierarchy targets through inverse and localize', () => {
  const domain: Domain = ['OR',
    ['origin', 'child_of', [1], 'parent'],
    ['origin.parent', 'not child_of', [2], 'sale.sale'],
  ]
  expect(inverseLeaf(domain)).toEqual(['OR',
    ['parent', 'child_of', [1], 'parent'],
    ['origin.parent', 'not child_of', [2], 'sale.sale'],
  ])
  expect(localizeDomain(domain, 'origin', true)).toEqual(['OR',
    ['parent', 'child_of', [1]],
    ['parent', 'not child_of', [2], 'sale.sale'],
  ])
})

test('domain reference: missing operands and dotted relationship evaluation', () => {
  expect(evaluateDomain(['amount', '>', 3], {})).toBeUndefined()
  expect(evaluateDomain([['amount', '>', 3]], {})).toBe(false)
  expect(evaluateDomain([['party.name', '=', 'A']], { party: 3 })).toBe(true)
  expect(evaluateDomain([['party.name', '=', 'A']], { party: null })).toBe(false)
  expect(evaluateDomain(['AND'], {})).toBe(true)
  expect(evaluateDomain(['OR'], {})).toBe(false)
})

test('domain reference: legacy coercion of nested empty boolean markers', () => {
  expect(evaluateDomain(['OR', ['AND'], ['amount', '=', 1]], { amount: 2 })).toBe(false)
  expect(mergeDomain([['OR']])).toEqual(['OR'])
})

test('domain reference: direct temporal equality differs from legacy array comparison', () => {
  const first = new DateOnly({ year: 2020, month: 6, day: 15 })
  const second = new DateOnly({ year: 2020, month: 6, day: 16 })
  const midnight = DateTime.fromUTC({ year: 2020, month: 6, day: 15 })
  expect(evaluateDomain([['day', '=', first]], { day: second })).toBe(false)
  expect(evaluateDomain([['day', '=', first]], { day: midnight })).toBe(false)
  expect(evaluateDomain([['day', '<', second]], { day: first })).toBe(true)
  expect(canonicalizeDomain([['day', '=', first], ['day', '=', second]]))
    .toEqual([['day', '=', first]])
})
