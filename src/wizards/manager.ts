/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Composition helpers for wizard dialog and workspace-tab hosts.
import { ActionDispatcher } from '../actions/action'
import type { ActionDispatcherPorts, ActionValue } from '../actions/action'
import type { RpcObject } from '../protocol/codec'
import type { Workspace } from '../workspace/tabs'
import { WizardWorkspaceTab } from './tab'
import { WizardDialogController, WizardFormController } from './wizard'
import type { WizardAttributes, WizardController, WizardPorts, WizardSession } from './wizard'

export interface WizardManagerPorts extends WizardPorts {
  readonly workspace?: Workspace
  readonly actionPorts?: Omit<ActionDispatcherPorts, 'openWizard'>
}

function isActionObject(value: unknown): value is ActionValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)
}

export class WizardManager {
  readonly #dialogs: WizardDialogController[] = []
  readonly #listeners = new Set<() => void>()
  readonly #executeAction: NonNullable<WizardPorts['executeAction']>

  constructor(
    readonly session: WizardSession,
    readonly ports: WizardManagerPorts = {},
  ) {
    if (ports.executeAction) {
      this.#executeAction = ports.executeAction.bind(ports)
    } else {
      const dispatcher = new ActionDispatcher(session, {
        ...(ports.actionPorts ?? {}),
        openWizard: attributes => this.openWizard(attributes),
      })
      this.#executeAction = async (action, data, context) => {
        if (typeof action !== 'number' && !isActionObject(action)) {
          throw new TypeError('Wizard follow-up actions must be action objects or action ids')
        }
        await dispatcher.execute(action, (data ?? {}) as RpcObject, context)
      }
    }
  }

  get dialogs(): readonly WizardDialogController[] {
    return [...this.#dialogs]
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
  }

  create(attributes: WizardAttributes): {
    controller: WizardController
    tab: WizardWorkspaceTab | null
    promise: Promise<void>
  } {
    const basePorts: WizardPorts = {
      ...this.ports,
      executeAction: this.#executeAction,
    }
    if (attributes.window) {
      let tab: WizardWorkspaceTab | null = null
      const controller = new WizardFormController(this.session, attributes.name, {
        ...basePorts,
        closeHost: async wizard => {
          if (this.ports.closeHost) await this.ports.closeHost(wizard)
          else if (tab && this.ports.workspace) await this.ports.workspace.close(tab)
        },
      })
      tab = new WizardWorkspaceTab(controller)
      this.ports.workspace?.add(tab)
      return { controller, tab, promise: controller.run(attributes) }
    }

    const controller = new WizardDialogController(this.session, attributes.name, basePorts)
    this.#dialogs.push(controller)
    this.#changed()
    const promise = controller.run(attributes)
    const remove = () => {
      const index = this.#dialogs.indexOf(controller)
      if (index >= 0) {
        this.#dialogs.splice(index, 1)
        this.#changed()
      }
    }
    void promise.then(remove, remove)
    return { controller, tab: null, promise }
  }

  openWizard(attributes: WizardAttributes): Promise<void> {
    return this.create(attributes).promise
  }
}
