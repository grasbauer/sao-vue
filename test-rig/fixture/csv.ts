import assert from 'node:assert/strict'
import { AuthApi } from '../../packages/client/src/auth/api'
import { Model } from '@sao-vue/sdk'
import { createRpcTransport } from '@sao-vue/sdk'
import type { ScreenController } from '../../packages/client/src/screens/controller'
import { CsvExportController, CsvImportController } from '../../packages/client/src/features/csv/controller'
import { parseCsv } from '../../packages/client/src/features/csv/model'

const [baseUrl, database, password] = process.argv.slice(2)
let cookie = ''
const send: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers)
  if (cookie) headers.set('Cookie', cookie)
  const response = await fetch(input, { ...init, headers })
  if (new URL(String(input)).pathname.endsWith('/session/login')) {
    cookie = response.headers.getSetCookie().find(value => value.startsWith('tryton_session='))?.split(';', 1)[0] ?? ''
  }
  return response
}
const auth = new AuthApi(baseUrl + '/', send)
const session = await auth.login(database, 'admin', null, 'en', async challenge => {
  assert.equal(challenge.type, 'password')
  return password
})
assert.ok(typeof session.userId === 'number')
assert.ok(cookie)

const rpc = createRpcTransport({
  baseUrl,
  database,
  context: () => ({ language: 'en' }),
  fetch: send,
})
const dataSession = { context: { language: 'en' }, call: rpc.call.bind(rpc) }
const groups = new Model('res.group', dataSession)
const fixtures = await groups.searchRead(
  [['name', 'in', ['Sao Fixture', 'Sao Fixture Child']]],
  ['name', 'parent'],
  { order: [['id', 'ASC']] },
)
assert.equal(fixtures.length, 2)
const ids = fixtures.map(row => row.id as number)

function fakeScreen() {
  return {
    model: groups,
    context: { language: 'en', date_format: '%x' },
    localContext: {},
    currentView: null,
    selectedRecords: ids.map(id => ({ id })),
    listedRecords: ids.map(id => ({ id })),
    selectedPaths: [],
    listedPaths: [],
    page: { text: '', offset: 0 },
    limit: null,
    order: null,
    searchText: '',
    attributes: { domain: [] },
    searchDomain: () => [],
  } as unknown as ScreenController
}

const downloads: [string, string][] = []
const exporter = new CsvExportController(fakeScreen(), 'Groups', [], {
  download: (csv, filename) => downloads.push([csv, filename]),
})
await exporter.open()
exporter.addSelected('name', 'Name')
exporter.addSelected('parent', 'Parent')
exporter.setRecordsScope('selected')
exporter.setLocaleFormat(false)
const exported = await exporter.exportCsv()
assert.ok(exported)
assert.equal(exported.size, 2)
assert.equal(downloads[0]?.[1], 'Groups.csv')
assert.ok(exported.csv.includes('Sao Fixture'))
const parsed = await parseCsv(exported.csv, exporter.dialect)
assert.equal(parsed.length, 3)
assert.deepEqual(parsed[0], ['Name', 'Parent'])
assert.deepEqual(parsed[1], exported.data[1].map(String))
assert.deepEqual(parsed[2], exported.data[2].map(String))

const importer = new CsvImportController(fakeScreen(), 'Groups')
await importer.open()
for (const word of parsed[0].map(String)) {
  assert.equal(await importer.autoSelect(word), true, `header ${word}`)
}
importer.setLinesToSkip(1)
const databaseRows = parsed.map((row, index) => index === 0 ? row : [`${String(row[0])} Copy`, row[1]])
const imported = await importer.importData(databaseRows)
if (imported !== 2) {
  console.error('CSV import failure:', importer.infoBar.messages.map(entry => entry.message))
}
assert.equal(imported, 2)
for (const row of databaseRows.slice(1)) {
  const matches = await groups.searchRead([['name', '=', row[0]]], ['name', 'parent'])
  assert.equal(matches.length, 1, `database row for ${String(row[0])}`)
  if (row[1]) {
    const parent = matches[0].parent
    const expectedParentId = fixtures.find(fixture => fixture.name === row[1])?.id
    const parentId = typeof parent === 'number' ? parent
      : Array.isArray(parent) ? parent[0]
        : parent && typeof parent === 'object' ? (parent as { id?: unknown }).id
          : undefined
    assert.deepEqual(parentId, expectedParentId, `parent of ${String(row[0])}: ${JSON.stringify(parent)}`)
  } else {
    assert.equal(matches[0].parent, null)
  }
}

const invalid = new CsvImportController(fakeScreen(), 'Groups')
await invalid.open()
invalid.addSelected('parent', 'Parent')
invalid.setLinesToSkip(0)
const beforeInvalid = await groups.searchCount([['name', '=', 'Sao Invalid CSV Parent']])
assert.equal(await invalid.importData([['No Such Parent']]), undefined)
assert.ok(invalid.infoBar.messages.length)
assert.equal(await groups.searchCount([['name', '=', 'Sao Invalid CSV Parent']]), beforeInvalid)

const templateName = 'CSV fixture export'
const ask = async () => templateName
const templateExporter = new CsvExportController(fakeScreen(), 'Groups', [], { ask })
await templateExporter.open()
templateExporter.addSelected('name', 'Name')
const templateId = await templateExporter.saveTemplate()
assert.equal(typeof templateId, 'number')
const templateLoader = new CsvExportController(fakeScreen(), 'Groups')
await templateLoader.open()
const template = templateLoader.predefinedExports.find(entry => entry.id === templateId)
assert.ok(template)
assert.equal(template.name, templateName)
await templateLoader.selectTemplate(template.id)
assert.deepEqual(templateLoader.selectedFields.map(field => field.path), ['name'])
templateLoader.selectedTemplate = template.id
await templateLoader.deleteTemplate()
assert.equal(templateLoader.predefinedExports.some(entry => entry.id === templateId), false)

await auth.logout(database)
console.log('Tryton CSV fixture passed: export file round-trip, database import comparison, invalid input and templates.')
