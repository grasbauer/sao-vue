/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { createApp, h, ref } from 'vue'
import { english } from '../../src/i18n/locale'
import { CommonDialogs } from '../../src/window/common'
import CommonDialogHost from '../../src/window/CommonDialogHost.vue'
import { encodeModelPath } from '../../src/workspace/route'
import { installWorkspaceShortcuts } from '../../src/workspace/shortcuts'
import { FormWorkspaceTab, Workspace, WorkspaceTab } from '../../src/workspace/tabs'
import type { WorkspaceCommandId, WorkspaceScreenLike } from '../../src/workspace/tabs'
import type { WorkspaceTabAttributes as RouteAttributes } from '../../src/workspace/route'
import { workspaceDeepLinkOpen, WorkspaceRouter } from '../../src/workspace/router'
import WorkspaceView from '../../src/workspace/WorkspaceView.vue'
import { workspaceDialogPorts } from '../../src/workspace/dialog-ports'

const params = new URLSearchParams(location.search)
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

const router = new WorkspaceRouter(workspace, {
  window,
  database: () => 'demo',
  open: link => void workspaceDeepLinkOpen(workspace)(link),
})
;(window as unknown as { workspaceFixture: unknown }).workspaceFixture = { workspace, router }
router.start()
installWorkspaceShortcuts(window, workspace)

createApp({
  render: () => h('div', [
    h(WorkspaceView, {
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
      panel: ({ tab }: { tab: WorkspaceTab }) => h('p', `Panel ${tab.name}`),
      empty: () => 'No workspace tab',
    }),
    h(CommonDialogHost, { dialogs, locale: english }),
    h('output', { 'data-testid': 'event-log' }, log.value),
  ]),
}).mount('#app')
