/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Bridges the workspace commands to the Window dialogs ported in PR 20.
import type { CommonDialogs } from '../window/common'
import type { FormTabPorts, ModifiedChoice } from './tabs'

function modifiedChoice(result: 'ok' | 'ko' | 'cancel' | undefined): ModifiedChoice {
  switch (result) {
    case 'ok': return 'save'
    case 'ko': return 'discard'
    default: return 'cancel'
  }
}

export function workspaceDialogPorts(dialogs: CommonDialogs): Pick<FormTabPorts, 'confirmModified' | 'confirm'> {
  return {
    async confirmModified(message) {
      try {
        return modifiedChoice(await dialogs.sur3b(message))
      } catch {
        return 'cancel'
      }
    },
    async confirm(message) {
      try {
        await dialogs.sur(message)
        return true
      } catch {
        return false
      }
    },
  }
}

export async function closeWorkspaceTabsWithWarning(
  workspace: { closeAll(warning?: () => boolean | Promise<boolean>): Promise<boolean> },
  dialogs: CommonDialogs,
  message = 'The following action requires to close all tabs.\nDo you want to continue?',
): Promise<boolean> {
  return workspace.closeAll(async () => {
    try {
      await dialogs.sur(message)
      return true
    } catch {
      return false
    }
  })
}
