// Ported from Tryton's sao/src/common.js; see COPYRIGHT and LICENSE.
import { Decimal } from '../core/values/decimal'
import { Duration } from '../core/values/duration'
import { DateOnly, DateTime, Time } from '../core/values/temporal'

export { DomainLexer } from './lexer'
export { DomainParser } from './parser'
export type { DomainParserOptions, SearchField, SearchFieldDefinition, SearchFields } from './parser'

export type BooleanOperator = 'AND' | 'OR'
export type DomainLeaf = [field: string, operator: string, value: unknown, ...target: string[]]
export type DomainGroup = (Domain | BooleanOperator)[]
export type Domain = DomainLeaf | DomainGroup
export type DomainContext = Readonly<Record<string, unknown>>

function isBooleanOperator(value: unknown): value is BooleanOperator {
  return value === 'AND' || value === 'OR'
}

export function isLeaf(value: unknown): value is DomainLeaf {
  return Array.isArray(value) && value.length > 2 && typeof value[1] === 'string'
}

function isTemporal(value: unknown): value is DateOnly | DateTime | Time {
  return value instanceof DateOnly || value instanceof DateTime || value instanceof Time
}

function unboxNumber(value: unknown): unknown {
  return value instanceof Decimal || value instanceof Number ? Number(value) : value
}

function comparable(value: unknown) {
  if (value instanceof Duration) return value.asSeconds() * 1000
  return unboxNumber(value) as string | number
}

function sameDateFlags(a: DateOnly | DateTime | Time, b: DateOnly | DateTime | Time) {
  return [(a instanceof DateOnly) === (b instanceof DateOnly),
    (a instanceof DateTime) === (b instanceof DateTime)]
}

export function compareArrays(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((left, index) => {
    const right = b[index]
    if (Array.isArray(left) && Array.isArray(right)) return compareArrays(left, right)
    if (isTemporal(left) && isTemporal(right)) {
      const [sameDate, sameDateTime] = sameDateFlags(left, right)
      return sameDate || sameDateTime || left.valueOf() === right.valueOf()
    }
    if (left instanceof Duration && right instanceof Duration) {
      return left.asSeconds() === right.asSeconds()
    }
    if (left instanceof Decimal || right instanceof Decimal ||
      left instanceof Number || right instanceof Number) {
      return Number(left) === Number(right)
    }
    return left == right
  })
}

function equals(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return compareArrays(a, b)
  if (isTemporal(a) && isTemporal(b)) {
    return sameDateFlags(a, b).every(Boolean) && a.valueOf() === b.valueOf()
  }
  return unboxNumber(a) === unboxNumber(b)
}

function includes(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) {
    return Array.isArray(b) ? a.some(value => b.includes(value)) : a.includes(b)
  }
  return (b as { includes(value: unknown): boolean }).includes(a)
}

function sqlLike(value: unknown, pattern: string, ignoreCase: boolean): boolean {
  let escape = false
  const chars = pattern.startsWith('%') ? [] : ['^']
  for (const char of pattern.split(/(.|\\)/).filter((_, index) => index % 2 === 1)) {
    if (escape) {
      chars.push(char === '%' || char === '_' ? char : '\\' + char)
      escape = false
    } else if (char === '\\') {
      escape = true
    } else {
      chars.push(char === '_' ? '.' : char === '%' ? '.*' : char)
    }
  }
  if (!pattern.endsWith('%')) chars.push('$')
  return new RegExp(chars.join(''), ignoreCase ? 'i' : '').test(String(value))
}

function base(field: string): string {
  return field.split('.')[0]
}

function minimum(value: DateOnly | DateTime | Time): DateOnly | DateTime {
  if (value instanceof DateTime) return DateTime.fromEpochMilliseconds(-100_000_000 * 86_400_000)
  const day = new Date((-100_000_000 + 1) * 86_400_000)
  return new DateOnly({ year: day.getFullYear(), month: day.getMonth(), day: day.getDate() })
}

export function evaluateLeaf(leaf: DomainLeaf, context: DomainContext): boolean | undefined {
  const field = leaf[0]
  let [, operator, value] = leaf
  if (field.includes('.')) return Boolean(context[base(field)])
  let actual = context[field]
  if (operator !== '=' && operator !== '!=' && (actual == null || value == null) &&
    !((operator === 'in' || operator === 'not in') &&
      actual == null && Array.isArray(value) && value.includes(null))) {
    return undefined
  }
  if (isTemporal(actual) && !value) value = minimum(actual)
  if (isTemporal(value) && !actual) actual = minimum(value)
  if (Array.isArray(actual) && value === null) value = []

  if (typeof actual === 'string' && Array.isArray(value) && value.length === 2) {
    value = value.join(',')
  } else if (Array.isArray(actual) && typeof value === 'string' && actual.length === 2) {
    actual = actual.join(',')
  }
  if (Array.isArray(actual) && typeof value === 'number') {
    if (operator === '=') operator = 'in'
    else if (operator === '!=') operator = 'not in'
  }
  switch (operator) {
    case '=': return equals(actual, value)
    case '!=': return !equals(actual, value)
    case '>': return comparable(actual) > comparable(value)
    case '<': return comparable(actual) < comparable(value)
    case '<=': return comparable(actual) <= comparable(value)
    case '>=': return comparable(actual) >= comparable(value)
    case 'in': return includes(actual, value)
    case 'not in': return !includes(actual, value)
    case 'like': return sqlLike(actual, value as string, false)
    case 'ilike': return sqlLike(actual, value as string, true)
    case 'not like': return !sqlLike(actual, value as string, false)
    case 'not ilike': return !sqlLike(actual, value as string, true)
    default: return true
  }
}

export function evaluateDomain(
  domain: Domain, context: DomainContext, operator: BooleanOperator = 'AND',
): boolean | undefined {
  if (isLeaf(domain)) return evaluateLeaf(domain, context)
  if (!domain.length) return operator === 'AND'
  const first = domain[0]
  if (first == 'AND' || first == 'OR') {
    return evaluateDomain(domain.slice(1), context, first == 'AND' ? 'AND' : 'OR')
  }
  const left = Boolean(evaluateDomain(first, context))
  const right = Boolean(evaluateDomain(domain.slice(1), context, operator))
  return operator === 'AND' ? left && right : left || right
}

function mapLeaves(
  domain: Domain, transform: (leaf: DomainLeaf) => Domain,
): Domain {
  if (isLeaf(domain)) return transform(domain)
  return domain.map(branch => isBooleanOperator(branch) ? branch : mapLeaves(branch, transform))
}

export function inverseLeaf(domain: Domain): Domain {
  return mapLeaves(domain, leaf => {
    const [field, operator, value, target, ...tail] = leaf
    return operator.includes('child_of') && !field.includes('.') && leaf.length > 3
      ? [target, operator, value, target, ...tail]
      : leaf
  })
}

export function filterLeaf(domain: Domain, field: string, model: string | null): Domain {
  return mapLeaves(domain, leaf => leaf[0].startsWith(field) && leaf.length > 3 && leaf[3] !== model
    ? ['id', '=', null]
    : leaf)
}

export function localizeDomain(domain: Domain, field?: string, stripTarget?: boolean): Domain
export function localizeDomain(domain: boolean, field?: string, stripTarget?: boolean): boolean
export function localizeDomain(domain: Domain | boolean, field?: string, stripTarget?: boolean): Domain | boolean
export function localizeDomain(domain: Domain | boolean, field?: string, stripTarget = false): Domain | boolean {
  if (typeof domain === 'boolean') return domain
  return mapLeaves(domain, leaf => {
    const [name, operator, value, ...target] = leaf
    const dot = name.indexOf('.')
    if (operator.includes('child_of')) {
      if (dot >= 0) return [name.slice(dot + 1), operator, value, ...target]
      return target.length ? [target[0], operator, value, ...target.slice(0, -1)] : leaf
    }
    const localName = name === field ? (typeof value === 'string' ? 'rec_name' : 'id')
      : name.slice(dot + 1)
    return [localName, operator, value, ...(stripTarget ? target.slice(1) : target)]
  })
}

function toReference(value: unknown): [string | null, unknown] {
  if (typeof value === 'string' && value.includes(',')) {
    const comma = value.indexOf(',')
    const model = value.slice(0, comma)
    const id = value.slice(comma + 1)
    if (id === '%') return [model, id]
    const parsed = parseInt(id, 10)
    return Number.isNaN(parsed) ? [null, value] : [model, parsed]
  }
  if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' &&
    (typeof value[1] === 'number' || value[1] === '%')) return [value[0], value[1]]
  return [null, value]
}

export function prepareReferenceDomain(domain: Domain, reference: string): Domain {
  return mapLeaves(domain, leaf => {
    const [field, operator, value] = leaf
    if (field !== reference) return leaf
    const idField = reference + '.id'
    if (operator === '=' || operator === '!=') {
      const [model, id] = toReference(value)
      if (!model) return []
      if (id !== '%') return [idField, operator, id, model]
      return operator === '=' ? [idField, '!=', null, model] : [reference, 'not like', value]
    }
    if (operator !== 'in' && operator !== 'not in') return []
    const models: Record<string, unknown[]> = Object.create(null)
    const values = value as ArrayLike<unknown>
    for (let i = 0; i < values.length; i++) {
      const [model, id] = toReference(values[i])
      if (!model) return []
      const ids = models[model] ??= []
      ids.push(id)
    }
    const positive = operator === 'in'
    const result: DomainGroup = [positive ? 'OR' : 'AND']
    for (const [model, ids] of Object.entries(models)) {
      if (ids.includes('%')) {
        result.push(positive ? [idField, '!=', null, model] : [reference, 'not like', model + ',%'])
      } else {
        result.push([idField, operator, ids.map(Number), model])
      }
    }
    return result
  })
}

export function extractReferenceModels(domain: Domain, field: string): string[] {
  if (isLeaf(domain)) return base(domain[0]) === field && domain.length > 3 ? [domain[3]] : []
  return [...new Set(domain.flatMap(branch => isBooleanOperator(branch)
    ? []
    : extractReferenceModels(branch, field)))]
}

function sortKey(domain: Domain | BooleanOperator): [number, unknown] {
  if (!domain.length || isBooleanOperator(domain)) return [0, domain]
  if (isLeaf(domain)) return [1, domain]
  const content = domain.map(sortKey)
  return [1 + Math.max(...content.map(([depth]) => depth)), content]
}

function compareDomains(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const compared = compareDomains(a[i], b[i])
      if (compared !== 0) return compared
    }
    return Math.sign(a.length - b.length)
  }
  return a == b ? 0 : comparable(a) < comparable(b) ? -1 : 1
}

export function sortDomain(domain: Domain): Domain {
  if (isLeaf(domain)) return domain
  return domain.map(branch => isBooleanOperator(branch) ? branch : sortDomain(branch))
    .sort((a, b) => compareDomains(sortKey(a), sortKey(b)))
}

function booleanOperator(domain: DomainGroup): BooleanOperator {
  return isBooleanOperator(domain[0]) ? domain[0] : 'AND'
}

function simplifyNested(domain: Domain | BooleanOperator): DomainGroup {
  if (isLeaf(domain) || isBooleanOperator(domain)) return [domain]
  if (domain.length === 1) return simplifyNested(domain[0])
  const simplified: DomainGroup = []
  for (const branch of domain) {
    const next = simplifyNested(branch)
    if (booleanOperator(next) === booleanOperator(simplified) || next.length === 1) {
      simplified.push(...(simplified.length && isBooleanOperator(next[0]) ? next.slice(1) : next))
    } else {
      simplified.push(next)
    }
  }
  return simplified
}

export function simplifyDomain(domain: Domain): DomainGroup {
  if (isLeaf(domain)) return [domain]
  const operator = isBooleanOperator(domain[0]) ? domain[0] : undefined
  const branches: DomainGroup[] = []
  for (const branch of operator ? domain.slice(1) : domain) {
    const next = isBooleanOperator(branch) ? [branch] : simplifyDomain(branch)
    if (!next.length) {
      if (operator === 'OR') return []
    } else if (!branches.some(previous => compareArrays(next, previous))) {
      branches.push(next)
    }
  }
  return simplifyNested(operator && branches.length > 1 ? [operator, ...branches] : branches)
}

function simplifyAnd(domain: Domain): Domain {
  if (isLeaf(domain)) return domain
  const result: DomainGroup = []
  for (const branch of domain) {
    if (branch == 'AND') continue
    result.push(isBooleanOperator(branch) ? branch : simplifyAnd(branch))
  }
  return result
}

export function canonicalizeDomain(domain: Domain): Domain {
  return simplifyAnd(sortDomain(simplifyDomain(domain)))
}

export function mergeDomain(domain: Domain | BooleanOperator, operator?: BooleanOperator): DomainGroup {
  if (isBooleanOperator(domain) || !domain.length) return []
  if (isLeaf(domain)) return [domain]
  const current = domain[0] == 'OR' ? 'OR' : 'AND'
  if (operator === undefined) return [current, ...domain.flatMap(branch => mergeDomain(branch, current))]
  if (operator === current) return domain.flatMap(branch => mergeDomain(branch, current))
  return [mergeDomain(domain)]
}

export function concatDomains(domains: readonly Domain[], operator?: BooleanOperator): DomainGroup {
  const result: DomainGroup = operator ? [operator] : []
  result.push(...domains.filter(domain => domain.length > 0))
  return simplifyDomain(mergeDomain(result))
}

export function uniqueValue(domain: Domain, singleValue = true):
  [true, string, unknown] | [false, null, null] {
  if (domain.length === 1 && isLeaf(domain[0])) {
    const [field, operator, value, ...target] = domain[0]
    const dots = field.split('.').length - 1
    if ((operator === '=' || (singleValue && operator === 'in' &&
      (value as ArrayLike<unknown>).length === 1)) &&
      (!dots || (dots === 1 && target.length && field.endsWith('.id')))) {
      const id = operator === 'in' ? (value as ArrayLike<unknown>)[0] : value
      return [true, field, target.length && field.endsWith('.id') ? [target[0], id] : id]
    }
  }
  return [false, null, null]
}

export interface DomainExpression {
  operator: BooleanOperator
  variables: string[]
  branches: (DomainExpression | DomainLeaf)[]
}

export function parseDomain(domain: DomainGroup): DomainExpression
export function parseDomain(domain: DomainLeaf): DomainLeaf
export function parseDomain(domain: Domain): DomainExpression | DomainLeaf
export function parseDomain(domain: Domain): DomainExpression | DomainLeaf {
  if (isLeaf(domain)) return domain
  const operator = booleanOperator(domain)
  const content = isBooleanOperator(domain[0]) ? domain.slice(1) : domain
  const branches = content.map(branch => isBooleanOperator(branch) ? parseDomain([]) : parseDomain(branch))
  return {
    operator,
    branches,
    variables: branches.flatMap(branch => isLeaf(branch) ? [base(branch[0])] : branch.variables),
  }
}

function isConstrained([, operator, value]: DomainLeaf): boolean {
  return operator === '=' || (operator === 'in' && (value as ArrayLike<unknown>).length === 1)
}

function invert(expression: DomainExpression, symbol: string, context: DomainContext): DomainGroup | boolean {
  const disjunction = expression.operator === 'OR'
  if (disjunction && expression.variables.some(field => field !== symbol && !(field in context))) {
    return true
  }
  const constraints: DomainGroup = []
  for (const branch of expression.branches) {
    if (!isLeaf(branch)) {
      const inverse = invert(branch, symbol, context)
      if (!branch.variables.includes(symbol)) {
        if (disjunction && inverse === true) return true
      } else if (typeof inverse !== 'boolean') {
        constraints.push(inverse)
      } else if (inverse === disjunction) {
        return disjunction
      }
    } else if (base(branch[0]) === symbol) {
      constraints.push(branch)
    } else if (disjunction) {
      if (base(branch[0]) in context && evaluateLeaf(branch, context)) return true
    } else if (branch[0] in context && !evaluateLeaf(branch, context) && !isConstrained(branch)) {
      return false
    }
  }
  if (!constraints.length) return !disjunction
  return simplifyDomain(disjunction ? ['OR', ...constraints] : constraints)
}

export function invertDomain(domain: DomainGroup, symbol: string, context: DomainContext = {}): DomainGroup | boolean {
  const expression = parseDomain(domain)
  return expression.variables.includes(symbol) ? invert(expression, symbol, context) : true
}
