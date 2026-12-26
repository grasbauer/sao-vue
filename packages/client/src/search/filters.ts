/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/screen.js (Sao.ScreenContainer).
import type { DomainParser, SearchFieldDefinition } from '@sao-vue/sdk'

export interface FilterRange {
  from: string
  to: string
}

export type FilterValue = string | string[] | FilterRange

export function filterChips(parser: DomainParser, text: string) {
  try {
    const domain = parser.parse(text)
    if (domain[0] === 'OR') return [{ index: 0, label: parser.string(domain) }]
    return domain.flatMap((clause, index) => {
      if (!Array.isArray(clause)) return []
      const label = parser.string([clause])
      return label ? [{ index, label }] : []
    })
  } catch (error) {
    if (error instanceof SyntaxError) return []
    throw error
  }
}

export function withoutFilterChip(parser: DomainParser, text: string, index: number): string {
  const domain = parser.parse(text)
  if (domain[0] === 'OR') return index === 0 ? '' : parser.string(domain)
  return parser.string(domain.filter((_, position) => position !== index))
}

export function temporalFilterType(type?: string): 'date' | 'datetime-local' | 'time' | undefined {
  switch (type) {
    case 'date': return 'date'
    case 'datetime':
    case 'timestamp': return 'datetime-local'
    case 'time': return 'time'
  }
}

export function numericFilter(type?: string): boolean {
  return type === 'integer' || type === 'float' || type === 'numeric'
}

export function selectionFilter(type?: string): boolean {
  return type === 'selection' || type === 'multiselection'
}

export function filterChoices(field: SearchFieldDefinition, language: string) {
  const labels = field.selection?.map(([, label]) => label) ?? []
  return field.sort === false ? labels : labels.sort((a, b) => a.localeCompare(b, language))
}

export function filterText(parser: DomainParser, values: Record<string, FilterValue>, language: string): string {
  const terms: string[] = []
  for (const [name, value] of Object.entries(values)) {
    const field = parser.fields[name]
    if (!field) continue
    let term: string
    if (typeof value === 'string') {
      term = parser.quote(value)
    } else if (Array.isArray(value)) {
      term = value.map(item => parser.quote(item, true)).join(';')
    } else {
      const format = (bound: string) => bound && parser.quote(numericFilter(field.type)
        ? Number(bound).toLocaleString(language, { maximumSignificantDigits: 21 })
        : bound)
      const from = format(value.from)
      const to = format(value.to)
      term = from && to ? from === to ? from : from + '..' + to
        : from ? '>=' + from : to ? '<=' + to : ''
    }
    if (term) terms.push(parser.quote(field.string) + ': ' + term)
  }
  return terms.join(' ')
}
