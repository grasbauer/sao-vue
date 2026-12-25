/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/wizard.js wizard lifecycle, transitions and host behavior.
import { Group, Model } from '../data'
import type { DataRecord, DataSession } from '../data'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { RpcObject, RpcValue } from '../protocol/codec'
import { ScreenController } from '../screens/controller'
import type { ScreenView, ScreenViewDefinition } from '../screens/view'
import type { ViewDescriptor } from '../views/schema'
import { FormViewController } from '../views/form/controller'
import type { FormActionPorts, FormDescriptor } from '../views/form/state'
import { evaluateStates } from '../views/form/state'
import { invalidMessage } from '../window/form'
import { applicationError } from '../window/common'
import { InfoBar } from '../window/InfoBar'

export interface WizardSession extends DataSession {
  reloadContext?(): void | Promise<void>
}

export interface WizardButtonDefinition {
  readonly state: string
  readonly icon?: string
  readonly default?: boolean
  readonly validate?: boolean
  readonly string?: string
  readonly states?: unknown
}

export interface WizardButton extends WizardButtonDefinition {
  readonly forState: string | null
}

export type WizardFieldsView = ScreenViewDefinition & { readonly model?: string }

export interface WizardViewResult {
  readonly fields_view: WizardFieldsView
  readonly defaults?: Readonly<Record<string, unknown>>
  readonly values?: Readonly<Record<string, unknown>>
  readonly buttons?: readonly WizardButtonDefinition[]
  readonly state: string
}

export interface WizardExecuteResult {
  readonly view?: WizardViewResult
  readonly actions?: readonly (readonly [action: RpcValue, data?: RpcValue])[]
}

export interface WizardAttributes {
  readonly action: string
  readonly data: Readonly<Record<string, RpcValue>>
  readonly context?: RpcObject
  readonly window?: boolean
  readonly name?: string
}

export interface WizardScreenLike {
  readonly model: { readonly name: string }
  readonly currentRecord: DataRecord | null
  readonly records: readonly DataRecord[]
  readonly readonly: boolean
  readonly screenReadonly?: boolean
  readonly currentView: ViewDescriptor | null
  readonly currentViewController?: ScreenView | null
  executeButton?(button: {
    readonly name: string
    readonly type?: string
    readonly states?: unknown
    readonly change?: unknown
    readonly confirm?: string
  }): void | Promise<void>
  newRecord(defaults?: RpcObject | null | false, display?: boolean): Promise<DataRecord | undefined>
  getOnChangeValue(): Promise<Record<string, unknown> | null>
  display(setCursor?: boolean): Promise<void>
  focus(newRecord?: boolean, resetView?: boolean): Promise<void>
  switchView(options?: { display?: boolean }): Promise<unknown>
  clientAction?(action: string): Promise<void>
  reload?(ids: readonly number[], written?: boolean): Promise<void>
  dispose?(): void
  subscribe?(listener: () => void): () => void
}

export interface WizardReloadScreen {
  readonly model?: { readonly name: string }
  readonly modelName?: string
  readonly model_name?: string
  readonly currentRecord: { readonly id: number } | null
  reload(ids: readonly number[], written?: boolean): void | Promise<void>
  clientAction?(action: string): void | Promise<void>
}

export interface WizardScreenFactoryInput {
  readonly session: WizardSession
  readonly model: string
  readonly context: RpcObject
  readonly view: ScreenViewDefinition
  readonly recordModified: () => void
  readonly formPorts?: FormActionPorts
}

export interface WizardPorts {
  readonly locale?: Locale
  executeAction?(action: RpcValue, data: RpcValue | undefined, context: RpcObject): void | Promise<void>
  createScreen?(input: WizardScreenFactoryInput): WizardScreenLike
  activeScreen?(): WizardReloadScreen | null | undefined
  mainMenuScreen?(): WizardReloadScreen | null | undefined
  reloadContext?(): void | Promise<void>
  reloadMenu?(): void | Promise<void>
  closeHost?(wizard: WizardFormController): void | Promise<void>
  destroyHost?(wizard: WizardController): void | Promise<void>
  readonly formPorts?: FormActionPorts
  readonly onError?: (error: unknown) => string | null | void | Promise<string | null | void>
  warn?(message: string): void
}

export interface WizardButtonState {
  readonly button: WizardButton
  readonly label: string
  readonly invisible: boolean
  readonly disabled: boolean
  readonly primary: boolean
  readonly link: boolean
  readonly icon?: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

let wizardHostCounter = 0

function formWizardView(view: ViewDescriptor, screen: ScreenController, ports: FormActionPorts): ScreenView {
  if (view.type === 'form' || view.type === 'list-form') {
    return new FormViewController(view as FormDescriptor, screen, ports)
  }
  return {}
}

export function createWizardScreen(input: WizardScreenFactoryInput): WizardScreenLike {
  const model = new Model(input.model, input.session)
  const group = new Group(model, { context: input.context })
  const viewId = input.view.view_id ?? null
  const preloadKey = viewId === null ? input.view.type : String(viewId)
  const screen = new ScreenController(group, {
    mode: [input.view.type],
    viewIds: [viewId],
    viewsPreload: { [preloadKey]: input.view, [input.view.type]: input.view },
    createView: (view, screen) => formWizardView(view, screen, input.formPorts ?? {}),
    recordModified: input.recordModified,
  })
  return screen as WizardScreenLike
}

export class WizardController {
  readonly hostId = ++wizardHostCounter
  readonly infoBar = new InfoBar()
  readonly name: string
  action = ''
  actionId: RpcValue = null
  id: RpcValue = null
  ids: readonly number[] = []
  model: string | null = null
  context: RpcObject = {}
  states: Readonly<Record<string, WizardButton>> = {}
  sessionId: number | null = null
  startState: string | null = null
  endState: string | null = null
  screen: WizardScreenLike | null = null
  screenState: string | null = null
  state: string | null = null
  processing = false
  waitingResponse = false
  destroyed = false

  readonly #listeners = new Set<() => void>()
  #completion: Promise<void>
  #resolveCompletion!: () => void
  #rejectCompletion!: (error: unknown) => void
  #completionSettled = false
  #endPromise: Promise<void> | null = null

  constructor(
    readonly session: WizardSession,
    name?: string,
    protected readonly ports: WizardPorts = {},
  ) {
    this.name = name || (ports.locale ?? english).gettext('Wizard')
    this.#completion = new Promise<void>((resolve, reject) => {
      this.#resolveCompletion = resolve
      this.#rejectCompletion = reject
    })
  }

  get completion(): Promise<void> {
    return this.#completion
  }

  get locale(): Locale {
    return this.ports.locale ?? english
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  protected changed(): void {
    for (const listener of this.#listeners) listener()
  }

  #resolve(): void {
    if (this.#completionSettled) return
    this.#completionSettled = true
    this.#resolveCompletion()
  }

  #reject(error: unknown): void {
    if (this.#completionSettled) return
    this.#completionSettled = true
    this.#rejectCompletion(error)
  }

  run(attributes: WizardAttributes): Promise<void> {
    this.action = attributes.action
    this.actionId = attributes.data.action_id ?? null
    this.id = attributes.data.id ?? null
    this.ids = Array.isArray(attributes.data.ids)
      ? attributes.data.ids.filter((id): id is number => typeof id === 'number')
      : []
    this.model = typeof attributes.data.model === 'string' ? attributes.data.model : null
    const context: { [key: string]: RpcValue } = { ...(attributes.context ?? {}) }
    context.active_id = this.id as RpcValue
    context.active_ids = [...this.ids]
    context.active_model = this.model
    context.action_id = this.actionId
    this.context = context

    void (async () => {
      try {
        const created = await this.session.call({
          method: `wizard.${this.action}.create`,
          params: [],
          context: this.session.context,
        })
        if (!Array.isArray(created)) throw new TypeError('Wizard create must return a session array')
        this.sessionId = typeof created[0] === 'number' ? created[0] : null
        this.startState = typeof created[1] === 'string' ? created[1] : null
        this.endState = typeof created[2] === 'string' ? created[2] : null
        if (this.startState === null || this.endState === null) {
          throw new TypeError('Wizard create must return start and end states')
        }
        await this.process(this.startState)
      } catch (error) {
        try {
          await this.destroy()
        } finally {
          this.#reject(error)
        }
      }
    })()
    return this.#completion
  }

  async process(state: string): Promise<void> {
    if (this.processing || this.waitingResponse) return
    this.processing = true
    this.updateButtons()
    const currentState = this.state
    let stateApplied = false
    this.state = state
    try {
      if (this.endState !== null && this.state === this.endState) {
        await this.end()
        return
      }
      const context = { ...this.context }
      const data: Record<string, unknown> = {}
      if (this.screen && this.screenState) {
        data[this.screenState] = await this.screen.getOnChangeValue()
      }
      const rawResult = await this.session.call({
        method: `wizard.${this.action}.execute`,
        params: [this.sessionId, data as unknown as RpcObject, this.state],
        context,
      })
      if (!isObject(rawResult)) throw new TypeError('Wizard execute must return an object')
      stateApplied = true
      const result = rawResult as unknown as WizardExecuteResult

      const tasks: Promise<unknown>[] = []
      if (isObject(result.view)) {
        const view = result.view as unknown as WizardViewResult
        this.clean()
        this.update(view.fields_view, view.buttons ?? [])
        this.screenState = view.state
        this.waitingResponse = true
        tasks.push(this.displayView(view))
      } else {
        this.state = this.endState
      }

      const executeActions = async () => {
        if (!result.actions) return
        const executeAction = this.ports.executeAction
        await Promise.all(result.actions.map(async ([action, actionData]) => {
          const actionContext = { ...this.context }
          delete actionContext.active_id
          delete actionContext.active_ids
          delete actionContext.active_model
          delete actionContext.action_id
          if (!executeAction) throw new TypeError('Wizard follow-up actions require an executeAction port')
          await executeAction(action, actionData, actionContext)
        }))
      }

      if (this.endState !== null && this.state === this.endState) {
        tasks.push(this.end().then(executeActions))
      } else {
        tasks.push(executeActions())
      }
      await Promise.all(tasks)
      this.processing = false
      this.updateButtons()
    } catch (error) {
      if (!this.screen) {
        this.state = this.endState
        await this.end().catch(() => undefined)
      }
      if (!stateApplied) this.state = currentState
      this.processing = false
      this.updateButtons()
      await this.#handleError(error)
    }
  }

  async #handleError(error: unknown): Promise<void> {
    const custom = await this.ports.onError?.(error)
    if (custom === null) return
    const message = typeof custom === 'string' && custom ? custom : applicationError(error, this.locale).title
    this.infoBar.refresh('error')
    this.infoBar.add(message, 'danger', 'error')
  }

  async destroy(_action?: RpcValue): Promise<void> {
    void _action
    if (!this.destroyed) {
      this.destroyed = true
      this.changed()
    }
    await this.ports.destroyHost?.(this)
  }

  async end(): Promise<void> {
    this.#endPromise ??= (async () => {
      try {
        const action = await this.session.call({
          method: `wizard.${this.action}.delete`,
          params: [this.sessionId],
          context: this.session.context,
        })
        await this.destroy(action)
        this.#resolve()
      } catch (error) {
        this.ports.warn?.(`Unable to delete session ${String(this.sessionId)} of wizard ${this.action}`)
        this.#reject(error)
      }
    })()
    return this.#endPromise
  }

  clean(): void {
    this.screen?.dispose?.()
    this.screen = null
    this.states = {}
    this.changed()
  }

  async response(definition: WizardButtonDefinition): Promise<void> {
    if (!this.screen || this.destroyed) return
    this.waitingResponse = false
    await this.screen.currentViewController?.commit?.()
    const record = this.screen.currentRecord
    if (definition.validate && record && !record.validate(null)) {
      await this.screen.display(true)
      this.infoBar.add(invalidMessage(record, this.locale), 'danger')
      return
    }
    this.infoBar.clear()
    await this.process(definition.state)
  }

  async cancel(): Promise<void> {
    if (!this.endState) return
    const button = this.states[this.endState]
    if (button) await this.response(button)
  }

  requestClose(): void {
    void this.cancel()
  }

  recordModified(): void {
    this.updateButtons()
    this.infoBar.refresh()
  }

  buttonStates(): readonly WizardButtonState[] {
    const record = this.screen?.currentRecord ?? null
    return Object.values(this.states).map(button => {
      const states = evaluateStates(record, button.states)
      const icon = typeof states.icon === 'string' && states.icon ? states.icon : button.icon
      return {
        button,
        label: button.string || button.state,
        invisible: Boolean(states.invisible),
        disabled: this.processing || Boolean(states.readonly),
        primary: Boolean(button.default),
        link: this.endState !== null && button.state === this.endState,
        ...(icon ? { icon } : {}),
      }
    })
  }

  updateButtons(): void {
    this.changed()
  }

  update(view: WizardFieldsView, buttons: readonly WizardButtonDefinition[]): void {
    const model = typeof view.model === 'string' ? view.model : null
    if (!model) throw new TypeError('Wizard views require a model')
    this.screen = (this.ports.createScreen ?? createWizardScreen)({
      session: this.session,
      model,
      context: { ...this.context },
      view,
      recordModified: () => this.recordModified(),
      formPorts: this.ports.formPorts,
    })
    const entries = buttons.map(button => [button.state, { ...button, forState: this.state } as WizardButton] as const)
    this.states = Object.fromEntries(entries)
    this.changed()
  }

  protected async displayView(view: WizardViewResult): Promise<void> {
    const screen = this.screen
    if (!screen) return
    await screen.switchView({ display: false })
    const record = await screen.newRecord(false, false)
    if (!record) throw new TypeError('Wizard screen did not create a record')
    await record.setDefault(view.defaults ?? {})
    await record.set(view.values ?? {})
    this.updateButtons()
    await screen.display()
    await screen.focus(false, true)
  }
}

export class WizardFormController extends WizardController {
  override async destroy(action?: RpcValue): Promise<void> {
    const tasks: Promise<unknown>[] = [super.destroy(action)]
    if (action === 'reload menu') {
      const reloadContext = this.ports.reloadContext ?? this.session.reloadContext?.bind(this.session)
      tasks.push(Promise.resolve(reloadContext?.()).then(() => this.ports.reloadMenu?.()))
    } else if (action === 'reload context') {
      const reloadContext = this.ports.reloadContext ?? this.session.reloadContext?.bind(this.session)
      tasks.push(Promise.resolve(reloadContext?.()))
    }
    await Promise.all(tasks)
  }

  override async end(): Promise<void> {
    try {
      await super.end()
    } finally {
      await this.ports.closeHost?.(this)
    }
  }
}

function reloadScreenName(screen: WizardReloadScreen): string | null {
  return screen.model?.name ?? screen.modelName ?? screen.model_name ?? null
}

export class WizardDialogController extends WizardController {
  override async destroy(action?: RpcValue): Promise<void> {
    await super.destroy(action)
    const active = this.ports.activeScreen?.()
    const menu = this.ports.mainMenuScreen?.()
    let screen: WizardReloadScreen | null | undefined
    let isMenu = false
    if (!active || !this.model || (menu && reloadScreenName(menu) === this.model)) {
      isMenu = true
      screen = menu
    } else {
      screen = active
    }
    if (!screen) return
    if (screen.currentRecord && !isMenu) {
      const ids = reloadScreenName(screen) === this.model
        ? this.ids
        : [screen.currentRecord.id]
      await screen.reload(ids, true)
    }
    if (typeof action === 'string' && action && screen.clientAction) {
      await screen.clientAction(action)
    }
  }
}
