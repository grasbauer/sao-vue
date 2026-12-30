/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Dialog registry and workspace command bridge for the CSV import/export tools.
import type { ScreenController } from '../../screens/controller'
import type { FormTabPorts, FormWorkspaceTab } from '../../workspace/tabs'
import { CsvExportController, CsvImportController, csvFieldNamesForScreen } from './controller'
import type { CsvControllerOptions } from './controller'

export type CsvDialogController = CsvImportController | CsvExportController

export class CsvDialogs {
  readonly #listeners = new Set<() => void>()
  #active: CsvDialogController | null = null

  constructor(private readonly options: CsvControllerOptions = {}) {}

  get active(): CsvDialogController | null {
    return this.#active
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
  }

  #show<T extends CsvDialogController>(controller: T): T {
    this.#active?.close()
    this.#active = controller
    this.#changed()
    return controller
  }

  close(controller = this.#active): void {
    if (!controller) return
    if (this.#active === controller) {
      this.#active = null
      this.#changed()
    }
    if (!controller.closed) controller.close()
  }

  openImport(screen: ScreenController, title: string, options: CsvControllerOptions = {}): CsvImportController {
    const controller = new CsvImportController(screen, title, {
      ...this.options,
      ...options,
      onClose: () => {
        if (this.#active === controller) {
          this.#active = null
          this.#changed()
        }
        this.options.onClose?.()
        options.onClose?.()
      },
    })
    return this.#show(controller)
  }

  openExport(
    screen: ScreenController,
    title: string,
    names: readonly string[] = [],
    options: CsvControllerOptions = {},
  ): CsvExportController {
    const controller = new CsvExportController(screen, title, names, {
      ...this.options,
      ...options,
      onClose: () => {
        if (this.#active === controller) {
          this.#active = null
          this.#changed()
        }
        this.options.onClose?.()
        options.onClose?.()
      },
    })
    return this.#show(controller)
  }
}

export function workspaceCsvPorts(
  dialogs: CsvDialogs,
): Pick<FormTabPorts, 'command'> {
  return {
    async command(id, tab: FormWorkspaceTab) {
      const screen = tab.screen as unknown as ScreenController
      const database = (screen.model.session as { current?: { database?: string } }).current?.database
      const options: CsvControllerOptions = database ? { database } : {}
      if (id === 'import') {
        if (!tab.state.commands?.import) return
        dialogs.openImport(screen, tab.nameShort, options)
      } else if (id === 'export') {
        await tab.modifiedSave()
        dialogs.openExport(screen, tab.nameShort, csvFieldNamesForScreen(screen), options)
      }
    },
  }
}
