/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import type { DataRecord, FieldDescription, Model } from '@sao-vue/sdk'
import type { Domain, SearchField, SearchFieldDefinition, SearchFields } from '@sao-vue/sdk'
import type { ViewDefinition } from '../views/parser'
import type { FormNode, TreeView, ViewDescriptor, ViewType } from '../views/schema'

export interface ScreenViewDefinition extends ViewDefinition {
  readonly fields?: Readonly<Record<string, FieldDescription>>
}

export type IdPath = readonly number[]

export interface ScreenViewState {
  readonly selected: readonly IdPath[]
  readonly expanded: readonly IdPath[]
}

export interface ScreenButton {
  readonly name: string
  readonly type?: string
  readonly states?: unknown
  readonly change?: unknown
  readonly confirm?: string
}

export interface ScreenView {
  commit?(): void | Promise<void>
  display?(state?: ScreenViewState): void | Promise<void>
  currentDomain?(): Domain
  focus?(newRecord: boolean, resetView: boolean): void | Promise<void>
  reset?(): void
  readonly modified?: boolean
  readonly fields?: readonly string[]
  readonly selectedRecords?: readonly DataRecord[]
  readonly listedRecords?: readonly DataRecord[]
  readonly selectedPaths?: readonly IdPath[]
  readonly expandedPaths?: readonly IdPath[]
  readonly listedPaths?: readonly IdPath[]
  readonly buttons?: readonly ScreenButton[]
  saveColumnWidths?(): void
  saveNestedState?(store: boolean): void | Promise<void>
  newRecordDefaults?(): (record: DataRecord) => void | Promise<void>
}

export const isSearchable = (type: ViewType): boolean =>
  type === 'tree' || type === 'graph' || type === 'calendar'

async function searchSelection(
  model: Model, field: FieldDescription,
): Promise<SearchField['selection']> {
  const selection = field.selection
  if (Array.isArray(selection)) return selection as SearchField['selection']
  if (typeof selection !== 'string' ||
    !['selection', 'multiselection', 'reference'].includes(field.type)) return
  const dependencies = field.selection_change_with
  const params = Array.isArray(dependencies) && dependencies.length
    ? [Object.fromEntries(dependencies.map((name: string) => [name, null]))] : []
  const choices = await model.execute<NonNullable<SearchField['selection']>>(selection, params, {})
  return [...choices].sort((a, b) => a[1].localeCompare(b[1]))
}

export async function treeSearchFields(
  model: Model, view: TreeView, fields: ScreenViewDefinition['fields'] = {},
  gettext: (message: string) => string = message => message,
): Promise<SearchFields> {
  const selections = await Promise.all(Object.values(fields).map(field => searchSelection(model, field)))
  const byName = new Map(Object.keys(fields).map((name, index) => [name, selections[index]]))
  const result: Record<string, SearchFieldDefinition> = Object.create(null)
  const add = (name: string, string?: unknown, factor?: unknown) => {
    if (Object.hasOwn(result, name) || !Object.hasOwn(fields, name)) return
    const field = fields[name]
    result[name] = {
      type: field.type,
      string: typeof string === 'string' && string ? string
        : typeof field.string === 'string' ? field.string : name,
      factor: typeof factor === 'string' && factor ? factor
        : typeof field.factor === 'number' || typeof field.factor === 'string' ? field.factor : undefined,
      format: typeof field.format === 'string' ? field.format : undefined,
      converter: typeof field.converter === 'string' ? field.converter : undefined,
      relation: field.relation,
      searchable: field.searchable !== false,
      selection: byName.get(name),
    }
  }
  for (const node of view.children) {
    if (node.type !== 'field') continue
    const { string, factor, symbol } = node.attributes
    add(node.name, string, factor)
    if (typeof symbol === 'string') add(symbol)
  }
  for (const [name, label, type] of [
    ['id', 'ID', 'integer'],
    ['create_uid', 'Created by', 'many2one'],
    ['create_date', 'Created at', 'datetime'],
    ['write_uid', 'Modified by', 'many2one'],
    ['write_date', 'Modified at', 'datetime'],
  ] as const) {
    if (!Object.hasOwn(result, name)) {
      result[name] = { string: gettext(label), type, ...(type === 'datetime' && { format: '"%H:%M:%S"' }) }
    }
  }
  return result
}

export function viewFields(view: ViewDescriptor): string[] {
  switch (view.type) {
    case 'tree':
    case 'calendar':
      return view.children.flatMap(node => node.type === 'field' ? [node.name] : [])
    case 'form':
    case 'list-form': {
      const fields = (nodes: readonly FormNode[]): string[] => nodes.flatMap(node => {
        if (node.type === 'field' && !node.excluded) return [node.name]
        if (node.type === 'group') return fields(node.children)
        if (node.type === 'notebook' || node.type === 'hpaned' || node.type === 'vpaned') {
          return node.children.flatMap(child => fields(child.children))
        }
        return []
      })
      return fields(view.children)
    }
    case 'graph':
      return []
  }
}
