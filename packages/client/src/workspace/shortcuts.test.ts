// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installWorkspaceShortcuts, shortcutMatches, workspaceShortcutDefinitions } from './shortcuts'
import { Workspace, WorkspaceTab } from './tabs'
import type { WorkspaceCommandId } from './tabs'

class CommandTab extends WorkspaceTab {
  readonly commands = vi.fn(async (_id: WorkspaceCommandId) => { void _id })
  constructor() {
    super({})
    this.setName('Records')
  }
  override runCommand(id: WorkspaceCommandId) { return this.commands(id) }
}

function key(window: Window, key: string, modifiers: Partial<KeyboardEventInit> = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers })
  window.dispatchEvent(event)
  return event
}

async function flushed() {
  await new Promise(resolve => setTimeout(resolve, 0))
}

describe('workspace shortcuts', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('matches exact modifier chords, including arrows and shifted tab', () => {
    expect(shortcutMatches({ key: 's', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }, 'ctrl+s')).toBe(true)
    expect(shortcutMatches({ key: 's', ctrlKey: true, altKey: false, shiftKey: true, metaKey: false }, 'ctrl+s')).toBe(false)
    expect(shortcutMatches({ key: 'ArrowUp', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }, 'ctrl+up')).toBe(true)
    expect(shortcutMatches({ key: 'Tab', ctrlKey: false, altKey: true, shiftKey: true, metaKey: false }, 'alt+shift+tab')).toBe(true)
    expect(shortcutMatches({ key: 'F1', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }, 'f1')).toBe(false)
    expect(workspaceShortcutDefinitions()).toHaveLength(21)
  })

  it('runs current-tab commands and closes the current tab for upstream chords', async () => {
    const workspace = new Workspace()
    const tab = workspace.add(new CommandTab()) as CommandTab
    const closeCurrent = vi.fn()
    const dispose = installWorkspaceShortcuts(window, workspace, { closeCurrent })

    const save = key(window, 's', { ctrlKey: true })
    expect(save.defaultPrevented).toBe(true)
    await flushed()
    expect(tab.commands).toHaveBeenCalledWith('save')

    key(window, 'D', { ctrlKey: true, shiftKey: true })
    await flushed()
    expect(tab.commands).toHaveBeenCalledWith('copy')
    expect(tab.commands).not.toHaveBeenCalledWith('delete_')

    key(window, 'w', { altKey: true })
    await flushed()
    expect(closeCurrent).toHaveBeenCalledOnce()
    dispose()
  })

  it('does not run a shortcut for a toolbar-disabled command', async () => {
    const workspace = new Workspace()
    const tab = workspace.add(new CommandTab()) as CommandTab
    Object.defineProperty(tab, 'state', { get: () => ({ commands: { save: false } }) })
    const dispose = installWorkspaceShortcuts(window, workspace)
    key(window, 's', { ctrlKey: true })
    await flushed()
    expect(tab.commands).not.toHaveBeenCalled()
    dispose()
  })

  it('cycles tabs and invokes global callbacks when no modal is open', () => {
    const workspace = new Workspace()
    const first = workspace.add(new CommandTab())
    const second = workspace.add(new CommandTab())
    workspace.select(first)
    const help = vi.fn()
    const accessKeys = vi.fn()
    const globalSearch = vi.fn()
    const dispose = installWorkspaceShortcuts(window, workspace, { help, toggleAccessKeys: accessKeys, globalSearch })

    key(window, 'Tab', { altKey: true })
    expect(workspace.current).toBe(second)
    key(window, 'Tab', { altKey: true, shiftKey: true })
    expect(workspace.current).toBe(first)
    key(window, 'k', { ctrlKey: true })
    expect(globalSearch).toHaveBeenCalledOnce()
    key(window, 'F1')
    expect(help).toHaveBeenCalledOnce()
    key(window, 'F1', { ctrlKey: true })
    expect(accessKeys).toHaveBeenCalledOnce()
    dispose()
  })

  it('ignores editable targets unless they opt in with the mousetrap class', async () => {
    const workspace = new Workspace()
    const tab = workspace.add(new CommandTab()) as CommandTab
    const dispose = installWorkspaceShortcuts(window, workspace)
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
    await flushed()
    expect(tab.commands).not.toHaveBeenCalled()

    input.classList.add('mousetrap')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
    await flushed()
    expect(tab.commands).toHaveBeenCalledWith('save')
    dispose()
  })

  it('prefers modal footer buttons and suppresses workspace callbacks while a modal is open', async () => {
    const workspace = new Workspace()
    const tab = workspace.add(new CommandTab()) as CommandTab
    const dispose = installWorkspaceShortcuts(window, workspace)
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    const footer = document.createElement('div')
    footer.className = 'modal-footer'
    const button = document.createElement('button')
    button.id = 'save'
    const click = vi.fn()
    button.addEventListener('click', click)
    footer.append(button)
    dialog.append(footer)
    document.body.append(dialog)

    key(window, 's', { ctrlKey: true })
    await flushed()
    expect(click).toHaveBeenCalledOnce()
    expect(tab.commands).not.toHaveBeenCalled()

    key(window, 'Tab', { altKey: true })
    expect(workspace.current).toBe(tab)
    dispose()
  })
})
