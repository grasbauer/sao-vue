// @vitest-environment jsdom

import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, test } from 'vitest'
import { Group, Model } from '@sao-vue/sdk'
import type { DataSession, FieldDescription } from '@sao-vue/sdk'
import { ScreenController } from '../../screens/controller'
import { parseView } from '../parser'
import { resolveWidget } from '../registry'
import type { FormView as FormViewDescriptor } from '../schema'
import { FormViewController } from './controller'
import FormView from './FormView.vue'
import { scalarFormWidgetRegistry, scalarFormWidgets } from './widgets'
import { normalizeRichText } from './widgets/richtext'

if (HTMLIFrameElement.prototype.sandbox === undefined) {
  let sandbox = ''
  Object.defineProperty(HTMLIFrameElement.prototype, 'sandbox', {
    configurable: true,
    get: () => sandbox,
    set: value => { sandbox = String(value) },
  })
}

function createSession(
  context: Record<string, unknown> = { language: 'en' },
  handler: (request: { method: string; params: readonly unknown[]; context: Record<string, unknown> }) => unknown = () => [],
): DataSession {
  return {
    context: context as DataSession['context'],
    database: 'fixture',
    async call(request) {
      return handler({
        method: request.method,
        params: request.params ?? [],
        context: request.context ?? {},
      }) as never
    },
  }
}

async function createRecordSetup(
  fields: Record<string, Partial<FieldDescription>>,
  values: Record<string, unknown>,
  options: {
    id?: number
    readonly?: boolean
    rpc?: (request: { method: string; params: readonly unknown[]; context: Record<string, unknown> }) => unknown
  } = {},
) {
  const session = createSession({ language: 'en' }, options.rpc)
  const model = new Model('test.doc', session)
  const fullFields: Record<string, FieldDescription> = {}
  for (const [name, desc] of Object.entries(fields)) {
    fullFields[name] = { name, type: 'text', string: name, ...desc }
  }
  model.addFields(fullFields)
  const group = new Group(model)
  const record = group.newRecord(false, options.id ?? 1)
  group.add(record)
  delete record.modifiedFields.id
  for (const [key, value] of Object.entries(values)) {
    record.values[key] = value
    record.loaded[key] = true
  }
  for (const name of Object.keys(fullFields)) record.loaded[name] = true
  const screen = new ScreenController(group, {
    mode: ['form'],
    readonly: options.readonly,
  })
  await screen.selectRecord(record)
  return { session, model, group, record, screen, fields: fullFields }
}

function parseForm(arch: string, fields?: Record<string, FieldDescription>): FormViewDescriptor {
  const view = parseView({ type: 'form', view_id: 23, arch, fields })
  if (view.type !== 'form') throw new Error('Expected form view')
  return view
}

async function mountForm(
  arch: string,
  setup: Awaited<ReturnType<typeof createRecordSetup>>,
  attachTo?: HTMLElement,
) {
  const view = parseForm(arch, setup.fields)
  const controller = new FormViewController(view, setup.screen)
  const wrapper = mount(FormView, { props: { view, screen: setup.screen, controller }, attachTo })
  await controller.display()
  await nextTick()
  await flushPromises()
  return { view, controller, wrapper }
}

describe('rich text and HTML form widgets', () => {
  test('registers richtext and html widget keys', () => {
    expect(scalarFormWidgets.richtext).toBeDefined()
    expect(scalarFormWidgets.html).toBeDefined()
    expect(resolveWidget(scalarFormWidgetRegistry, 'form', 'richtext')).toBe(scalarFormWidgets.richtext)
    expect(resolveWidget(scalarFormWidgetRegistry, 'form', 'html')).toBe(scalarFormWidgets.html)
  })

  test('renders sanitized rich text and commits normalized edited markup', async () => {
    const setup = await createRecordSetup(
      { body: { type: 'text', string: 'Body' } },
      { body: '<div><b>Hello</b><script>alert(1)</script></div>' },
    )
    const { controller, wrapper } = await mountForm(
      '<form col="2"><field name="body" widget="richtext"/></form>',
      setup,
      document.body,
    )

    const editor = wrapper.get<HTMLElement>('.form-richtext__editor')
    expect(editor.element.innerHTML).toBe('<div><b>Hello</b></div>')
    expect(wrapper.find('.form-richtext__toolbar').exists()).toBe(true)
    expect(wrapper.find('.form-richtext__toolbar input[type="color"]').exists()).toBe(true)
    setup.record.model.fields.body.getStateAttrs(setup.record).invalid = 'domain'
    await controller.display()
    await wrapper.get('.form-validation-chip').trigger('click')
    expect(document.activeElement).toBe(editor.element)

    editor.element.innerHTML = '<div align="center"><b>Changed</b></div><script>alert(1)</script>'
    await editor.trigger('input')
    expect(controller.modified).toBe(true)
    await controller.commit()

    expect(setup.record.values.body).toBe('<div align="center"><b>Changed</b></div>')
    expect(setup.record.modifiedFields.body).toBe(true)

    wrapper.unmount()
  })

  test('normalizes browser text alignment and start alignment like upstream', () => {
    expect(normalizeRichText('<div style="text-align: center;">Text</div>'))
      .toBe('<div style="" align="center">Text</div>')
    expect(normalizeRichText('<div align="start">Text</div>', false))
      .toBe('<div align="left">Text</div>')
    expect(normalizeRichText('<div align="start">Text</div>', true))
      .toBe('<div align="right">Text</div>')
    expect(normalizeRichText('<font face="Monospace">Text</font>'))
      .toBe('<font face="monospace">Text</font>')
  })


  test('rich text translation edits HTML without resetting the editor and writes sanitized markup', async () => {
    const calls: { method: string; params: readonly unknown[]; context: Record<string, unknown> }[] = []
    const setup = await createRecordSetup(
      { body: { type: 'text', string: 'Body', translate: true } },
      { body: '<b>Hello</b>' },
      {
        rpc(request) {
          calls.push(request)
          if (request.method === 'model.ir.lang.search') return [1]
          if (request.method === 'model.ir.lang.read') return [{ id: 1, code: 'fr', name: 'French' }]
          if (request.method === 'model.test.doc.read') return [{ id: 1, body: '<b>Bonjour</b>' }]
          return null
        },
      },
    )
    const { wrapper } = await mountForm(
      '<form col="2"><field name="body" widget="richtext"/></form>',
      setup,
    )

    await wrapper.get('.form-translate__button').trigger('click')
    await flushPromises()
    await nextTick()

    const translated = wrapper.get<HTMLElement>('[data-lang-id="1"]')
    expect(translated.element.innerHTML).toBe('<b>Bonjour</b>')
    await wrapper.get('.form-translate-dialog__row button').trigger('click')
    const edited = '<div><b>Édité</b><script>alert(1)</script></div>'
    translated.element.innerHTML = edited
    await translated.trigger('input')
    await nextTick()
    expect(translated.element.innerHTML).toBe(edited)

    await wrapper.get('.form-translate-dialog form').trigger('submit')
    await flushPromises()
    const writes = calls.filter(call => call.method === 'model.test.doc.write')
    expect(writes).toHaveLength(1)
    expect(writes[0].params).toEqual([[1], { body: '<div><b>Édité</b></div>' }])

    wrapper.unmount()
  })

  test('readonly rich text disables editing and toolbar controls', async () => {
    const setup = await createRecordSetup(
      { body: { type: 'text', string: 'Body' } },
      { body: '<b>Read only</b>' },
      { readonly: true },
    )
    const { wrapper } = await mountForm(
      '<form col="2"><field name="body" widget="richtext"/></form>',
      setup,
    )

    const editor = wrapper.get<HTMLElement>('.form-richtext__editor')
    expect(editor.attributes('contenteditable')).toBe('false')
    for (const control of wrapper.findAll('.form-richtext__toolbar button, .form-richtext__toolbar input')) {
      expect(control.attributes('disabled')).toBeDefined()
    }

    wrapper.unmount()
  })

  test('HTML widget renders the server HTML resource link and hides it when readonly', async () => {
    const setup = await createRecordSetup(
      { body: { type: 'text', string: 'Body' } },
      { body: '<b>Hello</b>' },
      { id: 42 },
    )
    const { wrapper } = await mountForm(
      '<form col="2"><field name="body" widget="html" string="Open HTML"/></form>',
      setup,
    )

    const link = wrapper.get('a.form-html__link')
    expect(link.text()).toBe('Open HTML')
    expect(link.attributes('href')).toBe('fixture/r/base/html/test.doc/42/body?language=en&title=Tryton')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noreferrer noopener')

    wrapper.unmount()

    const readonlySetup = await createRecordSetup(
      { body: { type: 'text', string: 'Body' } },
      { body: '<b>Hello</b>' },
      { id: 42, readonly: true },
    )
    const readonlyForm = await mountForm(
      '<form col="2"><field name="body" widget="html" string="Open HTML"/></form>',
      readonlySetup,
    )
    expect(readonlyForm.wrapper.get('a.form-html__link').attributes('style')).toContain('display: none')
    readonlyForm.wrapper.unmount()
  })
})
