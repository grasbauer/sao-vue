import { createApp, h, ref, shallowRef } from 'vue'
import { DateTime } from '../../src/core/values/temporal'
import { DataRecord, Group, Model } from '../../src/data'
import type { FieldDescription } from '../../src/data'
import { RecordLogController } from '../../src/features/resources'
import { loadLocale } from '../../src/i18n/locale'
import RecordLogDialog from '../../src/features/resources/RecordLogDialog.vue'
import type { RpcValue } from '../../src/protocol/codec'
import type { RpcRequest } from '../../src/protocol/transport'
import '../../src/shell/theme.css'

const requests: RpcRequest[] = []
;(window as unknown as { rpcRequests: RpcRequest[] }).rpcRequests = requests

const created = DateTime.fromEpochMilliseconds(Date.UTC(2026, 9, 6, 8, 15, 20))
const modified = DateTime.fromEpochMilliseconds(Date.UTC(2026, 9, 6, 8, 15, 23))

function partyRows(ids: readonly number[], fields: readonly string[]) {
  return ids.map(id => ({
    id,
    ...(fields.includes('rec_name') ? { rec_name: 'Angela Martin' } : {}),
    ...(fields.includes('create_uid.rec_name') ? { 'create_uid.': { rec_name: 'admin' } } : {}),
    ...(fields.includes('create_date') ? { create_date: created } : {}),
    ...(fields.includes('write_uid.rec_name') ? { 'write_uid.': { rec_name: 'admin' } } : {}),
    ...(fields.includes('write_date') ? { write_date: modified } : {}),
    ...(fields.includes('xml_id') ? { xml_id: 'party.party_main' } : {}),
  }))
}

const logFields: Record<string, FieldDescription> = {
  resource: {
    name: 'resource', type: 'reference', string: 'Ressource', selection: [['party.party', 'Party']],
  },
  last_modification: { name: 'last_modification', type: 'datetime', string: 'Letzte Änderung' },
  user: { name: 'user', type: 'many2one', relation: 'res.user', string: 'Benutzer' },
  event: {
    name: 'event', type: 'selection', string: 'Ereignis',
    selection: [['create', 'Erstellt'], ['write', 'Geändert'], ['delete', 'Gelöscht']],
  },
  action: { name: 'action', type: 'char', string: 'Aktion' },
}

async function call(request: RpcRequest): Promise<RpcValue> {
  requests.push(request)
  if (request.method === 'model.party.party.read') {
    return partyRows(request.params?.[0] as number[], request.params?.[1] as string[])
  }
  if (request.method === 'model.ir.model.log.fields_view_get') {
    const type = request.params?.[1] === 'form' ? 'form' : 'tree'
    return {
      type,
      view_id: type === 'tree' ? 61 : 62,
      arch: type === 'tree'
        ? '<tree>'
          + '<field name="resource" expand="2"/>'
          + '<field name="last_modification" widget="date" string="Datum"/>'
          + '<field name="last_modification" widget="time" string="Stunde"/>'
          + '<field name="user" expand="1"/>'
          + '<field name="event"/>'
          + '<field name="action" expand="1"/>'
          + '</tree>'
        : '<form><label name="user"/><field name="user"/>'
          + '<label name="create_date" string="at"/><field name="create_date"/>'
          + '<label name="resource"/><field name="resource"/>'
          + '<group id="event_action" col="-1" colspan="2">'
          + '<field name="event"/><field name="action"/>'
          + '</group></form>',
      fields: {
        ...logFields,
        create_date: { name: 'create_date', type: 'datetime', string: 'Created at' },
      },
    } as unknown as RpcValue
  }
  if (request.method === 'model.ir.model.log.search') return [5]
  if (request.method === 'model.ir.model.log.read') {
    return ((request.params?.[0] ?? []) as number[]).map(id => ({
      id,
      resource: 'party.party,42',
      'resource.': { rec_name: 'Angela Martin' },
      last_modification: modified,
      user: 1,
      'user.': { rec_name: 'admin' },
      event: 'write',
      'event:string': 'Geändert',
      action: 'Payment term sale, Payment term purchase',
      rec_name: '06.10.2026 08:15:23',
      _write: false,
      _delete: false,
    }))
  }
  throw new Error(`Unexpected RPC: ${request.method}`)
}

const session = { context: { language: 'de', date_format: '%d.%m.%Y' }, call }
const model = new Model('party.party', session)
const group = new Group(model, { context: { language: 'de', date_format: '%d.%m.%Y' } })
const party = new DataRecord(model, 42, group)
const locale = await loadLocale('de')
const controller = shallowRef<RecordLogController>()
const log = ref('')

function open() {
  controller.value = new RecordLogController(party, { datePattern: '%d.%m.%Y', locale })
}

createApp({
  render() {
    return h('main', { class: 'sao-shell', style: 'padding: 16px;' }, [
      h('button', { type: 'button', 'data-action': 'open-logs', onClick: open }, 'Open Logs'),
      h('output', { 'data-testid': 'event-log' }, log.value),
      controller.value ? h(RecordLogDialog, {
        controller: controller.value,
        locale,
        onClosed: () => {
          controller.value = undefined
          log.value = 'closed'
        },
        onError: (error: unknown) => {
          log.value = error instanceof Error ? error.message : String(error)
        },
      }) : null,
    ])
  },
}).mount('#app')
