import { createApp, h, ref } from 'vue'
import { Group, Model } from '../../src/data'
import type { DataSession, FieldDescription } from '../../src/data'
import { ScreenController } from '../../src/screens/controller'
import { sanitizeHtml } from '../../src/security/html-sanitizer'
import { parseView } from '../../src/views/parser'
import type { FormView as FormViewDescriptor } from '../../src/views/schema'
import { FormViewController, SaoForm } from '../../src/views/form'

const params = new URLSearchParams(location.search)
const readonlyMode = params.get('readonly') === '1'
const multiMode = params.get('multi') === '1'

const session: DataSession = {
  context: { language: 'en' },
  database: 'fixture',
  async call() {
    return []
  },
}

const fields: Record<string, FieldDescription> = {
  body: { name: 'body', type: 'text', string: 'Body' },
  ...(multiMode ? { body2: { name: 'body2', type: 'text', string: 'Body 2' } } : {}),
}

const model = new Model('test.doc', session)
model.addFields(fields)
const group = new Group(model)
const record = group.newRecord(false, 42)
group.add(record)
record.values.body = '<div><b>Hello</b><script>window.fixtureScript = true</script></div><p>Intro</p>'
record.loaded.body = true
if (multiMode) {
  record.values.body2 = '<b>Other</b>'
  record.loaded.body2 = true
}

const screen = new ScreenController(group, {
  mode: ['form'],
  readonly: readonlyMode,
})
await screen.selectRecord(record)

const arch = `
  <form col="2">
    <field name="body" widget="richtext" colspan="4"/>
    ${multiMode ? '<field name="body2" widget="richtext" colspan="4"/>' : ''}
    <field name="body" widget="html" string="Open HTML" colspan="4"/>
  </form>
`
const parsed = parseView({ type: 'form', view_id: 23, arch, fields })
if (parsed.type !== 'form') throw new Error('Expected form view')
const view: FormViewDescriptor = parsed
const controller = new FormViewController(view, screen)
const eventLog = ref('')

const fixture = {
  sanitizeHtml,
  body: () => record.values.body,
  commit: () => controller.commit(),
  event: (value: string) => { eventLog.value = value },
}
Object.defineProperty(window, 'fixture', { value: fixture, configurable: true })

createApp({
  render: () => h('main', { style: 'padding: 16px; max-width: 960px;' }, [
    h('button', {
      type: 'button',
      'data-action': 'outside',
      onClick: () => fixture.event('outside'),
    }, 'Outside'),
    h('output', { 'data-testid': 'event-log' }, eventLog.value),
    h(SaoForm, { view, screen, controller }),
  ]),
}).mount('#app')
