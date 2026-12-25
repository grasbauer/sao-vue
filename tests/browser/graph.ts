import { createApp, h, ref } from 'vue'
import { DateOnly } from '../../src/core/values/temporal'
import { Group, Model } from '../../src/data'
import type { DataSession, FieldDescription } from '../../src/data'
import type { GraphType } from '../../src/views/schema'
import { parseView } from '../../src/views/parser'
import type { GraphView } from '../../src/views/schema'
import SaoGraph from '../../src/views/graph/GraphView.vue'
import { GraphController } from '../../src/views/graph/controller'
import type { GraphActionData } from '../../src/views/graph/controller'
import type { RpcObject } from '../../src/protocol/codec'

const session: DataSession = {
  context: { language: 'en', date_format: '%d/%m/%Y' },
  async call() {
    return []
  },
}

const fields: Record<string, FieldDescription> = {
  date: { name: 'date', type: 'date', string: 'Date' },
  amount: { name: 'amount', type: 'float', string: 'Amount' },
  category: { name: 'category', type: 'selection', string: 'Category', selection: [] },
}

const model = new Model('test.graph', session)
model.addFields(fields)
const group = new Group(model, { context: { active_id: 99, active_ids: [99], company: 3 } })
const records = group.load([1, 2, 3])
const rows = [
  { date: new DateOnly({ year: 2024, month: 0, day: 1 }), amount: 10, category: null },
  { date: new DateOnly({ year: 2024, month: 0, day: 1 }), amount: 5, category: 'constructor' },
  { date: new DateOnly({ year: 2024, month: 0, day: 2 }), amount: 7, category: 'constructor' },
]
for (const [index, record] of records.entries()) {
  Object.assign(record.values, rows[index])
  for (const name of Object.keys(fields)) record.loaded[name] = true
}

const eventLog = ref('')
const screen = {
  currentRecord: null,
  records: group.records,
  readonly: false,
  model,
  group,
  context: session.context,
}

function graphView(type: GraphType, xfield = 'date'): GraphView {
  const typeAttribute = type === 'vbar' ? '' : ` type="${type}"`
  return parseView({
    type: 'graph',
    view_id: 30,
    fields,
    arch: `<graph${typeAttribute}><x><field name="${xfield}"/></x><y><field name="amount" key="total"/></y></graph>`,
  }) as GraphView
}

function openKeyword(
  keyword: 'graph_open',
  data: GraphActionData,
  context: RpcObject,
): void {
  eventLog.value = `${keyword}:${data.id}:${data.ids.join(',')}:${JSON.stringify(context)}`
}

const sections = (['vbar', 'hbar', 'line', 'pie'] as const).map(type => {
  const view = graphView(type)
  const controller = new GraphController(view, screen, { openKeyword })
  return { type, view, controller }
})
const categoryView = graphView('vbar', 'category')
sections.push({
  type: 'category',
  view: categoryView,
  controller: new GraphController(categoryView, screen, { openKeyword }),
})

createApp({
  render() {
    return h('main', [
      ...sections.map(({ type, view, controller }) => h('section', { id: type }, [
        h('h2', type),
        h(SaoGraph, { view, screen, controller }),
      ])),
      h('output', { 'data-testid': 'event-log' }, eventLog.value),
    ])
  },
}).mount('#app')
