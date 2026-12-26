/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { createApp, h, ref } from 'vue'
import { Group, Model } from '../../src/data'
import type { DataSession, FieldDescription } from '../../src/data'
import { ChatChannelClient, RecordChatController } from '../../src/features/chat/controller'
import { english } from '../../src/i18n/locale'
import { ScreenController } from '../../src/screens/controller'
import type { FormView as FormViewDescriptor } from '../../src/views/schema'
import { FormViewController } from '../../src/views/form'
import { CommonDialogs } from '../../src/window/common'
import CommonDialogHost from '../../src/window/CommonDialogHost.vue'
import { encodeModelPath } from '../../src/workspace/route'
import { installWorkspaceShortcuts } from '../../src/workspace/shortcuts'
import ScreenTabPanel from '../../src/workspace/ScreenTabPanel.vue'
import { FormWorkspaceTab, Workspace, WorkspaceTab } from '../../src/workspace/tabs'
import type { WorkspaceCommandId, WorkspaceScreenLike } from '../../src/workspace/tabs'
import type { WorkspaceTabAttributes as RouteAttributes } from '../../src/workspace/route'
import { workspaceDeepLinkOpen, WorkspaceRouter } from '../../src/workspace/router'
import WorkspaceView from '../../src/workspace/WorkspaceView.vue'
import { workspaceDialogPorts } from '../../src/workspace/dialog-ports'

const params = new URLSearchParams(location.search)
const formMode = params.get('form') === '1'
const longPanel = params.get('long') === '1'
if (formMode) await import('../../src/shell/theme.css')
const log = ref('')
const workspace = new Workspace(attributes => new DeepTab(attributes))
const dialogs = new CommonDialogs(english)

class DeepTab extends WorkspaceTab {
  constructor(attributes: RouteAttributes) {
    super(attributes)
    this.setName(String(attributes.name ?? attributes.model))
  }

  override get url(): string {
    const id = typeof this.attributes.res_id === 'number' ? this.attributes.res_id : null
    return encodeModelPath({
      model: String(this.attributes.model),
      recordId: id,
      viewType: id === null ? 'tree' : 'form',
    })
  }

  override compare(attributes: RouteAttributes): boolean {
    return this.attributes.model === attributes.model && this.attributes.res_id === attributes.res_id
  }

  override async runCommand(id: WorkspaceCommandId): Promise<void> {
    log.value = `${String(id)}:${String(this.attributes.model)}`
  }
}

function screen(): WorkspaceScreenLike {
  const record = {
    id: 7,
    deletable: true,
    model: {
      name: 'fixture.record',
      execute: async () => null,
      session: {
        context: {},
        async call(request: { method: string }) {
          if (request.method === 'model.ir.attachment.search_read') {
            return [
              { id: 8, rec_name: 'contract.pdf', name: 'contract.pdf', type: 'data', link: null },
              { id: 9, rec_name: 'documentation', name: 'documentation', type: 'link', link: 'https://example.test/doc' },
            ]
          }
          if (request.method === 'model.ir.attachment.read') {
            return [{ id: 8, data: Uint8Array.of(80, 68, 70) }]
          }
          return null
        },
      },
    },
    getContext: () => ({}),
    getResources: async () => ({ attachment_count: 4, note_count: 12, note_unread: 1 }),
  }
  return {
    model: { name: 'fixture.record' },
    attributes: { domain: [] },
    currentView: { id: 1, type: 'form', attributes: {} },
    currentRecord: record,
    selectedRecords: [record],
    viewIndex: 0,
    numberOfViews: 1,
    nextViewType: undefined,
    localContext: {},
    context: {},
    page: { text: '', ids: [7], offset: 0, count: 1, hasNext: false, hasPrevious: false, inactive: false, tab: -1, tabCounts: [] },
    position: { position: 1, size: 1, count: 1, id: 7 },
    readonly: false,
    deletable: true,
    modified: true,
    hasPrevious: false,
    hasNext: false,
    searchable: false,
    saveTreeState: async () => {},
    saveCurrent: async () => true,
    cancelCurrent: async () => {},
    newRecord: async () => undefined,
    copy: async () => {},
    remove: async () => {},
    navigate: async () => {},
    switchView: async () => null,
    search: async () => undefined,
    display: async () => {},
    load: async () => {},
    selectRecord: async () => true,
  }
}

if (params.get('dirty') === '1') {
  workspace.add(new FormWorkspaceTab(screen(), { model: 'fixture.record', name: 'Fixture / Dirty' }, {
    ...workspaceDialogPorts(dialogs),
    modelAccess: { get: () => ({ read: true, write: true, create: true, delete: true }) },
  }))
}

if (formMode) {
  const fields: Record<string, FieldDescription> = {
    party: { name: 'party', type: 'char', string: 'Partei', required: true },
    sale_date: { name: 'sale_date', type: 'char', string: 'Verkaufsdatum' },
    untaxed_amount: { name: 'untaxed_amount', type: 'float', string: 'Netto', readonly: true, digits: [16, 2] },
    currency: { name: 'currency', type: 'many2one', string: 'Currency', relation: 'currency.currency' },
  }
  const arch = `<form col="4">
    <label name="party"/>
    <field name="party" colspan="3"/>
    <notebook colspan="4">
      <page string="Verkauf" id="sale">
        <label name="sale_date"/>
        <field name="sale_date"/>
        <group col="2" colspan="2" id="amount">
          <label name="untaxed_amount" xalign="1.0" xexpand="1"/>
          <field name="untaxed_amount" xalign="1.0" xexpand="0" symbol="currency"/>
        </group>
        ${longPanel ? '<label name="party"/><field name="party"/>'.repeat(50) : ''}
      </page>
      <page string="Sonstiges" id="other">
        <label name="party"/>
      </page>
    </notebook>
  </form>`
  const formSession: DataSession = {
    context: {},
    async call({ method, params: args }) {
      if (method === 'model.currency.currency.get_symbol') return ['USD', 1]
      if (method === 'model.sale.sale.fields_view_get') {
        if (longPanel && args?.[1] === 'tree') {
          return { view_id: 2, type: 'tree', arch: '<tree><field name="party"/></tree>', fields }
        }
        return { view_id: 1, type: 'form', arch, fields }
      }
      return []
    },
  }
  const model = new Model('sale.sale', formSession)
  model.addFields(fields)
  const group = new Group(model, longPanel ? { config: { displaySize: 50 } } : undefined)
  const [record, ...rows] = group.load(Array.from({ length: longPanel ? 50 : 1 }, (_, index) => index + 1))
  Object.assign(record.values, { party: 'Dwight Schrute', sale_date: '16.10.2026', untaxed_amount: 397.84, currency: 1 })
  for (const key of Object.keys(fields)) record.loaded[key] = true
  for (const row of rows) {
    row.values.party = `Record ${row.id}`
    row.loaded.party = true
  }

  const formScreen = new ScreenController(group, {
    mode: ['tree', 'form'],
    createView: (descriptor, currentScreen) =>
      descriptor.type === 'form' ? new FormViewController(descriptor as FormViewDescriptor, currentScreen) : {},
  })
  await formScreen.selectRecord(record)
  await formScreen.switchView({ type: 'form' })

  const chatClient = new ChatChannelClient({
    async call({ method }) {
      return method === 'model.ir.chat.channel.get'
        ? Array.from({ length: 60 }, (_, index) => ({
          id: index + 1, user: 1, author: 'Alice', content: `Chat message ${index + 1}`,
        }))
        : []
    },
  })
  const tab = new FormWorkspaceTab(formScreen as unknown as WorkspaceScreenLike, { model: 'sale.sale', name: 'Verkauf' }, {
    ...workspaceDialogPorts(dialogs),
    modelAccess: { get: () => ({ read: true, write: true, create: true, delete: true }) },
    modelChat: { hasOwn: () => longPanel },
    createChat: reference => new RecordChatController(reference, chatClient),
  })
  workspace.add(tab)
  workspace.add(new DeepTab({ model: 'party.party', name: 'Parteien' }))
  workspace.select(tab)
}

const router = new WorkspaceRouter(workspace, {
  window,
  database: () => 'demo',
  open: link => void workspaceDeepLinkOpen(workspace)(link),
})
;(window as unknown as { workspaceFixture: unknown }).workspaceFixture = { workspace, router }
router.start()
installWorkspaceShortcuts(window, workspace)

createApp({
  render: () => {
    const view = h(WorkspaceView, {
      workspace,
      locale: english,
      confirm: async (message: string) => {
        try {
          await dialogs.sur(message)
          return true
        } catch {
          return false
        }
      },
    }, {
      panel: ({ tab }: { tab: WorkspaceTab }) => formMode && tab instanceof FormWorkspaceTab
        ? h(ScreenTabPanel, { tab, locale: english })
        : h('p', `Panel ${tab.name}`),
      empty: () => 'No workspace tab',
    })
    return h('div', [
      longPanel
        ? h('div', { class: 'sao-shell' },
          h('div', { class: 'sao-layout' }, h('main', { class: 'sao-workspace' }, view)))
        : view,
      h(CommonDialogHost, { dialogs, locale: english }),
      h('output', { 'data-testid': 'event-log' }, log.value),
    ])
  },
}).mount('#app')
