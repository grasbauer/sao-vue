/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/tab.js (Sao.Tab.Wizard).
import { WorkspaceTab } from '../workspace/tabs'
import type { WorkspaceTabState } from '../workspace/tabs'
import type { ViewType } from '../views/schema'
import type { WizardFormController } from './wizard'

const disabledCommands = {
  switch_: false,
  previous: false,
  next: false,
  search: false,
  new_: false,
  save: false,
  reload: false,
  copy: false,
  delete_: false,
  logs: false,
  revision: false,
  attach: false,
  note: false,
  chat: false,
  action: false,
  relate: false,
  print: false,
  email: false,
  export: false,
  import: false,
  close: true,
} as const

export class WizardWorkspaceTab extends WorkspaceTab {
  constructor(readonly wizard: WizardFormController) {
    super({ name: wizard.name })
    this.setName(wizard.name)
  }

  override get currentViewType(): ViewType {
    return this.wizard.screen?.currentView?.type ?? 'form'
  }

  override get state(): WorkspaceTabState {
    return {
      status: '',
      commands: { ...disabledCommands },
    }
  }

  override async closeAllowed(): Promise<boolean> {
    if (this.wizard.endState && this.wizard.state !== this.wizard.endState) {
      void this.wizard.cancel()
    }
    return this.wizard.state === this.wizard.endState
  }
}
