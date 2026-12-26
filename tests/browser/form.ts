import { createApp, h, ref } from 'vue'
import { Group, Model } from '../../src/data'
import type { DataSession, FieldDescription } from '../../src/data'
import { DateOnly } from '../../src/core/values/temporal'
import { Encoder, Equal, Eval } from '../../src/domain/pyson'
import { ScreenController } from '../../src/screens/controller'
import { parseView } from '../../src/views/parser'
import type { FormView as FormViewDescriptor } from '../../src/views/schema'
import { FormViewController, SaoForm } from '../../src/views/form'
import type { FormActionPorts, LinkActionValue } from '../../src/views/form'

const params = new URLSearchParams(location.search)
const readonlyMode = params.get('readonly') === '1'
const footerMode = params.get('footer') === '1'
const saleTotalsMode = params.get('sale-totals') === '1'
const currencyMode = params.get('currency') === '1'
const currencySymbol = currencyMode ? 'symbol="currency"' : ''
const readonlyStyleMode = params.get('readonly-style') === '1'
const mobilePolishMode = params.get('mobile-polish') === '1'

if (readonlyStyleMode || mobilePolishMode) await import('../../src/shell/theme.css')

const encoder = new Encoder()
const pyson = (expr: unknown) => encoder.encode(expr)

const session: DataSession = {
  context: {},
  async call({ method }) {
    return method === 'model.currency.currency.get_symbol' ? ['USD', 1] : []
  },
}

const fields: Record<string, FieldDescription> = {
  state: { name: 'state', type: 'char', string: 'State' },
  name: {
    name: 'name',
    type: 'char',
    string: 'Name',
    states: pyson({ required: new Equal(new Eval('state'), 'confirmed') }),
  },
  code: {
    name: 'code',
    type: 'char',
    string: 'Code',
    states: pyson({ readonly: new Equal(new Eval('state'), 'done') }),
  },
  secret: {
    name: 'secret',
    type: 'char',
    string: 'Secret',
    states: pyson({ invisible: new Equal(new Eval('state'), 'draft') }),
  },
  deep_code: {
    name: 'deep_code',
    type: 'char',
    string: 'Deep Code',
    required: true,
  },
  payload: { name: 'payload', type: 'binary', string: 'Payload' },
  filename: { name: 'filename', type: 'char', string: 'Filename' },
}

if (saleTotalsMode) {
  for (const [name, string] of Object.entries({ untaxed_amount: 'Netto', tax_amount: 'Steuer', total_amount: 'Gesamt' })) {
    fields[name] = { name, type: 'float', string, readonly: true, digits: [16, 2] }
  }
  fields.currency = { name: 'currency', type: 'many2one', string: 'Currency', relation: 'currency.currency' }
}
if (readonlyStyleMode) {
  fields.empty_code = { name: 'empty_code', type: 'char', string: 'Empty code', readonly: true }
  fields.party = { name: 'party', type: 'many2one', string: 'Party', relation: 'test.party', readonly: true }
  fields.expiry = { name: 'expiry', type: 'date', string: 'Expiry', readonly: true }
  fields.notes = { name: 'notes', type: 'text', string: 'Notes', readonly: true }
}
if (mobilePolishMode) {
  fields.sale_date = { name: 'sale_date', type: 'date', string: 'Sale Date' }
}

const model = new Model('test.order', session)
model.addFields(fields)
const group = new Group(model)
const record = group.newRecord(false, 42)
group.add(record)
record.values.state = 'draft'
record.values.name = 'Order #42'
record.values.code = 'ORD-042'
record.values.secret = 'top-secret'
record.values.deep_code = ''
record.values.payload = 123456
record.values.filename = 'import-file'
if (saleTotalsMode) {
  Object.assign(record.values, { untaxed_amount: 100, tax_amount: 19, total_amount: 119, currency: 1 })
}
if (readonlyStyleMode) {
  Object.assign(record.values, {
    empty_code: '',
    party: 7,
    'party.': { rec_name: 'Example customer' },
    expiry: new DateOnly({ year: 2026, month: 1, day: 15 }),
    notes: 'Order notes',
  })
}
if (mobilePolishMode) record.values.sale_date = new DateOnly({ year: 2026, month: 1, day: 15 })
for (const key of Object.keys(fields)) record.loaded[key] = true

const screen = new ScreenController(group, {
  mode: ['form'],
  readonly: readonlyMode,
})
await screen.selectRecord(record)

const arch = mobilePolishMode ? `
  <form col="4" cursor="sale_date">
    <separator string="Sale #42" colspan="4"/>
    <label name="name" string="Reference"/>
    <field name="name"/>
    <label name="sale_date"/>
    <field name="sale_date"/>
    <label name="code" string="Number"/>
    <field name="code" readonly="1"/>
    <group col="-1" colspan="2">
      <link id="102" name="empty_moves" empty="hide"/>
      <link id="104" name="shipments" icon="tryton-open"/>
      <link id="105" name="invoices" icon="tryton-open"/>
      <link id="106" name="returns" icon="tryton-open"/>
    </group>
    <group col="-1" colspan="2">
      <button name="cancel" string="Cancel" icon="tryton-cancel"/>
      <button name="quote" string="Quote" icon="tryton-forward"/>
    </group>
  </form>
` : readonlyStyleMode ? `
  <form col="2">
    <label name="name" string="Editable order"/>
    <field name="name"/>
    <label name="empty_code" string="Readonly code (empty)"/>
    <field name="empty_code"/>
    <label name="code" string="Readonly code (filled)"/>
    <field name="code" readonly="1"/>
    <label name="party" string="Readonly party"/>
    <field name="party"/>
    <label name="expiry"/>
    <field name="expiry"/>
    <label name="notes"/>
    <field name="notes"/>
  </form>
` : saleTotalsMode ? `
  <form col="6">
    <separator string="Sale #42" colspan="6"/>
    <group col="2" colspan="3" yfill="1">
      <label name="state" string="Status"/>
      <field name="state" readonly="1"/>
    </group>
    <group col="10" colspan="3" yfill="1">
      <label name="untaxed_amount" xalign="1.0" xexpand="1" xfill="0"/>
      <field name="untaxed_amount" xalign="1.0" xexpand="0" ${currencySymbol}/>
      <newline/>
      <label name="tax_amount" xalign="1.0" xexpand="1" xfill="0"/>
      <field name="tax_amount" xalign="1.0" xexpand="0" ${currencySymbol}/>
      <newline/>
      <label name="total_amount" xalign="1.0" xexpand="1" xfill="0"/>
      <field name="total_amount" xalign="1.0" xexpand="0" ${currencySymbol}/>
    </group>
    <newline/>
    <group col="1" colspan="6" xalign="1" xexpand="0">
      <label string="Amounts in EUR"/>
    </group>
  </form>
` : `
  <form col="4" cursor="code">
    <label name="name"/>
    <field name="name"/>
    <label name="code"/>
    <field name="code"/>
    <label name="payload"/>
    <field name="payload" widget="binary" filename="filename" filename_visible="1"/>
    <group id="secret_group" col="2" colspan="4">
      <label name="secret"/>
      <field name="secret"/>
    </group>
    ${footerMode ? '' : `<group id="named_group" string="Actions" col="4" colspan="4">
      <button name="confirm" string="Confirm" states='${pyson({ readonly: new Equal(new Eval('state'), 'done') })}'/>
      <link id="101" name="invoices" icon="tryton-open"/>
      <link id="102" name="empty_moves" empty="hide"/>
      <link id="103" name="shipments" icon="tryton-open"/>
    </group>`}
    <notebook id="main_nb" colspan="4">
      <page id="p_draft" string="Draft Info" states='${pyson({ invisible: new Equal(new Eval('state'), 'confirmed') })}'>
        <separator string="Draft Section" colspan="4"/>
        <label name="name"/>
        <field name="name"/>
      </page>
      <page id="p_confirmed" string="Confirmed Info" states='${pyson({ invisible: new Equal(new Eval('state'), 'draft') })}'>
        <separator string="Confirmed Section" colspan="4"/>
        <label name="code"/>
        <field name="code"/>
      </page>
      <page id="p_advanced" string="Advanced">
        <group string="Extra Details" expandable="0" col="2" colspan="4">
          <label name="deep_code"/>
          <field name="deep_code"/>
        </group>
      </page>
    </notebook>
    ${footerMode ? `
      <group col="-1" colspan="2">
        <link id="101" name="invoices"/>
        <link id="103" name="shipments" icon="tryton-open"/>
      </group>
      <group col="-1" colspan="2">
        <button name="confirm" string="Confirm"/>
        <button name="cancel" string="Cancel"/>
      </group>
      <field name="secret" colspan="4"/>
    ` : ''}
  </form>
`

const parsed = parseView({ type: 'form', view_id: 1, arch, fields })
if (parsed.type !== 'form') throw new Error('Expected form view')
const view: FormViewDescriptor = parsed

const lastEvent = ref('')
const actions: Record<number, LinkActionValue> = {
  101: { name: 'Invoices', res_model: 'account.invoice', pyson_domain: pyson([]) },
  102: { name: 'Moves', res_model: 'account.move', pyson_domain: pyson([]) },
  103: {
    name: 'Shipments',
    res_model: 'stock.shipment',
    pyson_domain: pyson([]),
    domains: [
      ['Waiting', pyson([['state', '=', 'waiting']]), true],
      ['Done', pyson([['state', '=', 'done']]), true],
    ],
  },
  104: { name: 'Shipments', res_model: 'test.shipment', pyson_domain: pyson([]) },
  105: { name: 'Invoices', res_model: 'test.invoice', pyson_domain: pyson([]) },
  106: { name: 'Returns', res_model: 'test.return', pyson_domain: pyson([]) },
}

const ports: FormActionPorts = {
  executeButton(btn) {
    lastEvent.value = `button:${btn.name}`
  },
  loadAction: async id => actions[id],
  searchCount: async (resModel, domain) => {
    if (resModel === 'stock.shipment') return JSON.stringify(domain).includes('done') ? 3 : 0
    return resModel === 'account.invoice' ? 120 : 0
  },
  executeAction(id) {
    lastEvent.value = `link:${id}`
  },
}

const controller = new FormViewController(view, screen, ports)

async function setState(next: string) {
  record.values.state = next
  await controller.display()
}

createApp({
  render: () => h('main', {
    class: readonlyStyleMode || mobilePolishMode ? 'sao-shell' : undefined,
    style: 'padding: 16px; max-width: 960px;',
  }, [
    saleTotalsMode || readonlyStyleMode || mobilePolishMode ? null : h('div', { class: 'fixture-controls', style: 'display: flex; gap: 8px; margin-bottom: 12px;' }, [
      h('button', { type: 'button', 'data-action': 'draft', onClick: () => void setState('draft') }, 'Draft'),
      h('button', { type: 'button', 'data-action': 'confirmed', onClick: () => void setState('confirmed') }, 'Confirmed'),
      h('button', { type: 'button', 'data-action': 'done', onClick: () => void setState('done') }, 'Done'),
      h('button', {
        type: 'button',
        'data-action': 'focus-cursor',
        onClick: () => void controller.focus(false, true),
      }, 'Focus Cursor'),
      h('button', {
        type: 'button',
        'data-action': 'validate-focus',
        onClick: async () => {
          record.validate(['name', 'code', 'deep_code'])
          await controller.display()
          await controller.focus(false, false)
        },
      }, 'Validate & Focus'),
      h('output', { 'data-testid': 'event-log' }, lastEvent.value),
    ]),
    h(SaoForm, { view, screen, controller }),
  ]),
}).mount('#app')
