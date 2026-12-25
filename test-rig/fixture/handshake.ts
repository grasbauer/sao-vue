import assert from 'node:assert/strict'
import { AuthApi, authStatus } from '../../src/auth/api'
import { DateTime } from '../../src/core/values/temporal'
import { Group, Model } from '../../src/data'
import type { FieldDescription } from '../../src/data'
import { RpcError } from '../../src/protocol/errors'
import { createRpcTransport } from '../../src/protocol/transport'

const [baseUrl, database, password] = process.argv.slice(2)
let cookie = ''
let unauthorizedChallenge: string | null | undefined
const send: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers)
  if (cookie) headers.set('Cookie', cookie)
  const response = await fetch(input, { ...init, headers })
  if (response.status === 401) unauthorizedChallenge = response.headers.get('WWW-Authenticate')
  if (new URL(String(input)).pathname.endsWith('/session/login')) {
    cookie = response.headers.getSetCookie().find(value => value.startsWith('tryton_session='))?.split(';', 1)[0] ?? ''
  }
  return response
}
const auth = new AuthApi(baseUrl + '/', send)
const rejectedAnswers: boolean[] = []
const session = await auth.login(database, 'admin', null, 'en', async challenge => {
  assert.equal(challenge.type, 'password')
  assert.equal(challenge.name, 'password')
  rejectedAnswers.push(challenge.previousAnswerRejected)
  if (rejectedAnswers.length > 2) assert.fail('Unexpected repeated password rejection')
  return rejectedAnswers.length === 1 ? 'not-the-fixture-password' : password
})
assert.ok(typeof session.userId === 'number')
assert.deepEqual(rejectedAnswers, [false, true])
assert.ok(cookie, 'Tryton login must issue a session cookie')

const rpc = createRpcTransport({
  baseUrl,
  database,
  context: () => ({ language: 'en' }),
  fetch: send,
})
const request = { method: 'model.res.group.search_read' }
const fields = ['name', 'create_date']
const result = await rpc.call({
  ...request,
  params: [[['name', '=', 'Sao Fixture']], 0, null, null, fields],
})
assert.ok(Array.isArray(result) && result.length === 1)
const [group] = result
assert.ok(group !== null && typeof group === 'object' && 'name' in group)
assert.equal(group.name, 'Sao Fixture')
assert.ok('create_date' in group && group.create_date instanceof DateTime)
assert.ok(group.create_date.isValid())
assert.ok('id' in group && typeof group.id === 'number')

const match = await rpc.call({
  ...request,
  params: [[['id', '=', group.id], ['create_date', '<=', group.create_date]], 0, null, null, ['name']],
})
assert.deepEqual(match, [{ id: group.id, name: 'Sao Fixture' }])

const dataSession = { context: { language: 'en' }, call: rpc.call.bind(rpc) }
const sequence = new Model('ir.sequence', dataSession)
sequence.addFields(await sequence.execute<Record<string, FieldDescription>>(
  'fields_get', [['prefix', 'suffix', 'type', 'padding', 'number_next', 'preview']],
))
const draft = new Group(sequence).newRecord()
await draft.defaultGet()
assert.equal(draft.fieldGet('type'), 'incremental')
await draft.fieldSetClient('prefix', 'S-')
await draft.fieldSetClient('padding', 3)
assert.equal(draft.fieldGet('preview'), 'S-001')

const groups = new Model('res.group', dataSession)
groups.addFields(await groups.execute<Record<string, FieldDescription>>('fields_get', [['name', 'active']]))
const records = new Group(groups)
const created = records.add(records.newRecord())
await created.defaultGet({ name: 'Sao Mutation Fixture' })
assert.equal(created.fieldGet('active'), true)
await created.save()
assert.ok(created.id >= 0)
assert.deepEqual(await groups.read([created.id], ['name']), [{ id: created.id, name: 'Sao Mutation Fixture' }])

await created.fieldSetClient('name', 'Sao Mutation Saved')
await created.save()
assert.equal(created.fieldGet('name'), 'Sao Mutation Saved')
await created.fieldSetClient('name', 'Sao Fixture')
await assert.rejects(created.save(), error => error instanceof RpcError && error.failure.kind === 'user-error')
assert.equal(created.fieldGet('name'), 'Sao Fixture')
created.cancel()
await created.reload()
assert.equal(created.fieldGet('name'), 'Sao Mutation Saved')

const before = created.getTimestamp()[`res.group,${created.id}`]
assert.ok(before)
await groups.execute('write', [[created.id], { name: 'Sao Mutation External' }])
const [external] = await groups.read([created.id], ['name', '_timestamp'])
assert.notEqual(external._timestamp, before)
await created.fieldSetClient('name', 'Sao Mutation Stale')
await assert.rejects(created.save(), error => error instanceof RpcError && error.failure.kind === 'concurrency')
assert.deepEqual(await groups.read([created.id], ['name']), [{ id: created.id, name: 'Sao Mutation External' }])
created.cancel()
await created.reload()
records.remove(created, false)
await records.save()
assert.deepEqual(await groups.search([['id', '=', created.id]]), [])
console.log('Tryton record mutation fixture passed: defaults, dependent change, CRUD, rollback and stale-write rejection.')

const device = await rpc.call({ method: 'model.res.user.device.renew', params: [null] })
assert.equal(typeof device, 'string')
await auth.logout(database)
const stale = await fetch(`${baseUrl}/${database}/rpc/`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Cookie: cookie },
  body: JSON.stringify({ id: 0, method: request.method, params: [[], 0, null, null, fields, {}] }),
})
assert.equal(stale.status, 401)
assert.equal(stale.headers.get('WWW-Authenticate'), 'Basic realm="Tryton"')
await stale.body?.cancel()
unauthorizedChallenge = undefined
await assert.rejects(rpc.call({ ...request, params: [[], 0, null, null, fields] }), error => authStatus(error, 401))
assert.equal(unauthorizedChallenge, null)
console.log('Tryton transport handshake passed: cookie-authenticated RPC and tagged datetime round-trip.')
console.log('Tryton session handshake passed: password challenge, device renewal and logout invalidation.')
console.log('Tryton auth regressions passed: wrong-password feedback signal and no Basic challenge for a stale AJAX session.')
