/* global document, window */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { createApp, h, shallowRef } from 'vue'
import { Model } from '../../src/data'
import type { RpcObject, RpcValue } from '../../src/protocol/codec'
import type { RpcRequest } from '../../src/protocol/transport'
import type { ScreenController } from '../../src/screens/controller'
import CsvDialog from '../../src/features/csv/CsvDialog.vue'
import { CsvExportController, CsvImportController } from '../../src/features/csv/controller'
import '../../src/shell/theme.css'

const rootFields: RpcObject = {
  id: { name: 'id', type: 'integer', string: 'ID', readonly: true },
  name: { name: 'name', type: 'char', string: 'Name', translate: true },
  state: { name: 'state', type: 'selection', string: 'State' },
  parent: { name: 'parent', type: 'reference', string: 'Parent', relation: 'test.record' },
  lines: { name: 'lines', type: 'one2many', string: 'Lines', relation: 'test.line' },
}
const lineFields: RpcObject = {
  name: { name: 'name', type: 'char', string: 'Line Name' },
  amount: { name: 'amount', type: 'float', string: 'Amount' },
}

const requests: RpcRequest[] = []
const downloads: [string, string][] = []
const exportsState = {
  nextId: 91,
  templates: [{
    id: 7,
    name: 'Lines export',
    header: true,
    records: 'listed',
    ignore_search_limit: false,
    'export_fields.': [{ name: 'lines/name' }],
  }] as RpcObject[],
}
const rpc = {
  context: { language: 'en' },
  async call(request: RpcRequest): Promise<RpcValue> {
    requests.push(request)
    if (request.method === 'model.ir.lang.search_read') {
      return [{ code: 'en', name: 'English' }, { code: 'de', name: 'German' }]
    }
    if (request.method === 'model.test.record.fields_get') return rootFields
    if (request.method === 'model.test.line.fields_get') return lineFields
    if (request.method === 'model.test.record.import_data') {
      const rows = request.params?.[1] as unknown[][]
      return rows.length
    }
    if (request.method === 'model.test.record.export_data') {
      return [
        ['Name', 'State'],
        ['Alpha', 'Draft'],
        ['Beta', 'Done'],
      ]
    }
    if (request.method === 'model.test.record.export_data_domain') {
      return [
        ['Lines/Line Name'],
        ['Alpha'],
      ]
    }
    if (request.method === 'model.ir.export.get') return exportsState.templates
    if (request.method === 'model.ir.export.set') {
      const template = request.params?.[0] as RpcObject
      const id = exportsState.nextId++
      exportsState.templates.push({
        ...template,
        id,
        'export_fields.': (template.export_fields as { name: string }[]).map(({ name }) => ({ name })),
      })
      return id
    }
    if (request.method === 'model.ir.export.update') {
      const [id, values, fields] = request.params as [number, RpcObject, string[]]
      const index = exportsState.templates.findIndex(template => template.id === id)
      exportsState.templates[index] = {
        ...exportsState.templates[index],
        ...values,
        'export_fields.': fields.map(name => ({ name })),
      }
      return null
    }
    if (request.method === 'model.ir.export.unset') {
      const id = request.params?.[0] as number
      const index = exportsState.templates.findIndex(template => template.id === id)
      if (index >= 0) exportsState.templates.splice(index, 1)
      return null
    }
    throw new Error(`Unexpected RPC ${request.method}`)
  },
}

const model = new Model('test.record', rpc)
model.addFields(rootFields)
const screen = {
  model,
  context: { language: 'en', date_format: '%x' },
  localContext: {},
  currentView: null,
  selectedRecords: [{ id: 1 }, { id: 2 }],
  listedRecords: [{ id: 1 }, { id: 2 }],
  selectedPaths: [],
  listedPaths: [],
  page: { text: '', offset: 0 },
  limit: null,
  order: null,
  searchText: '',
  attributes: { domain: [] },
  searchDomain: () => [],
} as unknown as ScreenController

const active = shallowRef<CsvImportController | CsvExportController>()
const output = shallowRef('')
const host = {
  setup() {
    return () => h('main', [
      h('button', {
        id: 'open-import',
        onClick: () => {
          active.value = new CsvImportController(screen, 'Record')
        },
      }, 'Open import'),
      h('button', {
        id: 'open-export',
        onClick: () => {
          active.value = new CsvExportController(screen, 'Record', ['name', 'state'], {
            ask: async (question, name) => {
              output.value = `${question}|${name}`
              return 'Fixture export'
            },
            confirm: async message => {
              output.value = message
              return true
            },
            download: (csv, filename) => downloads.push([csv, filename]),
          })
        },
      }, 'Open export'),
      h('output', { id: 'rpc-output' }, output.value),
      active.value ? h(CsvDialog, {
        key: active.value.id,
        controller: active.value,
        onClosed: () => {
          active.value = undefined
        },
      }) : null,
    ])
  },
}

createApp(host).mount(document.body)

Object.assign(window, {
  __csvRequests: requests,
  __csvDownloads: downloads,
  __csvTemplates: exportsState.templates,
})
