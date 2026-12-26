import { createApp, h } from 'vue'
import { Group, Model } from '../../src/data'
import type { FieldDescription } from '../../src/data'
import type { RpcObject, RpcValue } from '../../src/protocol/codec'
import type { RpcRequest } from '../../src/protocol/transport'
import { ScreenController } from '../../src/screens/controller'
import { parseView } from '../../src/views/parser'
import type { FormView as FormViewDescriptor } from '../../src/views/schema'
import { SaoForm } from '../../src/views/form'
import SaoTree from '../../src/views/tree/TreeView.vue'

const rows = new Map<number, { id: number; name: string; rec_name: string; quantity?: number; code?: string }>([
  [2, { id: 2, name: 'Beta', rec_name: 'Beta' }],
  [7, { id: 7, name: 'Alpha', rec_name: 'Alpha' }],
])

const params = new URLSearchParams(window.location.search)
const alignTables = params.has('align-tables')
const alignmentRow = { id: 2, name: '4.1.1 - Goods', rec_name: '4.1.1 - Goods', quantity: 42, code: 'ABC' }
if (alignTables) {
  rows.clear()
  rows.set(alignmentRow.id, alignmentRow)
}

const longSearch = params.has('long-search')
if (longSearch) {
  for (let id = 8; id <= 35; id += 1) {
    const name = `Party ${id}`
    rows.set(id, { id, name, rec_name: name })
  }
}

function containsText(value: unknown, text: string): boolean {
  if (Array.isArray(value)) return value.some(item => containsText(item, text))
  return typeof value === 'string' && value.toLowerCase().includes(text.toLowerCase())
}

const requests: RpcRequest[] = []
let releaseFormView: (() => void) | undefined
const fixtureWindow = window as unknown as {
  rpcRequests: RpcRequest[]
  formViewPending: number
  releaseFormView: () => void
}
fixtureWindow.rpcRequests = requests
fixtureWindow.formViewPending = 0
fixtureWindow.releaseFormView = () => releaseFormView?.()

async function call(request: RpcRequest): Promise<RpcValue> {
  requests.push(request)
  const { method } = request
  if (!method.startsWith('model.test.party.')) throw new Error(`Unexpected RPC: ${method}`)
  if (method.endsWith('.autocomplete')) {
    const [text, , limit] = request.params as [string, unknown, number]
    const matches = [...rows.values()]
      .filter(row => row.rec_name.toLowerCase().includes(text.toLowerCase()))
      .slice(0, limit)
      .map(row => ({ id: row.id, name: row.rec_name, defaults: null }))
    return [...matches, { id: null, name: text, defaults: {} }]
  }
  if (method.endsWith('.search')) {
    const [domain, offset, limit] = request.params as [unknown, number | null, number | null]
    if (longSearch && containsText(domain, '%missing%')) return []
    if (longSearch && containsText(domain, '%failed%')) throw new Error('Search failed')
    let ids = [...rows.keys()].sort((a, b) => a - b)
    if (containsText(domain, '%beta%')) ids = [2]
    else if (containsText(domain, '%alpha%')) ids = [7]
    return ids.slice(offset ?? 0, limit === null ? undefined : (offset ?? 0) + limit)
  }
  if (method.endsWith('.search_count')) return rows.size
  if (method.endsWith('.read')) {
    const [ids, fields] = request.params as [number[], string[]]
    return ids.filter(id => rows.has(id)).map(id => {
      const row = rows.get(id)!
      return Object.fromEntries([
        ['id', id],
        ['rec_name', row.rec_name],
        ['_write', true],
        ['_delete', true],
        ...fields.filter(field => field !== 'rec_name' && !field.startsWith('_'))
          .map(field => [field, row[field as keyof typeof row] ?? null]),
      ])
    })
  }
  if (method.endsWith('.fields_view_get')) {
    const [, type] = request.params as [number | null, 'tree' | 'form']
    if (type === 'form') {
      fixtureWindow.formViewPending += 1
      await new Promise<void>(resolve => {
        releaseFormView = () => {
          fixtureWindow.formViewPending -= 1
          releaseFormView = undefined
          resolve()
        }
      })
    }
    return relationViews[type]
  }
  if (method.endsWith('.default_get')) return { name: request.context?.default_rec_name ?? '' }
  if (method.endsWith('.create')) {
    const values = (request.params?.[0] as RpcObject[])[0]
    const id = 100
    const name = String(values.name ?? '')
    rows.set(id, { id, name, rec_name: name })
    return [id]
  }
  if (method.endsWith('.write')) {
    const [ids, values] = request.params as [number[], Record<string, string>]
    for (const id of ids) {
      const row = rows.get(id)
      if (row) {
        Object.assign(row, values)
        row.rec_name = row.name
      }
    }
    return null
  }
  throw new Error(`Unexpected RPC: ${method}`)
}

const session = { context: { language: 'en' }, call }
const relationFields: Record<string, FieldDescription> = {
  name: { name: 'name', type: 'char', string: 'Name', required: true },
}
const relationViews = {
  tree: {
    type: 'tree',
    view_id: 17,
    arch: '<tree><field name="name"/></tree>',
    fields: relationFields,
  },
  form: {
    type: 'form',
    view_id: 29,
    arch: '<form><field name="name"/></form>',
    fields: relationFields,
  },
} as const
const lineViews = {
  tree: {
    ...relationViews.tree,
    view_id: null,
    arch: alignTables
      ? '<tree editable="1"><field name="name" string="Konto"/><field name="quantity"/><field name="code"/></tree>'
      : '<tree editable="1"><field name="name"/></tree>',
    fields: alignTables ? {
      ...relationFields,
      quantity: { name: 'quantity', type: 'integer', string: 'Quantity' },
      code: { name: 'code', type: 'char', string: 'Code', sortable: false },
    } : relationFields,
  },
  form: { ...relationViews.form, view_id: null },
} as const

const fields: Record<string, FieldDescription> = {
  party: {
    name: 'party',
    type: 'many2one',
    string: 'Party',
    relation: 'test.party',
    views: relationViews,
  },
  categories: {
    name: 'categories',
    type: 'many2many',
    string: 'Categories',
    relation: 'test.party',
    views: { 157: relationViews.tree },
    order: [['id', null]],
  },
  lines: {
    name: 'lines',
    type: 'one2many',
    string: 'Lines',
    relation: 'test.party',
    relation_field: 'parent',
    views: lineViews,
    order: [['id', null]],
  },
}
const model = new Model('test.doc', session)
model.addFields(fields)
const group = new Group(model)
const record = group.newRecord(false, 1)
group.add(record)
record.values.party = 7
record.values['party.'] = { rec_name: 'Alpha' }
record.loaded.party = true
model.fields.categories.getClient(record)
record.loaded.categories = true
if (alignTables) await model.fields.lines.set(record, [alignmentRow.id])
else model.fields.lines.getClient(record)
record.loaded.lines = true
const screen = new ScreenController(group, { mode: ['form'] })
await screen.selectRecord(record)

const parsed = parseView({ type: 'form', view_id: 1, arch: '<form><field name="party"/><field name="categories" view_ids="157" mode="tree,form"/><field name="lines"/></form>', fields })
if (parsed.type !== 'form') throw new Error('Expected form view')
const view: FormViewDescriptor = parsed

async function standaloneTree() {
  const view = parseView({ ...lineViews.tree, arch: lineViews.tree.arch.replace(' editable="1"', '') })
  if (view.type !== 'tree') throw new Error('Expected tree view')
  const model = new Model('test.party', session)
  model.addFields(lineViews.tree.fields)
  const group = new Group(model)
  const row = group.newRecord(false, alignmentRow.id)
  group.add(row)
  await row.set(alignmentRow, false)
  const screen = new ScreenController(group, { mode: ['tree'] })
  return { view, screen }
}

const tree = alignTables ? await standaloneTree() : null

;(window as unknown as { partyState: () => unknown[] }).partyState = () => [
  record.values.party,
  (record.values['party.'] as Record<string, unknown> | undefined)?.rec_name,
]

createApp({
  render: () => h('main', { style: 'padding: 16px; max-width: 640px;' }, [
    tree ? h('section', { 'aria-label': 'Standalone tree' }, [h(SaoTree, tree)]) : null,
    h(SaoForm, { view, screen }),
  ]),
}).mount('#app')
