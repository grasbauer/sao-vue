/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Dialog registry and workspace command bridge for record email composition.
import { openRecordEmail } from '../../actions/tab'
import type { EmailRecord, ToolbarScreenLike } from '../../actions/tab'
import type { FormTabPorts, FormWorkspaceTab } from '../../workspace/tabs'
import { EmailComposeController } from './controller'
import type { EmailComposeRecord, EmailControllerOptions, EmailPrintAction } from './controller'

export type SelectEmailTemplate = (
  title: string,
  templates: Readonly<Record<string, number>>,
  alwaysAsk: boolean,
) => number | undefined | Promise<number | undefined>

export interface EmailDialogsOptions extends EmailControllerOptions {
  readonly selectTemplate?: SelectEmailTemplate
}

export class EmailDialogs {
  readonly #listeners = new Set<() => void>()
  #active: EmailComposeController | null = null

  constructor(private readonly options: EmailDialogsOptions = {}) {}

  get active(): EmailComposeController | null {
    return this.#active
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
  }

  close(controller = this.#active): void {
    if (!controller) return
    if (!controller.closed) controller.close()
  }

  finish(controller: EmailComposeController): void {
    if (this.#active !== controller) return
    this.#active = null
    this.#changed()
  }

  openEmail(
    title: string,
    record: EmailComposeRecord,
    reports: readonly EmailPrintAction[] = [],
    template: number | undefined = undefined,
    options: EmailControllerOptions = {},
  ): EmailComposeController {
    this.#active?.close()
    const controller = new EmailComposeController(title, record, reports, template, {
      ...this.options,
      ...options,
      onClose: () => {
        this.options.onClose?.()
        options.onClose?.()
      },
    })
    this.#active = controller
    this.#changed()
    return controller
  }
}

export function workspaceEmailPorts(
  dialogs: EmailDialogs,
  selectTemplate?: SelectEmailTemplate,
): Pick<FormTabPorts, 'command'> {
  return {
    async command(id, tab: FormWorkspaceTab) {
      if (id !== 'email' || !tab.state.commands?.email) return
      const screen = tab.screen as unknown as ToolbarScreenLike & {
        readonly currentRecord: (EmailRecord & EmailComposeRecord) | null
      }
      await openRecordEmail(screen, tab.nameShort, {
        prepare: async () => { await tab.modifiedSave() },
        ...(selectTemplate ? { selectTemplate } : {}),
        openEmail: (title, record, reports, template) => {
          const emailReports = reports.filter((report): report is EmailPrintAction =>
            typeof report.id === 'number')
          dialogs.openEmail(title, record as EmailComposeRecord, emailReports, template, {
            focusOnClose: () => typeof document === 'undefined' ? null
              : document.getElementById(`${tab.id}-panel`)?.querySelector<HTMLElement>('button#email') ?? null,
          })
        },
      })
    },
  }
}
