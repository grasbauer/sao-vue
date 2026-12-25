/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/window.js (Sao.Window.InfoBar).

export type InfoBarKind = string | null
export type InfoBarType = 'danger' | 'error' | 'info' | 'success' | 'warning'

export interface InfoBarMessage {
  readonly key: string
  readonly message: string
  readonly type: InfoBarType
  readonly kind: InfoBarKind
}

export class InfoBar {
  readonly #listeners = new Set<() => void>()
  readonly #messages: InfoBarMessage[] = []
  readonly #dismissed = new Set<string>()

  get messages(): readonly InfoBarMessage[] {
    return this.#messages
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
  }

  add(message: string, type: InfoBarType = 'error', kind: InfoBarKind = null): void {
    if (!message) return
    const key = JSON.stringify([message, type])
    if (this.#dismissed.has(key) || this.#messages.some(entry => entry.key === key)) return
    this.#messages.push({ key, message, type, kind })
    this.#changed()
  }

  dismiss(entry: InfoBarMessage): void {
    const index = this.#messages.indexOf(entry)
    if (index < 0) return
    this.#dismissed.add(entry.key)
    this.#messages.splice(index, 1)
    this.#changed()
  }

  refresh(kind: InfoBarKind = null): void {
    let changed = false
    for (let index = this.#messages.length - 1; index >= 0; index--) {
      if (this.#messages[index].kind !== kind) continue
      this.#messages.splice(index, 1)
      changed = true
    }
    if (changed) this.#changed()
  }

  clear(): void {
    this.#messages.length = 0
    this.#dismissed.clear()
    this.#changed()
  }
}
