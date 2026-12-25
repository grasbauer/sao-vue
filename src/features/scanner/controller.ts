/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Framework-free barcode scanner controller ported from sao/src/window.js.
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import { RpcError } from '../../protocol/errors'
import { playSound } from '../../shell/assets'
import type { Sound } from '../../shell/assets'

export const scannerSoundStorageKey = 'sao_code_scanner_sound'

export interface ScannerStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface CodeScannerOptions {
  readonly locale?: Locale
  readonly storage?: ScannerStorage
  readonly play?: (sound: Sound) => void | Promise<void>
  readonly warning?: (message: string, title: string) => void | Promise<void>
  readonly error?: (error: unknown) => void | Promise<void>
  readonly onClose?: () => void
}

function defaultStorage(): ScannerStorage | undefined {
  return typeof localStorage === 'undefined' ? undefined : localStorage
}

function storedBoolean(storage: ScannerStorage | undefined): boolean | null {
  try {
    const value = storage?.getItem(scannerSoundStorageKey)
    if (value == null) return null
    return JSON.parse(value) === true
  } catch {
    return null
  }
}

let nextCodeScannerId = 0

export class CodeScannerController {
  readonly instanceId = nextCodeScannerId++
  readonly locale: Locale
  input = ''
  submitting = false
  closed = false
  focusVersion = 0
  readonly #listeners = new Set<() => void>()
  #soundEnabled: boolean | undefined

  constructor(
    readonly callback: (code: string) => boolean | Promise<boolean>,
    readonly loop = false,
    readonly options: CodeScannerOptions = {},
  ) {
    this.locale = options.locale ?? english
  }

  private get storage(): ScannerStorage | undefined {
    return this.options.storage ?? defaultStorage()
  }

  get soundEnabled(): boolean {
    if (this.#soundEnabled === undefined) {
      this.#soundEnabled = storedBoolean(this.storage) ?? true
    }
    return this.#soundEnabled
  }

  setSoundEnabled(enabled: boolean): void {
    this.#soundEnabled = enabled
    try {
      this.storage?.setItem(scannerSoundStorageKey, JSON.stringify(enabled))
    } catch {
      // Sound persistence is best-effort, as in upstream browser storage.
    }
    this.changed()
  }

  toggleSound(): void {
    this.setSoundEnabled(!this.soundEnabled)
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  changed(): void {
    for (const listener of this.#listeners) listener()
  }

  setInput(value: string): void {
    this.input = value
    this.changed()
  }

  focusInput(): void {
    this.focusVersion += 1
    this.changed()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.changed()
    this.options.onClose?.()
  }

  private async sound(sound: Sound): Promise<void> {
    if (!this.soundEnabled) return
    try {
      await (this.options.play ?? playSound)(sound)
    } catch {
      // Browsers can deny audio before user interaction; scanning must continue.
    }
  }

  private async reportError(error: unknown): Promise<void> {
    if (Array.isArray(error) && error[0] === 'UserError' && Array.isArray(error[1])) {
      await this.options.warning?.(String(error[1][1] ?? ''), String(error[1][0] ?? ''))
      return
    }
    if (error instanceof RpcError && error.failure.kind === 'user-error') {
      await this.options.warning?.(error.failure.description || error.failure.message, error.failure.message)
      return
    }
    await this.options.error?.(error)
  }

  async submit(): Promise<boolean | undefined> {
    if (this.submitting || this.closed) return undefined
    const code = this.input
    this.input = ''
    this.changed()
    if (!code) {
      if (!this.loop) this.close()
      return undefined
    }

    this.submitting = true
    this.changed()
    try {
      const modified = await this.callback(code)
      void this.sound('success')
      if (!this.loop || !modified) this.close()
      this.focusInput()
      return modified
    } catch (error) {
      void this.sound('danger')
      void this.reportError(error).catch(() => undefined)
      this.close()
      return undefined
    } finally {
      this.submitting = false
      this.changed()
    }
  }
}
