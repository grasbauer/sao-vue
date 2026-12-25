/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/common.js modal helpers; see COPYRIGHT and LICENSE.
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { RpcError } from '../protocol/errors'
import type { RpcObject } from '../protocol/codec'

export function ellipsize(value: string, length: number, locale: Locale = english): string {
  if (value.length <= length) return value
  const ellipsis = locale.gettext('...')
  return `${value.slice(0, Math.max(0, length - ellipsis.length))}${ellipsis}`
}

export interface ApplicationError {
  readonly title: string
  readonly details: string
}

export function applicationError(error: unknown, locale: Locale = english): ApplicationError {
  if (error instanceof RpcError) {
    const { failure } = error
    switch (failure.kind) {
      case 'user-warning':
      case 'user-error':
        return { title: failure.message, details: failure.description }
      case 'concurrency':
        return { title: failure.message, details: '' }
      case 'server':
        return {
          title: failure.name,
          details: typeof failure.details === 'string' ? failure.details : JSON.stringify(failure.details, null, 2),
        }
      case 'http':
      case 'unauthorized':
      case 'unavailable':
        return { title: `${failure.status} ${failure.statusText}`.trim(), details: '' }
      default:
        return { title: error.message, details: error.stack ?? '' }
    }
  }
  if (error instanceof Error) return { title: error.message, details: error.stack ?? '' }
  return { title: locale.gettext('Error'), details: String(error) }
}

export type CommonDialogChoice = 'ok' | 'cancel' | 'ko' | 'always'
export type CommonDialogResult = CommonDialogChoice | string | undefined

export type CommonDialogRequest =
  | { readonly kind: 'message'; readonly message: string; readonly icon: string }
  | { readonly kind: 'warning'; readonly message: string; readonly title: string }
  | { readonly kind: 'user-warning'; readonly message: string; readonly title: string }
  | { readonly kind: 'sur'; readonly message: string }
  | { readonly kind: 'sur-3b'; readonly message: string }
  | { readonly kind: 'ask'; readonly question: string; readonly name: string; readonly visibility: boolean }
  | {
      readonly kind: 'concurrency'
      readonly model: string
      readonly recordId: number
      readonly context: RpcObject
    }
  | { readonly kind: 'error'; readonly title: string; readonly details: string }

export interface ActiveCommonDialog {
  readonly id: number
  readonly request: CommonDialogRequest
  readonly resolve: (value: CommonDialogResult | PromiseLike<CommonDialogResult>) => void
  readonly reject: (reason?: unknown) => void
}

export interface CommonDialogPorts {
  compare?(model: string, recordId: number, context: RpcObject): void | Promise<void>
}

class CommonDialogCancel extends Error {
  constructor() {
    super('Dialog cancelled')
    this.name = 'CommonDialogCancel'
  }
}

export function isCommonDialogCancel(error: unknown): boolean {
  return error instanceof CommonDialogCancel
}

export class CommonDialogs {
  readonly #queue: ActiveCommonDialog[] = []
  readonly #listeners = new Set<() => void>()
  #nextId = 1

  constructor(
    readonly locale: Locale = english,
    private readonly ports: CommonDialogPorts = {},
  ) {}

  get active(): readonly ActiveCommonDialog[] {
    return this.#queue
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
  }

  #open<T extends CommonDialogResult>(request: CommonDialogRequest): Promise<T> {
    if (this.#queue.some(dialog => dialog.request.kind === request.kind)) {
      return Promise.resolve(undefined as T)
    }
    return new Promise<T>((resolve, reject) => {
      this.#queue.push({
        id: this.#nextId++,
        request,
        resolve: value => resolve(value as T),
        reject,
      })
      this.#changed()
    })
  }

  close(dialog: ActiveCommonDialog, value?: CommonDialogResult, rejected = false): void {
    const index = this.#queue.indexOf(dialog)
    if (index < 0) return
    this.#queue.splice(index, 1)
    this.#changed()
    if (rejected) dialog.reject(new CommonDialogCancel())
    else dialog.resolve(value)
  }

  cancel(dialog: ActiveCommonDialog): void {
    if (dialog.request.kind === 'sur-3b') this.close(dialog, 'cancel')
    else this.close(dialog, undefined, true)
  }

  message(message: string, icon = 'tryton-info'): Promise<'ok' | undefined> {
    return this.#open({ kind: 'message', message, icon })
  }

  warning(message: string, title: string): Promise<'ok' | undefined> {
    return this.#open({ kind: 'warning', message, title })
  }

  userWarning(message: string, title: string): Promise<'ok' | 'always' | undefined> {
    return this.#open({ kind: 'user-warning', message, title })
  }

  sur(message: string): Promise<undefined> {
    return this.#open({ kind: 'sur', message })
  }

  sur3b(message: string): Promise<'ok' | 'ko' | 'cancel' | undefined> {
    return this.#open({ kind: 'sur-3b', message })
  }

  ask(question: string, name: string, visibility = true): Promise<string | undefined> {
    return this.#open({ kind: 'ask', question, name, visibility })
  }

  concurrency(model: string, recordId: number, context: RpcObject): Promise<undefined> {
    return this.#open({ kind: 'concurrency', model, recordId, context })
  }

  error(error: unknown): Promise<undefined> {
    const application = applicationError(error, this.locale)
    return this.#open({ kind: 'error', ...application })
  }

  async compare(dialog: Extract<ActiveCommonDialog['request'], { kind: 'concurrency' }>): Promise<void> {
    await this.ports.compare?.(dialog.model, dialog.recordId, dialog.context)
  }
}
