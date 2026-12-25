/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/sao.js shortcuts_defs and set_shortcuts.
import type { Workspace, WorkspaceTab } from './tabs'
import type { WorkspaceCommandId } from './tabs'

export interface WorkspaceShortcutDefinition {
  readonly shortcut: string
  readonly label: string
  readonly id?: WorkspaceCommandId
  readonly callback?: 'previous-tab' | 'next-tab' | 'global-search' | 'help' | 'access-keys'
}

export function workspaceShortcutDefinitions(
  gettext: (message: string) => string = message => message,
): readonly WorkspaceShortcutDefinition[] {
  return [
    { shortcut: 'alt+n', label: gettext('New'), id: 'new_' },
    { shortcut: 'ctrl+s', label: gettext('Save'), id: 'save' },
    { shortcut: 'ctrl+l', label: gettext('Switch'), id: 'switch_' },
    { shortcut: 'ctrl+r', label: gettext('Reload/Undo'), id: 'reload' },
    { shortcut: 'ctrl+shift+d', label: gettext('Duplicate'), id: 'copy' },
    { shortcut: 'ctrl+d', label: gettext('Delete'), id: 'delete_' },
    { shortcut: 'ctrl+up', label: gettext('Previous'), id: 'previous' },
    { shortcut: 'ctrl+down', label: gettext('Next'), id: 'next' },
    { shortcut: 'ctrl+f', label: gettext('Search'), id: 'search' },
    { shortcut: 'alt+w', label: gettext('Close Tab'), id: 'close' },
    { shortcut: 'ctrl+shift+t', label: gettext('Attachment'), id: 'attach' },
    { shortcut: 'ctrl+shift+o', label: gettext('Note'), id: 'note' },
    { shortcut: 'ctrl+e', label: gettext('Action'), id: 'action' },
    { shortcut: 'ctrl+shift+r', label: gettext('Relate'), id: 'relate' },
    { shortcut: 'ctrl+p', label: gettext('Print'), id: 'print' },
    { shortcut: 'ctrl+shift+e', label: gettext('Email'), id: 'email' },
    { shortcut: 'alt+shift+tab', label: gettext('Previous tab'), callback: 'previous-tab' },
    { shortcut: 'alt+tab', label: gettext('Next tab'), callback: 'next-tab' },
    { shortcut: 'ctrl+k', label: gettext('Global search'), callback: 'global-search' },
    { shortcut: 'f1', label: gettext('Show this help'), callback: 'help' },
    { shortcut: 'ctrl+f1', label: gettext('Show/Hide access keys'), callback: 'access-keys' },
  ]
}

function keyName(key: string): string {
  const lower = key.toLowerCase()
  return lower.startsWith('arrow') ? lower.slice(5) : lower
}

export function shortcutMatches(event: Pick<KeyboardEvent,
  'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'
>, shortcut: string): boolean {
  const parts = shortcut.toLowerCase().split('+')
  const key = parts.pop() ?? ''
  const modifiers = new Set(parts)
  return keyName(event.key) === key
    && event.ctrlKey === modifiers.has('ctrl')
    && event.altKey === modifiers.has('alt')
    && event.shiftKey === modifiers.has('shift')
    && !event.metaKey
}

function editableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.classList.contains('mousetrap')) return false
  return target.isContentEditable || Boolean(target.closest('input, textarea, select'))
}

function openModal(document: Document): Element | null {
  const dialog = document.querySelector('dialog[open]')
  if (dialog) return dialog
  return [...document.body.children].reverse().find(element => element.classList.contains('modal')) ?? null
}

export interface WorkspaceShortcutPorts {
  readonly document?: Document
  readonly definitions?: readonly WorkspaceShortcutDefinition[]
  commandButton?(id: WorkspaceCommandId, modal: Element | null): HTMLElement | null
  closeCurrent?(): void | Promise<void>
  globalSearch?(): void
  help?(): void
  toggleAccessKeys?(): void
}

function blurAndRestore(element: HTMLElement | null, action: () => void | Promise<void>): void {
  const focused = element?.ownerDocument.activeElement
  if (focused instanceof HTMLElement) focused.blur()
  void Promise.resolve(action()).finally(() => {
    if (focused instanceof HTMLElement) focused.focus()
  })
}

export function installWorkspaceShortcuts(
  target: Window,
  workspace: Pick<Workspace, 'current' | 'previousTab' | 'nextTab' | 'closeCurrent'>,
  ports: WorkspaceShortcutPorts = {},
): () => void {
  const definitions = ports.definitions ?? workspaceShortcutDefinitions()
  const listener = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || editableTarget(event.target)) return
    const definition = definitions.find(item => shortcutMatches(event, item.shortcut))
    if (!definition) return
    event.preventDefault()
    const document = ports.document ?? target.document
    const modal = openModal(document)
    if (definition.id) {
      const button = ports.commandButton?.(definition.id, modal)
        ?? modal?.querySelector<HTMLElement>(`.modal-footer button#${CSS.escape(definition.id)}`)
        ?? null
      if (button) {
        blurAndRestore(button, () => button.click())
        return
      }
      if (modal) return
      const tab: WorkspaceTab | null = workspace.current
      if (!tab || tab.state.commands?.[definition.id] === false) return
      blurAndRestore(document.activeElement instanceof HTMLElement ? document.activeElement : null, () =>
        definition.id === 'close'
          ? Promise.resolve(ports.closeCurrent?.() ?? workspace.closeCurrent()).then(() => undefined)
          : tab.runCommand(definition.id!))
      return
    }
    if (modal) return
    switch (definition.callback) {
      case 'previous-tab': workspace.previousTab(); break
      case 'next-tab': workspace.nextTab(); break
      case 'global-search': ports.globalSearch?.(); break
      case 'help': ports.help?.(); break
      case 'access-keys': ports.toggleAccessKeys?.(); break
    }
  }
  target.addEventListener('keydown', listener)
  return () => target.removeEventListener('keydown', listener)
}
