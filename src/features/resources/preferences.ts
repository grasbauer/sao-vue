/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// User preferences dialog controller ported from Tryton's sao/src/window.js.
import { Group, Model } from '../../data'
import type { DataSession } from '../../data'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import { ScreenController } from '../../screens/controller'
import type { ScreenViewDefinition } from '../../screens/view'

export type PreferencesResponse = 'RESPONSE_OK' | 'RESPONSE_CANCEL'

export interface PreferenceReloadSession {
  reloadContext(): Promise<void>
}

export async function reloadAfterPreferences(
  session: PreferenceReloadSession,
  reloadMenu: () => void | Promise<void>,
): Promise<void> {
  await session.reloadContext()
  await reloadMenu()
}

export class PreferencesController {
  readonly title = 'Preferences'
  error = ''
  destroyed = false
  readonly #listeners = new Set<() => void>()
  #openPromise: Promise<void> | null = null

  constructor(
    readonly screen: ScreenController,
    private readonly userId: number,
  ) {}

  static async create(
    session: DataSession,
    userId: number,
  ): Promise<PreferencesController> {
    const model = new Model('res.user', session)
    const viewDefinition = await model.execute<ScreenViewDefinition>('get_preferences_fields_view', [], {})
    const group = new Group(model)
    group.skipModelAccess = true
    group.readonly = false
    const screen = new ScreenController(group, {
      mode: ['form'],
      viewsPreload: { form: viewDefinition },
    })
    return new PreferencesController(screen, userId)
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
  }

  async open(): Promise<void> {
    this.#openPromise ??= this.#open()
    return this.#openPromise
  }

  async #open(): Promise<void> {
    await this.screen.switchView({ type: 'form', display: false })
    const record = await this.screen.newRecord(false, false)
    if (!record) throw new TypeError('Unable to create the preferences record')
    const preferences = await this.screen.model.execute<Record<string, RpcValue>>('get_preferences', [false], {})
    record.cancel()
    await record.set(preferences)
    record.id = this.userId
    record.validate(null, true)
    await this.screen.display(true)
    this.#changed()
  }

  async response(response: PreferencesResponse): Promise<boolean> {
    if (this.destroyed) return false
    if (response === 'RESPONSE_CANCEL') {
      this.destroy()
      return true
    }
    const record = this.screen.currentRecord
    if (!record?.validate()) {
      this.error = 'Invalid record'
      this.#changed()
      return false
    }
    const values = await this.screen.getValues() as RpcObject | null
    if (!values) return false
    await this.screen.model.execute('set_preferences', [values], {})
    this.destroy()
    return true
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.#changed()
  }
}
