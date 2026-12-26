// Assertions ported from Tryton's sao/tests/sao.js; see COPYRIGHT and LICENSE.
import { readFileSync } from 'node:fs'
import { afterAll, expect, test } from 'vitest'
import { Decimal } from '../core/values/decimal'
import { canonicalizeDomain, concatDomains, evaluateDomain, extractReferenceModels, invertDomain,
  localizeDomain, mergeDomain, parseDomain, prepareReferenceDomain, simplifyDomain, sortDomain, uniqueValue } from './index'
import type { Domain, DomainContext, DomainGroup, DomainLeaf } from './index'

const completed: string[] = []
function port(name: string, run: () => void) {
  test(name, () => {
    run()
    completed.push(name)
  })
}

afterAll(() => {
  const rig = new URL('../../../../test-rig/oracle/', import.meta.url)
  const rows = (file: string) => readFileSync(new URL(file, rig), 'utf8').trim().split('\n').slice(1)
  const upstream = rows('upstream-cases.tsv').filter(row => /\tDomainInversion[ .]/.test(row))
  const mapping = rows('domain-inversion-ports.tsv').map(row => row.split('\t'))
  expect(upstream).toHaveLength(22)
  expect(mapping.map(([line, name]) => [line, name].join('\t')).sort()).toEqual(upstream.sort())
  const ids = mapping.map(([, , id]) => id)
  expect(new Set(ids).size).toBe(22)
  expect(completed.sort()).toEqual(ids.sort())
})

port('DomainInversion simple_inversion', () => {
  let domain: DomainGroup = [['x', '=', 3]]
  let context: DomainContext
  expect(invertDomain(domain, 'x'), 'invertDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['x', '=', 3]])

  domain = []
  expect(invertDomain(domain, 'x'), 'invertDomain(' + JSON.stringify(domain) + ', \'x\')').toBe(true)
  expect(invertDomain(domain, 'y'), 'invertDomain(' + JSON.stringify(domain) + ', \'y\')').toBe(true)
  context = {x: 5}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {x: 7}
  expect(invertDomain(domain, 'z', context), 'invertDomain(' + JSON.stringify(domain) + ', \'z\', ' +
      JSON.stringify(context) + ')').toBe(true)

  domain = [['x.id', '>', 5]]
  expect(invertDomain(domain, 'x'), 'invertDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['x.id', '>', 5]])
})

port('DomainInversion unconstrained_inversion', () => {
  const domain: DomainGroup = [['x', '=', 3], ['y', 'in', ['a', 'b']]]
  expect(invertDomain(domain, 'x'), `invertDomain(${domain}, 'x')`).toEqual([['x', '=', 3]])
  expect(invertDomain(domain, 'x', {'y': 'a'}), `invertDomain(${domain}, 'x', {'y': 'a'})`).toEqual([['x', '=', 3]])
  expect(invertDomain(domain, 'x', {'y': 'c'}), `invertDomain(${domain}, 'x', {'y': 'c'})`).toBe(false)
})

port('DomainInversion constrained_equal_inversion', () => {
  const domain: DomainGroup = [['x', '=', 3], ['y', '=', 'a']]
  expect(invertDomain(domain, 'x'), `invertDomain(${domain}, 'x')`).toEqual([['x', '=', 3]])
  expect(invertDomain(domain, 'x', {'y': 'a'}), `invertDomain(${domain}, 'x', {'y': 'a'})`).toEqual([['x', '=', 3]])
  expect(invertDomain(domain, 'x', {'y': 'c'}), `invertDomain(${domain}, 'x', {'y': 'c'})`).toEqual([['x', '=', 3]])
})

port('DomainInversion constrained_in_inversion', () => {
  const domain: DomainGroup = [['x', '=', 3], ['y', 'in', ['a']]]
  expect(invertDomain(domain, 'x'), `invertDomain(${domain}, 'x')`).toEqual([['x', '=', 3]])
  expect(invertDomain(domain, 'x', {'y': 'a'}), `invertDomain(${domain}, 'x', {'y': 'a'})`).toEqual([['x', '=', 3]])
  expect(invertDomain(domain, 'x', {'y': 'c'}), `invertDomain(${domain}, 'x', {'y': 'c'})`).toEqual([['x', '=', 3]])
})

port('DomainInversion and_inversion', () => {
  let domain: DomainGroup = [['x', '=', 3], ['y', '>', 5]]
  let context: DomainContext
  expect(invertDomain(domain, 'x'), 'invertDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['x', '=', 3]])
  context = {y: 4}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(false)
  context = {y: 6}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toEqual([['x', '=', 3]])

  domain = [['x', '=', 3], ['y', '=', 5]]
  expect(invertDomain(domain, 'z'), 'invertDomain(' + JSON.stringify(domain) + ', \'z\')').toBe(true)
  context = {x: 2, y: 7}
  expect(invertDomain(domain, 'z', context), 'invertDomain(' + JSON.stringify(domain) + ', \'z\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: null}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toEqual([['x', '=', 3]])

  domain = [['x.id', '>', 5], ['y', '<', 3]]
  expect(invertDomain(domain, 'y'), 'invertDomain(' + JSON.stringify(domain) + ', \'y\')').toEqual([['y', '<', 3]])
  context = {x: 3}
  expect(invertDomain(domain, 'y', context), 'invertDomain(' + JSON.stringify(domain) + ', \'y\', ' +
      JSON.stringify(context) + ')').toEqual([['y', '<', 3]])
  expect(invertDomain(domain, 'x'), 'invertDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['x.id', '>', 5]])
})

port('DomainInversion or_inversion', () => {
  let domain: DomainGroup = ['OR', ['x', '=', 3], ['y', '>', 5], ['z', '=', 'abc']]
  let context: DomainContext
  expect(invertDomain(domain, 'x'), 'invertDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual(true)
  context = {y: 4}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toEqual(true)
  context = {y: 4, z: 'ab'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toEqual([['x', '=', 3]])
  context = {y: 7}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: 7, z: 'b'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {z: 'abc'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: 4, z: 'abc'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)

  domain = ['OR', ['x', '=', 3], ['y', '=', 5]]
  context = {y: null}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toEqual([['x', '=', 3]])

  domain = ['OR', ['x', '=', 3], ['y', '>', 5]]
  expect(invertDomain(domain, 'z'), 'invertDomain(' + JSON.stringify(domain) + ', \'z\')').toBe(true)

  domain = ['OR', ['x.id', '>', 5], ['y', '<', 3]]
  expect(invertDomain(domain, 'y'), 'invertDomain(' + JSON.stringify(domain) + ', \'y\',)').toEqual(true)
  context = {z: 4}
  expect(invertDomain(domain, 'y', context), 'invertDomain(' + JSON.stringify(domain) + ', \'y\', ' +
      JSON.stringify(context) + ')').toEqual(true)
  context = {x: 3}
  expect(invertDomain(domain, 'y', context), 'invertDomain(' + JSON.stringify(domain) + ', \'y\', ' +
      JSON.stringify(context) + ')').toBe(true)

  domain = ['OR', ['length', '>', 5], ['language.code', '=', 'de_DE']]
  context = {length: 0, name: 'n'}
  expect(invertDomain(domain, 'length', context), 'invertDomain(' + JSON.stringify(domain) + ', \'length\', ' +
      JSON.stringify(context) + ')').toEqual(true)
})

port('DomainInversion orand_inversion', () => {
  const domain: DomainGroup = ['OR', [['x', '=', 3], ['y', '>', 5], ['z', '=', 'abc']],
  [['x', '=', 4]], [['y', '>', 6]]]
  let context: DomainContext
  expect(invertDomain(domain, 'x'), 'invertDomain(' + JSON.stringify(domain) + ', \'x\')').toBe(true)
  context = {y: 4}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toEqual(true)
  context = {z: 'abc', y: 7}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: 7}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {z: 'ab'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
})

port('DomainInversion andor_inversion', () => {
  const domain: DomainGroup = [['OR', ['x', '=', 4], ['y', '>', 6]], ['z', '=', 3]]
  let context: DomainContext
  expect(invertDomain(domain, 'z'), 'invertDomain(' + JSON.stringify(domain) + ', \'z\')').toEqual([['z', '=', 3]])
  context = {z: 3}
  expect(invertDomain(domain, 'z', context), 'invertDomain(' + JSON.stringify(domain) + ', \'z\', ' +
      JSON.stringify(context) + ')').toEqual([['z', '=', 3]])
  context = {x: 5, y: 5}
  expect(invertDomain(domain, 'z', context), 'invertDomain(' + JSON.stringify(domain) + ', \'z\', ' +
      JSON.stringify(context) + ')').toEqual([['z', '=', 3]])
  context = {x: 5, y: 7}
  expect(invertDomain(domain, 'z', context), 'invertDomain(' + JSON.stringify(domain) + ', \'z\', ' +
      JSON.stringify(context) + ')').toEqual([['z', '=', 3]])
})

port('DomainInversion andand_invertion', () => {
  let domain: DomainGroup = [[['x', '=', 4], ['y', '>', 6]], ['z', '=', 3]]
  let context: DomainContext
  expect(invertDomain(domain, 'z'), 'invertDomain(' + JSON.stringify(domain) + ', \'z\')').toEqual([['z', '=', 3]])
  context = {x: 5}
  expect(invertDomain(domain, 'z', context), 'invertDomain(' + JSON.stringify(domain) + ', \'z\', ' +
      JSON.stringify(context) + ')').toEqual([['z', '=', 3]])
  context = {y: 5}
  expect(invertDomain(domain, 'z', context), 'invertDomain(' + JSON.stringify(domain) + ', \'z\', ' +
      JSON.stringify(context) + ')').toEqual([['z', '=', 3]])
  context = {x: 4, y: 7}
  expect(invertDomain(domain, 'z', context), 'invertDomain(' + JSON.stringify(domain) + ', \'z\', ' +
      JSON.stringify(context) + ')').toEqual([['z', '=', 3]])

  domain = [[['x', '=', 4], ['y', '>', 6], ['z', '=', 2]],
  ['w', '=', 2]]
  context = {x: 4}
  expect(invertDomain(domain, 'z', context), 'invertDomain(' + JSON.stringify(domain) + ', \'z\', ' +
      JSON.stringify(context) + ')').toEqual([['z', '=', 2]])
})

port('DomainInversion oror_invertion', () => {
  const domain: DomainGroup = ['OR', ['OR', ['x', '=', 3], ['y', '>', 5]],
  ['OR', ['x', '=', 2], ['z', '=', 'abc']],
  ['OR', ['y', '=', 8], ['z', '=', 'y']]]
  let context: DomainContext
  expect(invertDomain(domain, 'x'), 'invertDomain(' + JSON.stringify(domain) + ', \'x\')').toBe(true)
  context = {y: 4}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {z: 'ab'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: 7}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {z: 'abc'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {z: 'y'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: 8}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: 8, z: 'b'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: 4, z: 'y'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: 7, z: 'abc'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toBe(true)
  context = {y: 4, z: 'b'}
  expect(invertDomain(domain, 'x', context), 'invertDomain(' + JSON.stringify(domain) + ', \'x\', ' +
      JSON.stringify(context) + ')').toEqual(['OR', ['x', '=', 3], ['x', '=', 2]])
})

port('DomainInversion parse', () => {
  let domain = parseDomain([['x', '=', 5]])
  expect(domain.variables.sort()).toEqual(['x'].sort())
  domain = parseDomain(['OR', ['x', '=', 4], ['y', '>', 6]])
  expect(domain.variables.sort()).toEqual(['x', 'y'].sort())
  domain = parseDomain([['OR', ['x', '=', 4], ['y', '>', 6]], ['z', '=', 3]])
  expect(domain.variables.sort()).toEqual(['x', 'y', 'z'].sort())
  domain = parseDomain([[['x', '=', 4], ['y', '>', 6]], ['z', '=', 3]])
  expect(domain.variables.sort()).toEqual(['x', 'y', 'z'].sort())
})

port('DomainInversion simplify', () => {
  const cases: [Domain, Domain][] = [
      [[['x', '=', 3]], [['x', '=', 3]]],
      [[[['x', '=', 3]]], [['x', '=', 3]]],
      [
        [[['x', '=', 3], ['y', '=', 4]]],
        [['x', '=', 3], ['y', '=', 4]]],
      [['OR', ['x', '=', 3]], [['x', '=', 3]]],
      [
        ['OR', [['x', '=', 3]], [['y', '=', 5]]],
        ['OR', ['x', '=', 3], ['y', '=', 5]]],
      [
        ['OR', ['x', '=', 3], ['AND', ['y', '=', 5]]],
        ['OR', ['x', '=', 3], ['y', '=', 5]]],
      [
        ['OR', ['x', '=', 1], ['OR', ['x', '=', 2], ['x', '=', 3]]],
        ['OR', ['x', '=', 1], ['x', '=', 2], ['x', '=', 3]]],
      [[['x', '=', 3], ['OR']], [['x', '=', 3]]],
      [['OR', ['x', '=', 3], []], []],
      [['OR', ['x', '=', 3], ['OR']], []],
      [[['x', '=', 3], []], [['x', '=', 3]]],
      [[['x', '=', 3], ['AND']], [['x', '=', 3]]],
      [['AND'], []],
      [['OR'], []]
  ]
  for (const [domain, result] of cases) {
    expect(simplifyDomain(domain), 'simplifyDomain(' + JSON.stringify(domain) + ')').toEqual(result)
  }
})

port('DomainInversion simplify deduplicate', () => {
  const clause: DomainLeaf = ['x', '=', 3]
  const another: DomainLeaf = ['y', '=', 4]
  const third: DomainLeaf = ['z', '=', 5]
  const cases: [Domain, Domain][] = [
      [[], []],
      [['OR', []], []],
      [['AND', []], []],
      [[clause], [clause]],
      [['OR', clause], [clause]],
      [[clause, clause], [clause]],
      [['OR', clause, clause], [clause]],
      [[clause, [clause, clause]], [clause]],
      [[clause, another], [clause, another]],
      [['OR', clause, another], ['OR', clause, another]],
      [[clause, clause, another], [clause, another]],
      [[clause, [clause, clause], another], [clause, another]],
      [[clause, clause, another, another], [clause, another]],
      [[clause, another, clause, another], [clause, another]],
      [
        ['AND', ['OR', clause, another], third],
        ['AND', ['OR', clause, another], third]],
  ]
  for (const [domain, result] of cases) {
    expect(simplifyDomain(domain), 'simplifyDomain(' + JSON.stringify(domain) + ')').toEqual(result)
  }
})

port('DomainInversion merge', () => {
  const cases: [Domain, Domain][] = [
    [[['x', '=', 6], ['y', '=', 7]],
      ['AND', ['x', '=', 6], ['y', '=', 7]]],
    [['AND', ['x', '=', 6], ['y', '=', 7]],
      ['AND', ['x', '=', 6], ['y', '=', 7]]],
    [[['z', '=', 8], ['AND', ['x', '=', 6], ['y', '=', 7]]],
      ['AND', ['z', '=', 8], ['x', '=', 6], ['y', '=', 7]]],
    [['OR', ['x', '=', 1], ['y', '=', 2], ['z', '=', 3]],
      ['OR', ['x', '=', 1], ['y', '=', 2], ['z', '=', 3]]],
    [['OR', ['x', '=', 1], ['OR', ['y', '=', 2], ['z', '=', 3]]],
      ['OR', ['x', '=', 1], ['y', '=', 2], ['z', '=', 3]]],
    [['OR', ['x', '=', 1], ['AND', ['y', '=', 2], ['z', '=', 3]]],
      ['OR', ['x', '=', 1], ['AND', ['y', '=', 2], ['z', '=', 3]]]],
    [[['z', '=', 8], ['OR', ['x', '=', 6], ['y', '=', 7]]],
      ['AND', ['z', '=', 8], ['OR', ['x', '=', 6], ['y', '=', 7]]]],
    [['AND', ['OR', ['a', '=', 1], ['b', '=', 2]],
        ['OR', ['c', '=', 3], ['AND', ['d', '=', 4], ['d2', '=', 6]]],
        ['AND', ['d', '=', 5], ['e', '=', 6]], ['f', '=', 7]],
      ['AND', ['OR', ['a', '=', 1], ['b', '=', 2]],
      ['OR', ['c', '=', 3], ['AND', ['d', '=', 4], ['d2', '=', 6]]],
      ['d', '=', 5], ['e', '=', 6], ['f', '=', 7]]]
  ]
  for (const [domain, result] of cases) {
    expect(mergeDomain(domain), 'mergeDomain(' + JSON.stringify(domain) + ')').toEqual(result)
  }
})

port('DomainInversion concat', () => {
  const domain1: DomainGroup = [['a', '=', 1]]
  const domain2: DomainGroup = [['b', '=', 2]]

  expect(concatDomains([domain1, domain2]), 'compare(' + JSON.stringify([domain1, domain2]) + ')').toEqual(['AND', ['a', '=', 1], ['b', '=', 2]])
  expect(concatDomains([[], domain1]), 'compare(' + JSON.stringify([[], domain1]) + ')').toEqual(domain1)
  expect(concatDomains([domain2, []]), 'compare(' + JSON.stringify([domain2, []]) + ')').toEqual(domain2)
  expect(concatDomains([[], []]), 'compare(' + JSON.stringify([[], []]) + ')').toEqual([])
  expect(concatDomains([domain1, domain2], 'OR'), 'compare(' + JSON.stringify([domain1, domain2]) + ', \'OR\')').toEqual(['OR', ['a', '=', 1], ['b', '=', 2]])
})

port('DomainInversion unique_value', () => {
  let domain: DomainGroup = [['a', '=', 1]]
  expect(uniqueValue(domain)).toEqual([true, 'a', 1])
  domain = [['a', '!=', 1]]
  expect(!uniqueValue(domain)[0]).toBe(true)
  domain = [['a', '=', 1], ['a', '=', 2]]
  expect(!uniqueValue(domain)[0]).toBe(true)
  domain = [['a.b', '=', 1]]
  expect(!uniqueValue(domain)[0]).toBe(true)
  domain = [['a.id', '=', 1, 'model']]
  expect(uniqueValue(domain)).toEqual([true, 'a.id', ['model', 1]])
  domain = [['a.b.id', '=', 1, 'model']]
  expect(uniqueValue(domain)).toEqual([false, null, null])
  expect(uniqueValue(domain, false)).toEqual([false, null, null])
  domain = [['a', 'in', [1]]]
  expect(uniqueValue(domain)).toEqual([true, 'a', 1])
  expect(uniqueValue(domain, false)).toEqual([false, null, null])
  domain = [['a', 'in', [1, 2]]]
  expect(uniqueValue(domain)).toEqual([false, null, null])
  domain = [['a', 'in', []]]
  expect(uniqueValue(domain)).toEqual([false, null, null])
  domain = [['a.b', 'in', [1]]]
  expect(uniqueValue(domain)).toEqual([false, null, null])
  domain = [['a.id', 'in', [1], 'model']]
  expect(uniqueValue(domain)).toEqual([true, 'a.id', ['model', 1]])
  expect(uniqueValue(domain, false)).toEqual([false, null, null])
})

port('DomainInversion evaldomain', () => {
  const today = new Date(Date.UTC(2020, 6, 15))
  const now = new Date(Date.UTC(2020, 6, 15, 12, 30))

  const cases: [Domain, DomainContext, boolean][] = [
    [[['x', '=', 42]], {'x': 42}, true],
    [[['x', '=', 42]], {'x': new Decimal('42')}, true],
    [[['x', '=', 42]], {'x': 0}, false],
    [[['x', '=', 42]], {'x': new Decimal('0')}, false],
    [[['x', '=', 42]], {'x': null}, false],
    [[['x', '=', new Decimal('42')]], {'x': 42}, true],
    [[['x', '=', new Decimal('42')]], {'x': new Decimal('42')}, true],
    [[['x', '=', new Decimal('42')]], {'x': 0}, false],
    [[['x', '=', new Decimal('42')]], {'x': new Decimal('0')}, false],
    [[['x', '=', new Decimal('42')]], {'x': null}, false],
    [[['x', '=', 0]], {'x': 0}, true],
    [[['x', '=', 0]], {'x': new Decimal('0')}, true],
    [[['x', '=', 0]], {'x': null}, false],
    [[['x', '=', new Decimal('0')]], {'x': 0}, true],
    [[['x', '=', new Decimal('0')]], {'x': new Decimal('0')}, true],
    [[['x', '=', new Decimal('0')]], {'x': null}, false],
    [[['x', '=', null]], {'x': 0}, false],
    [[['x', '=', null]], {'x': new Decimal('0')}, false],
    [[['x', '=', null]], {'x': null}, true],
    [[['x', '!=', 42]], {'x': 42}, false],
    [[['x', '!=', 42]], {'x': new Decimal('42')}, false],
    [[['x', '!=', 42]], {'x': 0}, true],
    [[['x', '!=', 42]], {'x': new Decimal('0')}, true],
    [[['x', '!=', 42]], {'x': null}, true],
    [[['x', '!=', new Decimal('42')]], {'x': 42}, false],
    [[['x', '!=', new Decimal('42')]], {'x': new Decimal('42')}, false],
    [[['x', '!=', new Decimal('42')]], {'x': 0}, true],
    [[['x', '!=', new Decimal('42')]], {'x': new Decimal('0')}, true],
    [[['x', '!=', new Decimal('42')]], {'x': null}, true],
    [[['x', '!=', 0]], {'x': 0}, false],
    [[['x', '!=', 0]], {'x': new Decimal('0')}, false],
    [[['x', '!=', 0]], {'x': null}, true],
    [[['x', '!=', new Decimal('0')]], {'x': 0}, false],
    [[['x', '!=', new Decimal('0')]], {'x': new Decimal('0')}, false],
    [[['x', '!=', new Decimal('0')]], {'x': null}, true],
    [[['x', '!=', null]], {'x': 0}, true],
    [[['x', '!=', null]], {'x': new Decimal('0')}, true],
    [[['x', '!=', null]], {'x': null}, false],
    [[['x', '>', 5]], {'x': 6}, true],
    [[['x', '>', 5]], {'x': 4}, false],
    [[['x', '>', null]], {'x': today}, false],
    [[['x', '>', null]], {'x': now}, false],
    [[['x', '<', today]], {'x': null}, false],
    [[['x', '<', now]], {'x': null}, false],
    [[['x', 'in', [3, 5]]], {'x': 3}, true],
    [[['x', 'in', [3, 5]]], {'x': 4}, false],
    [[['x', 'in', [3, 5]]], {'x': [3]}, true],
    [[['x', 'in', [3, 5]]], {'x': [3, 4]}, true],
    [[['x', 'in', [3, 5]]], {'x': [1, 2]}, false],
    [[['x', 'in', [3, 5]]], {'x': null}, false],
    [[['x', 'in', [1, null]]], {'x': null}, true],
    [[['x', 'in', [1, null]]], {'x': 2}, false],
    [[['x', 'not in', [3, 5]]], {'x': 3}, false],
    [[['x', 'not in', [3, 5]]], {'x': 4}, true],
    [[['x', 'not in', [3, 5]]], {'x': [3]}, false],
    [[['x', 'not in', [3, 5]]], {'x': [3, 4]}, false],
    [[['x', 'not in', [3, 5]]], {'x': [1, 2]}, true],
    [[['x', 'not in', [3, 5]]], {'x': null}, false],
    [[['x', 'not in', [1, null]]], {'x': null}, false],
    [[['x', 'not in', [1, null]]], {'x': 2}, true],
    [[['x', 'like', 'abc']], {'x': 'abc'}, true],
    [[['x', 'like', 'abc']], {'x': ''}, false],
    [[['x', 'like', 'abc']], {'x': 'xyz'}, false],
    [[['x', 'like', 'abc']], {'x': 'abcd'}, false],
    [[['x', 'not like', 'abc']], {'x': 'xyz'}, true],
    [[['x', 'not like', 'abc']], {'x': 'ABC'}, true],
    [[['x', 'not like', 'abc']], {'x': 'abc'}, false],
    [[['x', 'not ilike', 'abc']], {'x': 'xyz'}, true],
    [[['x', 'not ilike', 'abc']], {'x': 'ABC'}, false],
    [[['x', 'not ilike', 'abc']], {'x': 'abc'}, false],
    [[['x', 'like', 'a%']], {'x': 'a'}, true],
    [[['x', 'like', 'a%']], {'x': 'abcde'}, true],
    [[['x', 'like', 'a%']], {'x': ''}, false],
    [[['x', 'like', 'a%']], {'x': 'ABCDE'}, false],
    [[['x', 'like', 'a%']], {'x': 'xyz'}, false],
    [[['x', 'ilike', 'a%']], {'x': 'a'}, true],
    [[['x', 'ilike', 'a%']], {'x': 'A'}, true],
    [[['x', 'ilike', 'a%']], {'x': ''}, false],
    [[['x', 'ilike', 'a%']], {'x': 'xyz'}, false],
    [[['x', 'like', 'a_']], {'x': 'ab'}, true],
    [[['x', 'like', 'a_']], {'x': 'a'}, false],
    [[['x', 'like', 'a_']], {'x': 'abc'}, false],
    [[['x', 'like', 'a\\%b']], {'x': 'a%b'}, true],
    [[['x', 'like', 'a\\%b']], {'x': 'ab'}, false],
    [[['x', 'like', 'a\\%b']], {'x': 'a123b'}, false],
    [[['x', 'like', '\\%b']], {'x': '%b'}, true],
    [[['x', 'like', '\\%b']], {'x': 'b'}, false],
    [[['x', 'like', '\\%b']], {'x': '123b'}, false],
    [[['x', 'like', 'a\\_c']], {'x': 'a_c'}, true],
    [[['x', 'like', 'a\\_c']], {'x': 'abc'}, false],
    [[['x', 'like', 'a\\_c']], {'x': 'ac'}, false],
    [[['x', 'like', 'a\\\\_c']], {'x': 'a\\bc'}, true],
    [[['x', 'like', 'a\\\\_c']], {'x': 'abc'}, false],
    [['OR', ['x', '>', 10], ['x', '<', 0]], {'x': 11}, true],
    [['OR', ['x', '>', 10], ['x', '<', 0]], {'x': -4}, true],
    [['OR', ['x', '>', 10], ['x', '<', 0]], {'x': 5}, false],
    [['OR', ['x', '>', 0], ['x', '=', null]], {'x': 1}, true],
    [['OR', ['x', '>', 0], ['x', '=', null]], {'x': null}, true],
    [['OR', ['x', '>', 0], ['x', '=', null]], {'x': -1}, false],
    [['OR', ['x', '>', 0], ['x', '=', null]], {'x': 0}, false],
    [[['x', '>', 0], ['OR', ['x', '=', 3], ['x', '=', 2]]],
      {'x': 1}, false],
    [[['x', '>', 0], ['OR', ['x', '=', 3], ['x', '=', 2]]],
      {'x': 3}, true],
    [[['x', '>', 0], ['OR', ['x', '=', 3], ['x', '=', 2]]],
      {'x': 2}, true],
    [[['x', '>', 0], ['OR', ['x', '=', 3], ['x', '=', 2]]],
      {'x': 4}, false],
    [[['x', '>', 0], ['OR', ['x', '=', 3], ['x', '=', 2]]],
      {'x': 5}, false],
    [[['x', '>', 0], ['OR', ['x', '=', 3], ['x', '=', 2]]],
      {'x': 6}, false],
    [['OR', ['x', '=', 4], [['x', '>', 6], ['x', '<', 10]]],
      {'x': 4}, true],
    [['OR', ['x', '=', 4], [['x', '>', 6], ['x', '<', 10]]],
      {'x': 7}, true],
    [['OR', ['x', '=', 4], [['x', '>', 6], ['x', '<', 10]]],
      {'x': 3}, false],
    [['OR', ['x', '=', 4], [['x', '>', 6], ['x', '<', 10]]],
      {'x': 5}, false],
    [['OR', ['x', '=', 4], [['x', '>', 6], ['x', '<', 10]]],
      {'x': 11}, false],
    [[['x', '=', 'test,1']], {'x': ['test', 1]}, true],
    [[['x', '=', 'test,1']], {'x': 'test,1'}, true],
    [[['x', '=', 'test,1']], {'x': ['test', 2]}, false],
    [[['x', '=', 'test,1']], {'x': 'test,2'}, false],
    [[['x', '=', ['test', 1]]], {'x': ['test', 1]}, true],
    [[['x', '=', ['test', 1]]], {'x': 'test,1'}, true],
    [[['x', '=', ['test', 1]]], {'x': ['test', 2]}, false],
    [[['x', '=', ['test', 1]]], {'x': 'test,2'}, false],
    [[['x', '=', 1]], {'x': [1, 2]}, true],
    [[['x', '=', 1]], {'x': [2]}, false],
    [[['x', '=', null]], {'x': []}, true],
    [[['x', '=', ['foo', 1]]], {'x': 'foo,1'}, true],
    [[['x', '=', ['foo', 1]]], {'x': ['foo', 1]}, true],
    [[['x', '=', 'foo,1']], {'x': ['foo', 1]}, true],
  ]
  for (const [domain, context, result] of cases) {
    expect(evaluateDomain(domain, context), 'evaluateDomain(' + JSON.stringify(domain) + ', ' +
        JSON.stringify(context) + ')').toBe(result)
  }
})

port('DomainInversion localize', () => {
  let domain: DomainGroup = [['x', '=', 5]]
  expect(localizeDomain(domain), 'localizeDomain(' + JSON.stringify(domain) + ')').toEqual([['x', '=', 5]])

  domain = [['x', '=', 5], ['x.code', '=', 7]]
  expect(localizeDomain(domain, 'x'), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['id', '=', 5], ['code', '=', 7]])

  domain = [['x', 'ilike', 'foo%'], ['x.code', '=', 'test']]
  expect(localizeDomain(domain, 'x'), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['rec_name', 'ilike', 'foo%'], ['code', '=', 'test']])

  domain = ['OR', ['AND', ['x', '>', 7], ['x', '<', 15]],
    ['x.code', '=', 8]]
  expect(localizeDomain(domain, 'x'), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual(['OR', ['AND', ['id', '>', 7], ['id', '<', 15]],
        ['code', '=', 8]])

  domain = [['x', 'child_of', [1]]]
  expect(localizeDomain(domain, 'x'), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['x', 'child_of', [1]]])

  domain = [['x.y', 'child_of', [1], 'parent']]
  expect(localizeDomain(domain, 'x'), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['y', 'child_of', [1], 'parent']])

  domain = [['x.y.z', 'child_of', [1], 'parent', 'model']]
  expect(localizeDomain(domain, 'x'), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['y.z', 'child_of', [1], 'parent', 'model']])

  domain = [['x', 'child_of', [1], 'y']]
  expect(localizeDomain(domain, 'x'), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['y', 'child_of', [1]]])

  domain = [['x.id', '=', 1, 'y']]
  expect(localizeDomain(domain, 'x', false), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['id', '=', 1, 'y']])
  expect(localizeDomain(domain, 'x', true), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['id', '=', 1]])

  domain = [['a.b.c', '=', 1, 'y', 'z']]
  expect(localizeDomain(domain, 'x', false), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['b.c', '=', 1, 'y', 'z']])
  expect(localizeDomain(domain, 'x', true), 'localizeDomain(' + JSON.stringify(domain) + ', \'x\')').toEqual([['b.c', '=', 1, 'z']])
})

port('DomainInversion.prepare_reference_domain', () => {
  let domain: DomainGroup = [['x', 'like', 'A%']]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([[]])

  domain = [['x', '=', 'A']]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([[]])

  domain = [['x.y', 'child_of', [1], 'model', 'parent']]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([['x.y', 'child_of', [1], 'model', 'parent']])

  domain = [['x.y', 'like', 'A%', 'model']]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([['x.y', 'like', 'A%', 'model']])

  domain = [['x', '=', 'model,1']]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([['x.id', '=', 1, 'model']])

  domain = [['x', '!=', 'model,1']]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([['x.id', '!=', 1, 'model']])

  domain = [['x', '=', 'model,%']]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([['x.id', '!=', null, 'model']])

  domain = [['x', '!=', 'model,%']]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([['x', 'not like', 'model,%']])

  domain = [['x', 'in',
    ['model_a,1', 'model_b,%', 'model_c,3', 'model_a,2']]]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([['OR',
      ['x.id', 'in', [1, 2], 'model_a'],
      ['x.id', '!=', null, 'model_b'],
      ['x.id', 'in', [3], 'model_c'],
      ]])

  domain = [['x', 'not in',
    ['model_a,1', 'model_b,%', 'model_c,3', 'model_a,2']]]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([['AND',
      ['x.id', 'not in', [1, 2], 'model_a'],
      ['x', 'not like', 'model_b,%'],
      ['x.id', 'not in', [3], 'model_c'],
      ]])

  domain = [['x', 'in', ['model_a,1', 'foo']]]
  expect(prepareReferenceDomain(domain, 'x')).toEqual([[]])
})

port('DomainInversion.extract_reference_models', () => {
  let domain: DomainGroup = [['x', 'like', 'A%']]
  expect(extractReferenceModels(domain, 'x')).toEqual([])
  expect(extractReferenceModels(domain, 'y')).toEqual([])

  domain = [['x', 'like', 'A%', 'model']]
  expect(extractReferenceModels(domain, 'x')).toEqual(['model'])
  expect(extractReferenceModels(domain, 'y')).toEqual([])

  domain = ['OR',
    ['x', 'like', 'A%', 'model_A'],
    ['x', 'like', 'B%', 'model_B']
  ]
  expect(extractReferenceModels(domain, 'x')).toEqual(['model_A', 'model_B'])
  expect(extractReferenceModels(domain, 'y')).toEqual([])
})

port('DomainInversion.sort', () => {
  const tests: [Domain, Domain][] = [
    [[], []],
    [['AND'], ['AND']],
    [['OR'], ['OR']],
    [[['foo', '=', 1]], [['foo', '=', 1]]],
    [[['foo', '=', 1000], ['foo', '=', 0]],
      [['foo', '=', 0], ['foo', '=', 1000]]],
    [[['foo', '=', 1], ['foo', '=', null]],
      [['foo', '=', null], ['foo', '=', 1]]],
    [[['foo', '=', 1], []], [[], ['foo', '=', 1]]],
    [[[[[['foo', '=', 1]]]], [[['foo', '=', 1]]]],
      [[[['foo', '=', 1]]], [[[['foo', '=', 1]]]]]],
    [[[['foo', '=', 1], ['bar', '=', 2]],
      [['foo', '=', 1], ['bar', '=', 2], ['baz', '=', 3]]],
      [[['bar', '=', 2], ['baz', '=', 3], ['foo', '=', 1]],
        [['bar', '=', 2], ['foo', '=', 1]]]],
    [['OR', ['foo', '=', 1], ['foo', '=', null],
      ['AND', ['bar', '=', 2], ['baz', '=', 3]]],
      ['OR', ['foo', '=', null], ['foo', '=', 1],
        ['AND', ['bar', '=', 2], ['baz', '=', 3]]]],
    [[['foo', '=', 'bar'], ['foo', '=', null]],
      [['foo', '=', 'bar'], ['foo', '=', null]]],
  ]
  for (const [domain, expected] of tests) {
    expect(sortDomain(domain)).toEqual(expected)
  }
})

port('DomainInversion.canonicalize', () => {
  const tests: [Domain, Domain][] = [
      [[], []],
      [['AND'], []],
      [['OR'], []],
      [[['foo', '=', 1], ['bar', '=', 2]],
        [['bar', '=', 2], ['foo', '=', 1]]],
      [[[['foo', '=', 1]]], [['foo', '=', 1]]],
      [['AND', ['OR', ['bar', '=', 2], ['baz', '=', 3]],
          ['foo', '=', 1]],
        [['foo', '=', 1],
          ['OR', ['bar', '=', 2], ['baz', '=', 3]]]],
      [['OR', ['AND', ['bar', '=', 2], ['baz', '=', 3]],
          ['foo', '=', 1]],
        ['OR', ['foo', '=', 1],
          [['bar', '=', 2], ['baz', '=', 3]]]],
      [['AND', ['AND', ['bar', '=', 2], ['baz', '=', 3]],
          ['foo', '=', 1]],
        [['bar', '=', 2], ['baz', '=', 3], ['foo', '=', 1]]],
      [['OR', ['OR', ['bar', '=', 2], ['baz', '=', 3]],
          ['foo', '=', 1]],
        ['OR', ['bar', '=', 2], ['baz', '=', 3], ['foo', '=', 1]]],
  ]
  for (const [domain, expected] of tests) {
    expect(expected).toEqual(canonicalizeDomain(domain))
  }
})
