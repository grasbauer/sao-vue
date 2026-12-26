import { createApp, h, ref, shallowRef } from 'vue'
import { Group, Model } from '../../src/data'
import type { FieldDescription } from '../../src/data'
import { DomainParser } from '../../src/domain'
import { PreferencesController } from '../../src/features/resources/preferences'
import PreferencesDialog from '../../src/features/resources/PreferencesDialog.vue'
import { english } from '../../src/i18n/locale'
import type { RpcObject, RpcValue } from '../../src/protocol/codec'
import type { RpcRequest } from '../../src/protocol/transport'
import { ScreenController } from '../../src/screens/controller'
import SearchFilters from '../../src/search/SearchFilters.vue'
import { CommonDialogs } from '../../src/window/common'
import { FormWindowController } from '../../src/window/form'
import { SearchWindowController } from '../../src/window/search'
import CommonDialogHost from '../../src/window/CommonDialogHost.vue'
import FormDialog from '../../src/window/FormDialog.vue'
import SearchDialog from '../../src/window/SearchDialog.vue'
import '../../src/shell/theme.css'

const params = new URLSearchParams(location.search)
const failSave = params.get('failSave') === '1'
const failSearch = params.get('failSearch') === '1'
const denseForm = params.get('denseForm') === '1'
let searchFailed = false
const log = ref('')
const filters = ref<InstanceType<typeof SearchFilters>>()
const preferences = shallowRef<PreferencesController>()
const filterParser = new DomainParser({
  start: { name: 'start', type: 'date', string: 'Start Date' },
  end: { name: 'end', type: 'date', string: 'End Date' },
  created: { name: 'created', type: 'datetime', string: 'Created At' },
  time: { name: 'time', type: 'time', string: 'Start Time' },
  quantity: { name: 'quantity', type: 'integer', string: 'Quantity' },
}, { date_format: '%Y-%m-%d' })
const requests: RpcRequest[] = []
;(window as unknown as { rpcRequests: RpcRequest[] }).rpcRequests = requests

const rows = new Map<number, { id: number; name: string; code: string; rec_name: string }>([
  [1, { id: 1, name: 'Alpha', code: 'A', rec_name: 'Alpha' }],
  [2, { id: 2, name: 'Beta', code: 'B', rec_name: 'Beta' }],
  [42, { id: 42, name: 'Order', code: 'ORD', rec_name: 'Order' }],
])

function containsText(value: unknown, text: string): boolean {
  if (Array.isArray(value)) return value.some(item => containsText(item, text))
  return typeof value === 'string' && value.toLowerCase().includes(text.toLowerCase())
}

async function call(request: RpcRequest): Promise<RpcValue> {
  requests.push(request)
  const { method } = request
  if (method.endsWith('.default_get')) return { name: '', code: '' }
  if (method.endsWith('.create')) {
    const values = (request.params?.[0] as RpcObject[])[0]
    const id = 100
    rows.set(id, {
      id,
      name: String(values.name ?? ''),
      code: String(values.code ?? ''),
      rec_name: String(values.name ?? ''),
    })
    return [id]
  }
  if (method.endsWith('.write')) {
    if (failSave) throw new Error('database unavailable')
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
  if (method.endsWith('.read')) {
    const [ids, fields] = request.params as [number[], string[]]
    return ids.filter(id => rows.has(id)).map(id => {
      const row = rows.get(id)!
      return Object.fromEntries([
        ['id', id],
        ['rec_name', row.rec_name],
        ['_write', true],
        ['_delete', true],
        ...fields.filter(field => field !== 'rec_name' && !field.startsWith('_')).map(field => [field, row[field as keyof typeof row] ?? null]),
      ])
    })
  }
  if (method.endsWith('.search')) {
    if (failSearch && !searchFailed) {
      searchFailed = true
      throw new Error('search unavailable')
    }
    const [domain, offset, limit] = request.params as [unknown, number | null, number | null]
    let ids = [1, 2]
    if (containsText(domain, '%beta%')) ids = [2]
    if (containsText(domain, '%missing%')) ids = []
    return ids.slice(offset ?? 0, limit === null ? undefined : (offset ?? 0) + limit)
  }
  if (method.endsWith('.search_count')) return 2
  throw new Error(`Unexpected RPC: ${method}`)
}

async function openPreferences() {
  const tabs = ['General Settings', 'Regional Settings', 'Notifications', 'Access Rights', 'Advanced Settings']
  const extra = Array.from({ length: 14 }, (_, index) => `option_${index}`)
  const fields = Object.fromEntries(['name', ...extra].map((name, index) =>
    [name, { name, type: 'char', string: index ? `Option ${index}` : 'Name', required: index === 0 }]))
  const pair = (name: string) => `<label name="${name}"/><field name="${name}"/><newline/>`
  preferences.value = await PreferencesController.create({
    context: { language: 'en' },
    async call(request) {
      if (request.method.endsWith('.get_preferences_fields_view')) return {
        type: 'form',
        view_id: 60,
        arch: `<form>${pair('name')}<notebook>${tabs.map((title, index) =>
          `<page string="${title}">${(index ? extra.slice(index, index + 1) : extra).map(pair).join('')}</page>`
        ).join('')}</notebook></form>`,
        fields,
      }
      if (request.method.endsWith('.get_preferences')) return { name: 'Demo User' }
      if (request.method.endsWith('.read')) return [{ id: 1, name: 'Demo User', _write: true }]
      if (request.method.endsWith('.set_preferences')) return null
      throw new Error(`Unexpected RPC: ${request.method}`)
    },
  }, 1)
}

const context = { language: 'en' }
const session = { context, call }
const fields: Record<string, FieldDescription> = {
  name: { name: 'name', type: 'char', string: 'Name', required: true },
  code: { name: 'code', type: 'char', string: 'Code' },
}
if (denseForm) {
  Object.assign(fields, {
    description: { name: 'description', type: 'char', string: 'Description', translate: true, required: true },
    reference: { name: 'reference', type: 'many2one', relation: 'test.record', string: 'Refund account', required: true },
    percentage: { name: 'percentage', type: 'float', string: 'Percentage', required: true, digits: [58, 2] },
    children: { name: 'children', type: 'one2many', relation: 'test.record', relation_field: 'parent', string: 'Child records' },
  })
}
const formDefinition = {
  type: 'form',
  view_id: 29,
  arch: denseForm ? `
    <form col="6">
      <label name="name"/><field name="name"/>
      <label name="code"/><field name="code"/>
      <label name="reference"/><field name="reference"/>
      <label name="description"/><field name="description" colspan="5" translate="1"/>
      <notebook colspan="6">
        <page string="General">
          <label name="code"/><field name="code"/>
          <group col="1"><label name="percentage" string="Percentage:" xexpand="1"/></group>
          <group col="2"><field name="percentage" xexpand="0"/><label string="%" xexpand="1"/></group>
          <label name="reference"/><field name="reference" colspan="3"/>
          <field name="children" colspan="4" mode="tree" view_ids="17"/>
        </page>
      </notebook>
    </form>` : '<form col="2"><label name="name"/><field name="name"/><label name="code"/><field name="code"/></form>',
  fields,
} as const
const treeDefinition = {
  type: 'tree',
  view_id: 17,
  arch: '<tree><field name="name"/></tree>',
  fields,
} as const

const formModel = new Model('test.record', session)
const formGroup = new Group(formModel)
const formScreen = new ScreenController(formGroup, {
  mode: ['form'],
  viewIds: [29],
  viewsPreload: { 29: formDefinition },
})
const [edited] = formGroup.load([42])
await edited.set({ name: 'Order', code: 'ORD', rec_name: 'Order' }, false, false)
await formScreen.selectRecord(edited)

const searchModel = new Model('test.search', session)
const searchGroup = new Group(searchModel, { config: { limit: 1 } })
const searchScreen = new ScreenController(searchGroup, {
  mode: ['tree'],
  viewIds: [17],
  viewsPreload: { 17: treeDefinition },
})

const dialogs = new CommonDialogs()
const formController = shallowRef<FormWindowController>()
const searchController = shallowRef<SearchWindowController>()

function writeLog(value: string) {
  log.value = value
}

function openForm(saveCurrent: boolean) {
  formController.value = new FormWindowController(formScreen, result => {
    writeLog(`form:${result}`)
  }, {
    title: 'Order',
    breadcrumb: ['SO-2026-0418', 'Order'],
    saveCurrent,
  })
}

function openSearch() {
  searchController.value = new SearchWindowController(searchScreen, value => {
    writeLog(`search:${JSON.stringify(value)}`)
  }, {
    title: 'Record',
  })
}

function openChoice() {
    void dialogs.sur3b('Save the modified record?').then(
      value => writeLog(`choice:${String(value)}`),
      () => writeLog('choice:rejected'),
    )
}

function openAsk() {
  void dialogs.ask('What is the code?', 'code').then(
    value => writeLog(`ask:${String(value)}`),
    () => writeLog('ask:rejected'),
  )
}

function openError() {
  void dialogs.error(new Error('fixture failure')).then(() => writeLog('error:closed'))
}

function openMessage() {
  writeLog('')
  void dialogs.message('Your records have been updated.\n'.repeat(40)).then(
    value => writeLog(`message:${String(value)}`),
    () => writeLog('message:cancelled'),
  )
}

createApp({
  render() {
    return h('main', { class: 'sao-shell', style: 'padding: 16px;' }, [
      h('div', { style: 'display: flex; gap: 8px; margin-bottom: 12px;' }, [
        h('button', { type: 'button', 'data-action': 'open-save', onClick: () => openForm(true) }, 'Open Save Form'),
        h('button', { type: 'button', 'data-action': 'open-discard', onClick: () => openForm(false) }, 'Open Discard Form'),
        h('button', { type: 'button', 'data-action': 'open-search', onClick: openSearch }, 'Open Search'),
        h('button', { type: 'button', 'data-action': 'open-choice', onClick: openChoice }, 'Open Choice'),
        h('button', { type: 'button', 'data-action': 'open-ask', onClick: openAsk }, 'Open Ask'),
        h('button', { type: 'button', 'data-action': 'open-error', onClick: openError }, 'Open Error'),
      ]),
      h('output', { 'data-testid': 'event-log' }, log.value),
      h('div', { style: 'display: flex; gap: 8px;' }, [
        h('button', { type: 'button', onClick: () => void filters.value?.open(true) }, 'Open Filters'),
        h('button', { type: 'button', onClick: () => void openPreferences() }, 'Open Preferences'),
        h('button', { type: 'button', onClick: openMessage }, 'Open Message'),
      ]),
      h(SearchFilters, { ref: filters, parser: filterParser, locale: english, onSubmit: writeLog }),
      preferences.value ? h(PreferencesDialog, {
        controller: preferences.value,
        onClosed: () => { preferences.value = undefined },
      }) : null,
      h(CommonDialogHost, { dialogs }),
      formController.value ? h(FormDialog, {
        controller: formController.value,
        onClosed: () => {
          formController.value = undefined
        },
      }) : null,
      searchController.value ? h(SearchDialog, {
        controller: searchController.value,
        onClosed: () => {
          searchController.value = undefined
        },
      }) : null,
    ])
  },
}).mount('#app')
