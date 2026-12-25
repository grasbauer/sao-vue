// @vitest-environment jsdom

import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import type { PropType } from 'vue'
import { describe, expect, test, vi } from 'vitest'
import { Group, Model } from '../../data'
import type { DataSession, FieldDescription } from '../../data'
import type { DataRecordLike } from '../../data/types'
import { Encoder, Eval, Equal } from '../../domain/pyson'
import type { RpcValue } from '../../protocol/codec'
import { ScreenController } from '../../screens/controller'
import { parseView } from '../parser'
import type { FormField, FormView as FormViewDescriptor } from '../schema'
import { FormViewController } from './controller'
import FormView from './FormView.vue'
import type { FormActionPorts, LinkActionValue } from './state'

const encoder = new Encoder()
const pyson = (expr: unknown) => encoder.encode(expr)

function createSession(
  handler: (method: string, params: readonly RpcValue[]) => RpcValue | Promise<RpcValue> = () => [],
): DataSession {
  return {
    context: {},
    async call(request) {
      return handler(request.method, request.params ?? [])
    },
  }
}

async function createRecordSetup(
  fields: Record<string, Partial<FieldDescription>>,
  values: Record<string, unknown>,
  options: {
    id?: number
    readonly?: boolean
    rpc?: (method: string, params: readonly RpcValue[]) => RpcValue | Promise<RpcValue>
  } = {},
) {
  const session = createSession(options.rpc)
  const model = new Model('test.doc', session)
  const fullFields: Record<string, FieldDescription> = {}
  for (const [name, desc] of Object.entries(fields)) {
    fullFields[name] = { name, type: 'char', string: name, ...desc }
  }
  model.addFields(fullFields)
  const group = new Group(model)
  const record = group.newRecord(false, options.id ?? 1)
  group.add(record)
  for (const [key, value] of Object.entries(values)) {
    record.values[key] = value
    record.loaded[key] = true
  }
  for (const name of Object.keys(fullFields)) {
    record.loaded[name] = true
  }
  const screen = new ScreenController(group, {
    mode: ['form'],
    readonly: options.readonly,
  })
  await screen.selectRecord(record)
  return { session, model, group, record, screen, fields: fullFields }
}

function parseForm(arch: string, fields?: Record<string, FieldDescription>): FormViewDescriptor {
  const view = parseView({ type: 'form', view_id: 10, arch, fields })
  if (view.type !== 'form') throw new Error('Expected form view')
  return view
}

function isShown(wrapper: { element: Element }): boolean {
  return (wrapper.element as HTMLElement).style.display !== 'none'
}

describe('FormView layout, conditional states, containers, buttons, links, and focus', () => {
  test('stacks adjacent captions without colons and keeps checkbox captions inline', async () => {
    const { screen, fields } = await createRecordSetup(
      {
        name: { string: 'Name' },
        active: { type: 'boolean', string: 'Active' },
        label_only: { string: 'Label Only' },
        field_only: { string: 'Field Only' },
        hidden: { string: 'Hidden' },
      },
      { name: 'Acme', active: true },
    )
    const view = parseForm(`
      <form col="4">
        <label name="name" string="Name:   " help="Customer display name"/>
        <field name="name" help="Used on documents"/>
        <label name="active" string="Active:"/>
        <field name="active"/>
        <label name="label_only"/>
        <field name="label_only" invisible="1"/>
        <label name="field_only" invisible="1"/>
        <field name="field_only"/>
        <label name="hidden" invisible="1"/>
        <field name="hidden" invisible="1"/>
      </form>
    `, fields)
    const controller = new FormViewController(view, screen)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await nextTick()

    const pair = wrapper.get('.form-item--stacked:has(> [data-field-name="name"])')
    const label = pair.get('.form-label')
    const field = pair.get('.form-field')
    expect(pair.element.firstElementChild).toBe(label.element)
    expect(label.text()).toBe('Name')
    expect(label.attributes('title')).toBe('Customer display name')
    expect(field.attributes('title')).toBe('Used on documents')
    expect(label.attributes('for')).toBe(field.get('input').attributes('id'))

    const boolean = wrapper.get('.form-item--inline')
    expect(boolean.get('.form-label').text()).toBe('Active')
    const checkbox = boolean.get('input[type="checkbox"]')
    expect(boolean.get('.form-label').attributes('for')).toBe(checkbox.attributes('id'))
    expect((checkbox.element as HTMLInputElement).checked).toBe(true)

    const labelOnly = wrapper.get('.form-item:has(> [data-field-name="label_only"])')
    expect(labelOnly.classes()).not.toContain('empty')
    expect(isShown(labelOnly.get('.form-label'))).toBe(true)
    expect(isShown(labelOnly.get('.form-field'))).toBe(false)
    const fieldOnly = wrapper.get('.form-item:has(> [data-field-name="field_only"])')
    expect(fieldOnly.classes()).not.toContain('empty')
    expect(isShown(fieldOnly.get('.form-label'))).toBe(false)
    expect(isShown(fieldOnly.get('.form-field'))).toBe(true)
    expect(wrapper.get('.form-item:has(> [data-field-name="hidden"])').classes()).toContain('empty')
    wrapper.unmount()
  })

  test('aligns default-height fields only in rows with visible mixed captions', async () => {
    const { screen, fields } = await createRecordSetup({
      inline: { string: 'Inline' },
      stacked: { string: 'Stacked' },
      top: { string: 'Top' },
      later: { string: 'Later' },
      hidden: { string: 'Hidden' },
    }, {})
    const view = parseForm(`
      <form col="-1">
        <field name="inline"/>
        <label name="stacked"/><field name="stacked"/>
        <field name="top" yalign="0"/>
        <newline/>
        <field name="later"/>
        <label name="hidden" invisible="1"/><field name="hidden"/>
      </form>
    `, fields)
    const controller = new FormViewController(view, screen)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await nextTick()

    expect(wrapper.findAll('.form-item--align-field-bottom > .form-field')
      .map(field => field.attributes('data-field-name'))).toEqual(['inline', 'stacked'])
    wrapper.unmount()
  })

  test('evaluates XML and PYSON conditional states on fields, labels, groups, and notebooks', async () => {
    const stateHidden = pyson({ invisible: new Equal(new Eval('state'), 'draft') })
    const stateRequired = pyson({ required: new Equal(new Eval('state'), 'confirmed') })
    const stateReadonly = pyson({ readonly: new Equal(new Eval('state'), 'done') })

    const { record, screen, fields } = await createRecordSetup(
      {
        state: { type: 'char', string: 'State' },
        name: { type: 'char', string: 'Name', states: stateRequired },
        secret: { type: 'char', string: 'Secret', states: stateHidden },
        notes: { type: 'char', string: 'Notes', states: stateReadonly },
      },
      { state: 'draft', name: 'Doc 1', secret: 'xyz', notes: 'hi' },
    )

    const arch = `
      <form col="2">
        <label name="name"/>
        <field name="name"/>
        <group id="nameless" col="2">
          <label name="secret"/>
          <field name="secret"/>
        </group>
        <group id="named" string="Named Group" col="2">
          <field name="secret"/>
        </group>
        <notebook id="nb">
          <page id="p1" string="Draft Page" states='${pyson({ invisible: new Equal(new Eval('state'), 'confirmed') })}'>
            <field name="notes"/>
          </page>
          <page id="p2" string="Confirmed Page" states='${pyson({ invisible: new Equal(new Eval('state'), 'draft') })}'>
            <field name="name"/>
          </page>
        </notebook>
      </form>
    `
    const view = parseForm(arch, fields)
    const controller = new FormViewController(view, screen)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await nextTick()

    // In draft: secret is invisible, so nameless group auto-collapses while named group stays visible
    const groups = wrapper.findAll('fieldset.form-group_')
    expect(groups).toHaveLength(2)
    expect(groups[0].classes()).not.toContain('form-group--titled')
    expect(groups[1].classes()).toContain('form-group--titled')
    expect(groups[1].get('legend').text()).toBe('Named Group')
    expect(isShown(groups[0])).toBe(false)
    expect(isShown(groups[1])).toBe(true)

    // In draft: page 0 ("Draft Page") is active, page 1 is hidden
    const tabs = wrapper.findAll('[role="tab"]')
    expect(tabs[0].attributes('aria-selected')).toBe('true')
    expect(tabs[1].element.closest('li')?.hasAttribute('hidden')).toBe(true)

    // Label for name has mnemonic wiring and editable class (not required yet in draft)
    const nameLabel = wrapper.find('label.form-label')
    const nameInput = wrapper.find('input[name="name"]')
    expect(nameLabel.classes()).toContain('editable')
    expect(nameLabel.classes()).not.toContain('required')
    expect(nameLabel.attributes('for')).toBe(nameInput.attributes('id'))
    expect(nameInput.attributes('aria-labelledby')).toBe(nameLabel.attributes('id'))
    expect(nameInput.attributes('accesskey')).toBe('a')

    // Switch record to confirmed: nameless group appears, name becomes required, active notebook page switches to p2!
    record.values.state = 'confirmed'
    await controller.display()
    await nextTick()

    expect(isShown(groups[0])).toBe(true)
    expect(nameLabel.classes()).toContain('required')
    expect(wrapper.find('[data-field-name="name"]').classes()).toContain('required')
    expect(tabs[0].element.closest('li')?.hasAttribute('hidden')).toBe(true)
    expect(tabs[1].attributes('aria-selected')).toBe('true')

    // Switch record to done: notes becomes readonly
    record.values.state = 'done'
    await controller.display()
    await nextTick()
    expect(wrapper.find('[data-field-name="notes"]').classes()).toContain('readonly')
    expect(wrapper.find('input[name="notes"]').attributes('readonly')).toBeDefined()

    wrapper.unmount()
  })

  test('hides notebook when all pages are invisible and supports dynamic label text when string=""', async () => {
    const alwaysHidden = pyson({ invisible: true })
    const { screen, fields } = await createRecordSetup(
      {
        title: { type: 'char', string: 'Title' },
      },
      { title: 'Dynamic Heading' },
    )
    const arch = `
      <form col="2">
        <label name="title" string=""/>
        <separator name="title" string="" xalign="0.5"/>
        <notebook>
          <page string="P1" states='${alwaysHidden}'><field name="title"/></page>
        </notebook>
      </form>
    `
    const view = parseForm(arch, fields)
    const controller = new FormViewController(view, screen)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await nextTick()

    expect(wrapper.find('label.form-label').text()).toBe('Dynamic Heading')
    expect(wrapper.find('.form-separator label').text()).toBe('Dynamic Heading')
    expect(wrapper.find('.form-separator label').attributes('style')).toContain('text-align: center')
    expect(wrapper.find('.form-notebook').attributes('style')).toContain('display: none')
    expect(isShown(wrapper.find('.form-notebook'))).toBe(false)

    wrapper.unmount()
  })

  test('screenReadonly omits buttons and forces all fields readonly', async () => {
    const { screen, fields } = await createRecordSetup(
      { name: { type: 'char', string: 'Name' } },
      { name: 'Locked' },
      { readonly: true },
    )
    const arch = `
      <form col="2">
        <field name="name" readonly="0"/>
        <button name="confirm" string="Confirm"/>
      </form>
    `
    const view = parseForm(arch, fields)
    const controller = new FormViewController(view, screen)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await nextTick()

    expect(controller.buttons).toEqual([])
    expect(wrapper.findAll('button.form-button')).toHaveLength(0)
    expect(wrapper.find('[data-field-name="name"]').classes()).toContain('readonly')
    expect(wrapper.find('input[name="name"]').attributes('readonly')).toBeDefined()

    wrapper.unmount()
  })

  test('buttons handle states, rule clicks badge, parent modified disabling, and click dispatch', async () => {
    const executed: string[] = []
    const { record, screen, fields } = await createRecordSetup(
      {
        state: { type: 'char', string: 'State' },
      },
      { state: 'draft' },
      {
        rpc: method => {
          if (method === 'model.ir.model.button.click.get_click') {
            return { 1: 'Alice', 2: 'Bob' }
          }
          return []
        },
      },
    )

    const arch = `
      <form col="2">
        <button name="confirm" string="Confirm" rule="1" icon="tryton-ok"
          states='${pyson({ readonly: new Equal(new Eval('state'), 'done') })}'/>
        <button name="preview" string="Preview" type="instance"/>
      </form>
    `
    const view = parseForm(arch, fields)
    const ports: FormActionPorts = {
      executeButton: btn => { executed.push(btn.name) },
    }
    const controller = new FormViewController(view, screen, ports)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 0))
    await nextTick()

    expect(controller.buttons.map(b => b.name)).toEqual(['confirm', 'preview'])
    const confirmBtn = wrapper.find('button[name="confirm"]')
    expect(confirmBtn.attributes('disabled')).toBeUndefined()
    expect(confirmBtn.find('.badge').text()).toBe('2')
    expect(confirmBtn.find('.badge').attributes('title')).toBe('By: Alice, Bob')

    await confirmBtn.trigger('click')
    expect(executed).toEqual(['confirm'])
    // Clicking disables until next display()
    expect(confirmBtn.attributes('disabled')).toBeDefined()

    // Simulate parent modified: class button disabled, instance button still enabled
    const parentGroup = new Group(record.model)
    const parentRecord = parentGroup.newRecord(false, 99)
    parentRecord.modifiedFields.state = true
    record.group.parent = parentRecord
    await controller.display()
    await nextTick()
    expect(wrapper.find('button[name="confirm"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('button[name="preview"]').attributes('disabled')).toBeUndefined()

    wrapper.unmount()
  })

  test('links hide for unsaved records, fetch action counts, cap at 99+, and support empty="hide"', async () => {
    const clicked: number[] = []
    const action42: LinkActionValue = {
      name: 'Invoices',
      res_model: 'account.invoice',
      pyson_domain: pyson([['party', '=', new Eval('active_id')]]),
    }
    const action43: LinkActionValue = {
      name: 'Empty Link',
      res_model: 'account.move',
      pyson_domain: pyson([]),
    }

    const { screen, fields } = await createRecordSetup(
      { name: { type: 'char', string: 'Name' } },
      { name: 'Partner' },
      { id: 7 },
    )
    const arch = `
      <form col="2">
        <link id="42" name="invoices"/>
        <link id="43" name="moves" empty="hide"/>
      </form>
    `
    const view = parseForm(arch, fields)
    const ports: FormActionPorts = {
      loadAction: async id => (id === 42 ? action42 : action43),
      searchCount: async model => (model === 'account.invoice' ? 120 : 0),
      executeAction: actionId => { clicked.push(actionId) },
    }
    const controller = new FormViewController(view, screen, ports)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await new Promise(resolve => setTimeout(resolve, 0))
    await nextTick()

    const link42 = wrapper.find('button[name="invoices"]')
    const link43 = wrapper.find('button[name="moves"]')
    expect(isShown(link42)).toBe(true)
    expect(link42.text()).toContain('Invoices')
    expect(link42.find('.badge').text()).toBe('99+')
    expect(isShown(link43)).toBe(false)

    await link42.trigger('click')
    expect(clicked).toEqual([42])

    // Unsaved record hides links
    const unsaved = screen.group.newRecord(false, -1)
    screen.group.add(unsaved)
    await screen.selectRecord(unsaved)
    await controller.display()
    await nextTick()
    expect(isShown(wrapper.find('button[name="invoices"]'))).toBe(false)

    wrapper.unmount()
  })

  test('images render icon, url with url_size, color swatch, border classes, and block javascript: urls', async () => {
    const { screen, fields } = await createRecordSetup(
      {
        photo: { type: 'char', string: 'Photo' },
        swatch: { type: 'char', string: 'Swatch' },
        bad: { type: 'char', string: 'Bad' },
      },
      {
        photo: 'https://example.test/avatar.png',
        swatch: '#32ad52',
        bad: 'javascript:alert(1)',
      },
    )
    const arch = `
      <form col="4">
        <image name="tryton-ok" size="32" border="rounded"/>
        <image name="photo" type="url" url_size="s" size="64" border="circle"/>
        <image name="swatch" type="color" size="24"/>
        <image name="bad" type="url"/>
      </form>
    `
    const view = parseForm(arch, fields)
    const controller = new FormViewController(view, screen)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await nextTick()

    const imgs = wrapper.findAll('.form-image_ img')
    expect(imgs[0].attributes('src')).toContain('tryton-ok.svg')
    expect(imgs[0].classes()).toContain('img-rounded')
    expect(imgs[0].attributes('width')).toBe('32px')

    expect(imgs[1].attributes('src')).toBe('https://example.test/avatar.png?s=64')
    expect(imgs[1].classes()).toContain('img-circle')

    expect(imgs[2].attributes('src')).toContain('data:image/gif')
    expect(imgs[2].attributes('style')).toContain('background-color')

    expect(imgs[3].attributes('src')).toBeUndefined()

    wrapper.unmount()
  })

  test('focus() handles cursor attribute, invalid field priority, notebook switching, expander opening, and keyboard tabs', async () => {
    const { record, screen, fields } = await createRecordSetup(
      {
        first: { type: 'char', string: 'First' },
        second: { type: 'char', string: 'Second', required: true },
        deep: { type: 'char', string: 'Deep', required: true },
        hidden_page_field: { type: 'char', string: 'Hidden page field' },
        hidden_field: { type: 'char', string: 'Hidden field' },
      },
      { first: 'ok', second: 'ok', deep: '' },
    )
    const arch = `
      <form col="2" cursor="second">
        <field name="first"/>
        <field name="hidden_field" invisible="1"/>
        <notebook>
          <page string="Tab 1">
            <field name="second"/>
          </page>
          <page string="Tab 2">
            <group string="More" expandable="0">
              <field name="deep"/>
            </group>
          </page>
          <page string="Tab 3" states='${pyson({ invisible: new Equal(new Eval('first'), 'ok') })}'>
            <field name="hidden_page_field"/>
          </page>
        </notebook>
      </form>
    `
    const view = parseForm(arch, fields)
    const controller = new FormViewController(view, screen)
    const wrapper = mount(FormView, {
      props: { view, screen, controller },
      attachTo: document.body,
    })
    await controller.display()
    await nextTick()

    expect(wrapper.find('.form-validation-strip').exists()).toBe(false)
    // Initial focus goes to cursor="second"
    await controller.focus(false, true)
    expect(document.activeElement).toBe(wrapper.find('input[name="second"]').element)

    // Keyboard navigation on notebook tabs (ArrowRight -> Tab 2, Home -> Tab 1, End -> Tab 2)
    const tabs = wrapper.findAll('[role="tab"]')
    await tabs[0].trigger('keydown', { key: 'ArrowRight' })
    await nextTick()
    expect(tabs[1].attributes('aria-selected')).toBe('true')
    await tabs[1].trigger('keydown', { key: 'Home' })
    await nextTick()
    expect(tabs[0].attributes('aria-selected')).toBe('true')

    // Validate record -> "deep" is required and empty -> invalid!
    expect(record.validate(['first', 'second', 'deep'])).toBe(false)
    await controller.display()
    await nextTick()

    expect(wrapper.get('.form-validation-strip').attributes('role')).toBe('alert')
    expect(wrapper.get('.form-validation-strip').text()).toContain('1 field needs attention before saving:')
    expect(tabs[0].find('.form-notebook__error-count').exists()).toBe(false)
    expect(tabs[1].get('.form-notebook__error-count').text()).toBe('(1)')

    // focus() must switch notebook to Tab 2, expand the collapsed expander, and focus input[name="deep"]
    await controller.focus(false, false)
    expect(tabs[1].attributes('aria-selected')).toBe('true')
    expect(wrapper.find('.panel-toggle').attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(wrapper.find('input[name="deep"]').element)

    await tabs[0].trigger('click')
    await wrapper.get('.panel-toggle').trigger('click')
    const chip = wrapper.get('.form-validation-chip')
    expect(chip.text()).toBe('Deep (required)')
    expect(chip.attributes('disabled')).toBeUndefined()
    await chip.trigger('click')
    await nextTick()
    expect(tabs[1].attributes('aria-selected')).toBe('true')
    expect(wrapper.get('.panel-toggle').attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(wrapper.get('input[name="deep"]').element)

    // resetView=true resets notebook back to Tab 1 (when record is valid)
    record.values.deep = 'filled'
    expect(record.validate(['first', 'second', 'deep'])).toBe(true)
    await controller.display()
    await nextTick()
    await controller.focus(false, true)
    expect(tabs[0].attributes('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(wrapper.find('input[name="second"]').element)
    expect(wrapper.find('.form-validation-strip').exists()).toBe(false)
    expect(wrapper.find('.form-notebook__error-count').exists()).toBe(false)

    for (const name of ['hidden_page_field', 'hidden_field']) {
      record.model.fields[name].getStateAttrs(record).invalid = 'domain'
    }
    await controller.display()
    expect(wrapper.findAll('.form-validation-chip:disabled').map(item => item.text())).toEqual([
      'Hidden page field (domain)', 'Hidden field (domain)',
    ])
    record.values.first = 'changed'
    await controller.display()
    await nextTick()
    const pageChip = wrapper.get('.form-validation-chip:enabled')
    expect(pageChip.text()).toBe('Hidden page field (domain)')
    await pageChip.trigger('click')
    expect(document.activeElement).toBe(wrapper.get('input[name="hidden_page_field"]').element)

    wrapper.unmount()
  })

  test('renders registered field widgets with Tryton aliases and propagates commit()/modified', async () => {
    const { screen, fields } = await createRecordSetup(
      { amount: { type: 'numeric', string: 'Amount' } },
      { amount: 42 },
    )
    const arch = '<form col="2"><field name="amount"/></form>'
    const view = parseForm(arch, fields)
    const controller = new FormViewController(view, screen)

    const committed = vi.fn()
    const FloatWidget = defineComponent({
      props: {
        field: { type: Object as PropType<FormField>, required: true },
        record: { type: Object as PropType<DataRecordLike>, required: true },
      },
      setup(props) {
        controller.registerWidget({
          name: props.field.name,
          commit: committed,
          modified: () => true,
        })
        return () => h('span', { class: 'custom-float' }, `float:${props.record.values.amount}`)
      },
    })

    const wrapper = mount(FormView, {
      props: {
        view,
        screen,
        controller,
        widgets: { form: { float: FloatWidget } },
      },
    })
    await controller.display()
    await nextTick()

    expect(wrapper.find('.custom-float').text()).toBe('float:42')
    expect(controller.modified).toBe(true)
    expect(wrapper.get('.form-status-bar__badge').text()).toBe('Unsaved changes')
    await controller.commit()
    expect(committed).toHaveBeenCalledOnce()

    wrapper.unmount()
  })

  test('subscribes to ScreenController updates when selectRecord switches records', async () => {
    const { group, record, screen, fields } = await createRecordSetup(
      { name: { type: 'char', string: 'Name' } },
      { name: 'First Record' },
    )
    delete record.modifiedFields.id
    const second = group.newRecord(false, 2)
    second.values.name = 'Second Record'
    second.loaded.name = true
    group.add(second)

    const view = parseForm('<form col="2"><field name="name"/></form>', fields)
    const wrapper = mount(FormView, { props: { view, screen } })
    await new Promise(resolve => setTimeout(resolve, 0))
    await nextTick()
    expect((wrapper.find('input[name="name"]').element as HTMLInputElement).value).toBe('First Record')
    expect(wrapper.find('.form-status-bar').exists()).toBe(false)

    const input = wrapper.get<HTMLInputElement>('input[name="name"]')
    input.element.value = 'Local draft'
    await input.trigger('input')
    expect(wrapper.get('.form-status-bar__badge').text()).toBe('Unsaved changes')
    const [discardButton, saveButton] = wrapper.findAll('.form-status-bar__actions button')
    const save = vi.spyOn(screen, 'saveCurrent').mockRejectedValueOnce(new Error('Offline'))
    expect(saveButton.text()).toBe('Save')
    await saveButton.trigger('click')
    await flushPromises()
    expect(save).toHaveBeenCalledExactlyOnceWith()
    expect(wrapper.get('.form-validation-strip').text()).toBe('Could not save changes.')
    const discard = vi.spyOn(screen, 'cancelCurrent').mockResolvedValueOnce()
    await discardButton.trigger('click')
    await flushPromises()
    expect(discard).toHaveBeenCalledExactlyOnceWith()
    expect(wrapper.get<HTMLInputElement>('input[name="name"]').element.value).toBe('First Record')
    expect(wrapper.find('.form-status-bar').exists()).toBe(false)
    expect(wrapper.find('.form-validation-strip').exists()).toBe(false)

    await screen.selectRecord(second)
    await new Promise(resolve => setTimeout(resolve, 0))
    await nextTick()
    expect((wrapper.find('input[name="name"]').element as HTMLInputElement).value).toBe('Second Record')

    wrapper.unmount()
  })

  test('default FormLink RPC calls pass context separately without duplicating it in params', async () => {
    const calls: { method: string; params: readonly RpcValue[]; context: unknown }[] = []
    const session: DataSession = {
      context: { language: 'en' },
      async call(request) {
        calls.push({ method: request.method, params: request.params ?? [], context: request.context })
        if (request.method === 'model.ir.action.get_action_value') {
          return { name: 'Orders', res_model: 'sale.sale', pyson_domain: pyson([]) } as unknown as RpcValue
        }
        return 3
      },
    }
    const model = new Model('test.doc', session)
    model.addFields({ name: { name: 'name', type: 'char', string: 'Name' } })
    const group = new Group(model)
    const record = group.newRecord(false, 5)
    record.loaded.name = true
    group.add(record)
    const screen = new ScreenController(group, { mode: ['form'] })
    await screen.selectRecord(record)

    const view = parseForm('<form col="2"><link id="12" name="orders"/></form>')
    const wrapper = mount(FormView, { props: { view, screen } })
    await new Promise(resolve => setTimeout(resolve, 0))
    await nextTick()

    expect(calls).toEqual([
      { method: 'model.ir.action.get_action_value', params: [12], context: { language: 'en' } },
      { method: 'model.sale.sale.search_count', params: [[], 0, 100], context: { language: 'en' } },
    ])
    expect(wrapper.find('button[name="orders"] .badge').text()).toBe('3')
    wrapper.unmount()
  })

  test('FormLink resolves numeric action id from name attribute when id is omitted', async () => {
    const executed: number[] = []
    const { screen, fields } = await createRecordSetup(
      { name: { type: 'char', string: 'Name' } },
      { name: 'Partner' },
      { id: 9 },
    )
    const view = parseForm('<form col="2"><link name="20"/></form>', fields)
    const ports: FormActionPorts = {
      loadAction: async id => ({ name: `Action ${id}`, res_model: 'res.partner', pyson_domain: pyson([]) }),
      searchCount: async () => 4,
      executeAction: id => { executed.push(id) },
    }
    const controller = new FormViewController(view, screen, ports)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await new Promise(resolve => setTimeout(resolve, 0))
    await nextTick()

    const link = wrapper.find('button[name="20"]')
    expect(link.text()).toContain('Action 20')
    expect(link.find('.badge').text()).toBe('4')
    await link.trigger('click')
    expect(executed).toEqual([20])
    wrapper.unmount()
  })

  test('FormLink with tabDomains and empty="hide" settles without restarting count queries', async () => {
    let callCount = 0
    const { screen, fields } = await createRecordSetup(
      { name: { type: 'char', string: 'Name' } },
      { name: 'Partner' },
      { id: 11 },
    )
    const view = parseForm('<form col="2"><link id="50" name="tabbed" empty="hide"/></form>', fields)
    const ports: FormActionPorts = {
      loadAction: async () => ({
        name: 'Tabbed',
        res_model: 'account.move',
        pyson_domain: pyson([]),
        domains: [
          ['Open', pyson([['state', '=', 'open']]), true],
          ['Posted', pyson([['state', '=', 'posted']]), true],
        ],
      }),
      searchCount: async (_model, domain) => {
        callCount += 1
        const serialized = JSON.stringify(domain)
        if (serialized.includes('open')) return 0
        await new Promise(resolve => setTimeout(resolve, 15))
        return 5
      },
    }
    const controller = new FormViewController(view, screen, ports)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await new Promise(resolve => setTimeout(resolve, 50))
    await nextTick()

    const link = wrapper.find('button[name="tabbed"]')
    expect(isShown(link)).toBe(true)
    expect(link.findAll('.badge').map(b => b.text())).toEqual(['0', '5'])
    expect(link.findAll('.badge').map(b => b.classes('badge--zero'))).toEqual([true, false])
    // Initial mount + explicit display() at most 2 cycles; crucially no restart loop from setLinkVisibility
    expect(callCount).toBeLessThanOrEqual(4)
    wrapper.unmount()
  })

  test('PYSON states override field metadata defaults and readonly="0" cannot unlock readonly records', async () => {
    const { record, screen, fields } = await createRecordSetup(
      {
        show_extra: { type: 'boolean', string: 'Show Extra' },
        extra: {
          type: 'char',
          string: 'Extra',
          invisible: true,
          required: true,
          states: pyson({
            invisible: new Equal(new Eval('show_extra', false), false),
            required: new Equal(new Eval('show_extra', false), false),
          }),
        },
        locked: { type: 'char', string: 'Locked' },
      },
      { show_extra: true, extra: 'visible now', locked: 'cannot edit' },
    )
    record.exception = true

    const arch = `
      <form col="2">
        <field name="extra"/>
        <field name="locked" readonly="0"/>
      </form>
    `
    const view = parseForm(arch, fields)
    const controller = new FormViewController(view, screen)
    const wrapper = mount(FormView, { props: { view, screen, controller } })
    await controller.display()
    await nextTick()

    // PYSON states dynamically unhide & un-require extra despite field metadata invisible: true / required: true
    const extraEl = wrapper.find('[data-field-name="extra"]')
    expect(isShown(extraEl)).toBe(true)
    expect(extraEl.classes()).not.toContain('required')

    // readonly="0" on XML cannot override record.readonly = true
    const lockedEl = wrapper.find('[data-field-name="locked"]')
    expect(lockedEl.classes()).toContain('readonly')
    expect(wrapper.find('input[name="locked"]').attributes('readonly')).toBeDefined()

    wrapper.unmount()
  })
})
