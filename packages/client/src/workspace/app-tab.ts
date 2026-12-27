import { WorkspaceTab } from './tabs'
import type { WorkspaceCommandId, WorkspaceTabState } from './tabs'
import type { WorkspaceTabAttributes } from './route'

const disabledCommands = [
  'switch_', 'previous', 'next', 'search', 'new_', 'save', 'copy', 'delete_', 'logs', 'revision',
  'attach', 'note', 'chat', 'action', 'relate', 'print', 'email', 'export', 'import',
] as const

export class ClientAppWorkspaceTab extends WorkspaceTab {
  readonly appId: string
  renderVersion = 0

  constructor(attributes: WorkspaceTabAttributes) {
    super(attributes)
    if (typeof attributes.app !== 'string' || !attributes.app) {
      throw new TypeError('Client app workspace tabs require an app id')
    }
    this.appId = attributes.app
    this.setName(attributes.name || this.appId)
  }

  override get toolbar(): boolean {
    return false
  }

  override compare(attributes: WorkspaceTabAttributes): boolean {
    return attributes.app === this.appId
  }

  override get state(): WorkspaceTabState {
    return {
      commands: {
        ...Object.fromEntries(disabledCommands.map(id => [id, false])) as WorkspaceTabState['commands'],
        reload: true,
        close: true,
      },
    }
  }

  override async runCommand(id: WorkspaceCommandId): Promise<void> {
    if (id !== 'reload') return
    this.renderVersion += 1
    this.changed()
  }
}

export function clientAppTab(tab: WorkspaceTab): ClientAppWorkspaceTab | null {
  return tab instanceof ClientAppWorkspaceTab ? tab : null
}
