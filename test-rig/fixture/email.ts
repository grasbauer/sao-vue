import assert from 'node:assert/strict'
import { AuthApi } from '../../packages/client/src/auth/api'
import { Model } from '@sao-vue/sdk'
import { EmailComposeController } from '../../packages/client/src/features/email/controller'
import { createRpcTransport } from '@sao-vue/sdk'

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
const [group] = await groups.searchRead([['name', '=', 'Sao Fixture']], ['name'])
assert.ok(group)
const groupId = group.id as number

const reports = new Model('ir.action.report', dataSession)
const [report] = await reports.searchRead(
  [['report_name', '=', 'sao.fixture.report']],
  ['name', 'report_name'],
)
assert.ok(report)
const reportId = report.id as number

const templates = new Model('ir.email.template', dataSession)
const [template] = await templates.searchRead([['name', '=', 'Sao Fixture Email']], ['name'])
assert.ok(template)
const templateId = template.id as number

const record = {
  id: groupId,
  model: { name: 'res.group', session: dataSession },
  getContext: () => ({ language: 'en' }),
}
const controller = new EmailComposeController('Groups: Sao Fixture', record, [
  { id: reportId, type: 'ir.action.report', name: String(report.name) },
], templateId, {
  readFile: async () => new Uint8Array([102, 105, 120, 116, 117, 114, 101, 32, 117, 112, 108, 111, 97, 100, 10]),
})
await controller.open()

assert.equal(controller.to, 'fixture-to@example.org')
assert.equal(controller.cc, 'fixture-cc@example.org')
assert.equal(controller.bcc, 'fixture-bcc@example.org')
assert.equal(controller.subject, 'Sao fixture subject for Sao Fixture')
assert.ok(controller.body.includes('Sao fixture body for Sao Fixture'))
assert.deepEqual([...controller.selectedReports], [reportId])
const attachment = controller.attachments.find(entry => entry.name === 'seed-note.txt')
assert.ok(attachment)
controller.toggleAttachment(attachment.id, true)
controller.addFile({ name: 'fixture-upload.txt' } as File)

const emailId = await controller.send()
assert.equal(typeof emailId, 'number')
assert.equal(controller.closed, true)

const emails = new Model('ir.email', dataSession)
const [stored] = await emails.searchRead(
  [['id', '=', emailId]],
  ['subject', 'recipients', 'recipients_secondary', 'recipients_hidden'],
)
assert.ok(stored)
assert.equal(stored.subject, 'Sao fixture subject for Sao Fixture')
assert.ok(String(stored.recipients).includes('fixture-to@example.org'))
assert.ok(String(stored.recipients_secondary).includes('fixture-cc@example.org'))
assert.ok(String(stored.recipients_hidden).includes('fixture-bcc@example.org'))

await auth.logout(database)
console.log('Tryton email fixture passed: template composition, report generation, files and stored email.')
