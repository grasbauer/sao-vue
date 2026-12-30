/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it } from 'vitest'
import { CommonDialogs } from '../window/common'
import { closeWorkspaceTabsWithWarning, workspaceDialogPorts } from './dialog-ports'
import { Workspace, WorkspaceTab } from './tabs'

async function answer(dialogs: CommonDialogs, value: 'ok' | 'ko' | 'cancel') {
  const [active] = dialogs.active
  if (!active) throw new Error('Expected an active dialog')
  dialogs.close(active, value)
}

describe('workspace dialog ports', () => {
  it('maps the three-button modified prompt to save, discard and cancel', async () => {
    const dialogs = new CommonDialogs()
    const ports = workspaceDialogPorts(dialogs)
    for (const [answerValue, expected] of [['ok', 'save'], ['ko', 'discard'], ['cancel', 'cancel']] as const) {
      const promise = ports.confirmModified?.('Modified?')
      await answer(dialogs, answerValue)
      await expect(promise).resolves.toBe(expected)
    }
  })

  it('maps confirmation cancellation to false and close-all warning cancellation to keeping tabs', async () => {
    const dialogs = new CommonDialogs()
    const ports = workspaceDialogPorts(dialogs)
    const confirmation = ports.confirm?.('Delete?')
    const [active] = dialogs.active
    if (!active) throw new Error('Expected an active dialog')
    dialogs.cancel(active)
    await expect(confirmation).resolves.toBe(false)

    const workspace = new Workspace()
    workspace.add(new WorkspaceTab())
    const closing = closeWorkspaceTabsWithWarning(workspace, dialogs)
    const [warning] = dialogs.active
    if (!warning) throw new Error('Expected an active warning')
    dialogs.cancel(warning)
    await expect(closing).resolves.toBe(false)
    expect(workspace.tabs).toHaveLength(1)
  })

  it('closes all tabs after the warning is accepted', async () => {
    const dialogs = new CommonDialogs()
    const workspace = new Workspace()
    workspace.add(new WorkspaceTab())
    const closing = closeWorkspaceTabsWithWarning(workspace, dialogs)
    await answer(dialogs, 'ok')
    await expect(closing).resolves.toBe(true)
    expect(workspace.tabs).toHaveLength(0)
  })
})
