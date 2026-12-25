/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/board.js (Sao.View.Board and Sao.View.Board.Action).
import { Duration } from '../../core/values/duration'
import { Group, Model } from '../../data'
import type { DataSession } from '../../data'
import { localeDateFormat } from '../../core/values/temporal-format'
import { compareArrays } from '../../domain'
import type { Domain } from '../../domain'
import { Decoder, Encoder, TimeDelta } from '../../domain/pyson'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import { ScreenController } from '../../screens/controller'
import type { ScreenCommandPorts, ScreenOptions } from '../../screens/controller'
import type { ScreenView } from '../../screens/view'
import type { ModelAccessProvider } from '../../services/metadata'
import { CalendarController } from '../calendar/controller'
import { FormViewController } from '../form/controller'
import type { FormActionPorts, FormDescriptor } from '../form/state'
import { GraphController } from '../graph/controller'
import { ListFormViewController } from '../list-form/controller'
import { TreeViewController } from '../tree/controller'
import type { CalendarView, GraphView, ListFormView, TreeView, ViewDescriptor, ViewId, ViewType } from '../schema'
import { FormWindowController } from '../../window/form'
import type { ActionValue } from '../../actions/action'
import { boardActionNodes, parseBoard } from './parser'
import type { BoardActionNode, BoardNode, BoardView, BoardViewDefinition } from './parser'

export interface BoardSession extends DataSession {
  readonly userId?: number | null
}

export interface BoardControllerOptions {
  readonly session: BoardSession
  readonly userId?: number | null | (() => number | null | undefined)
  readonly modelAccess?: ModelAccessProvider & {
    load?(model: string): Promise<unknown>
  }
  readonly createView?: (view: ViewDescriptor, screen: ScreenController) => ScreenView
  readonly rowActivate?: (screen: ScreenController) => void | Promise<void>
  readonly commands?: ScreenCommandPorts
  readonly viewport?: () => readonly [width: number, height: number] | undefined
  readonly formPorts?: Pick<FormActionPorts, 'locale'>
}

interface ActWindowParams {
  readonly viewIds: readonly ViewId[]
  readonly mode?: readonly ViewType[]
  readonly context: RpcObject
  readonly order: ScreenOptions['order']
  readonly searchValue: RpcValue
  readonly tabDomain: RpcValue
  readonly contextModel?: string
  readonly contextDomain?: string
  readonly limit?: number | null
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function firstId(value: unknown): ViewId | undefined {
  if (Array.isArray(value)) {
    const id = value[0]
    return typeof id === 'number' || id === null ? id : undefined
  }
  return typeof value === 'number' ? value : undefined
}

function viewRows(value: unknown): readonly [ViewId, ViewType][] {
  if (!Array.isArray(value)) return []
  return value.flatMap(row => {
    if (!Array.isArray(row)) return []
    const [id, type] = row
    return (typeof id === 'number' || id === null) && typeof type === 'string'
      ? [[id, type as ViewType] as [ViewId, ViewType]]
      : []
  })
}

function searchTabs(value: RpcValue | undefined) {
  if (!Array.isArray(value)) return []
  return value.flatMap(entry => {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') return []
    return [{ label: entry[0], domain: (entry[1] ?? []) as Domain, count: entry[2] !== false }]
  })
}

export function createBoardScreenView(view: ViewDescriptor, screen: ScreenController): ScreenView {
  switch (view.type) {
    case 'tree':
      return new TreeViewController(view as TreeView, screen)
    case 'form':
      return new FormViewController(view as FormDescriptor, screen)
    case 'list-form':
      return new ListFormViewController(view as ListFormView, screen)
    case 'calendar':
      return new CalendarController(view as CalendarView, screen)
    case 'graph':
      return new GraphController(view as GraphView, screen, {
        openKeyword: (keyword, data, context, warning) => screen.openKeyword(keyword, data, context, warning),
      })
    default: {
      const exhaustive: never = view
      throw new TypeError(`Unsupported board view type: ${JSON.stringify(exhaustive)}`)
    }
  }
}

function userId(options: BoardControllerOptions): number | null | undefined {
  const configured = options.userId
  return typeof configured === 'function' ? configured()
    : configured !== undefined ? configured : options.session.userId
}

function decodeActionParams(
  action: ActionValue,
  boardContext: RpcObject,
  session: BoardSession,
  user: number | null | undefined,
): ActWindowParams & { readonly evaluationContext: RpcObject } {
  const rows = viewRows(action.views)
  const sessionContext: Record<string, unknown> = { ...session.context, _user: user }
  let decoder = new Decoder(sessionContext)
  const decodedContext = decoder.decode(action.pyson_context || '{}')
  const context = {
    ...boardContext,
    ...(isObject(decodedContext) ? decodedContext : {}),
  } as RpcObject
  const evaluationContext: Record<string, unknown> = { ...sessionContext, ...context }
  evaluationContext.context = evaluationContext
  decoder = new Decoder(evaluationContext)
  const tabDomain: unknown[] = []
  if (Array.isArray(action.domains)) {
    for (const element of action.domains) {
      if (Array.isArray(element)) {
        tabDomain.push([element[0], decoder.decode(element[1] as string), element[2]])
      }
    }
  }
  return {
    viewIds: rows.length ? rows.map(([id]) => id)
      : firstId(action.view_id) !== undefined ? [firstId(action.view_id) as ViewId] : [],
    mode: rows.length ? rows.map(([, type]) => type) : undefined,
    context,
    evaluationContext: evaluationContext as RpcObject,
    order: decoder.decode(action.pyson_order as string) as ScreenOptions['order'],
    searchValue: decoder.decode(action.pyson_search_value || '[]') as RpcValue,
    tabDomain: tabDomain as RpcValue,
    contextModel: typeof action.context_model === 'string' ? action.context_model : undefined,
    contextDomain: typeof action.context_domain === 'string' ? action.context_domain : undefined,
    limit: action.limit !== null ? action.limit as number | undefined : undefined,
  }
}

function mutableDomain(domain: Domain): unknown[] {
  return domain as unknown as unknown[]
}

function decodedDomain(value: unknown): Domain {
  if (!Array.isArray(value)) throw new TypeError('Board action domains must decode to arrays')
  return value as Domain
}

// Encoder rounds a Duration to whole days and drops its hours and minutes.
function exactDurations(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(exactDurations)
  if (!(value instanceof Duration)) return value
  const microseconds = Math.round(value.asSeconds() * 1e6)
  const days = Math.floor(microseconds / 86400e6)
  const rest = microseconds - days * 86400e6
  return new TimeDelta(days, Math.floor(rest / 1e6), rest % 1e6)
}

export class BoardActionController {
  readonly name: string
  readonly attributes: BoardActionNode['attributes']
  action?: ActionValue
  screen?: ScreenController
  formWindow?: FormWindowController
  error?: unknown
  domain: Domain = [] as unknown as Domain
  context: RpcObject = {}
  readonly #ready: Promise<void>
  readonly #listeners = new Set<() => void>()
  #unsubscribeScreen?: () => void
  #selectionKey = ''
  #loaded = false
  #refreshing?: Promise<void>

  constructor(
    private readonly board: BoardController,
    node: BoardActionNode,
    private readonly options: BoardControllerOptions,
  ) {
    this.name = node.name
    this.attributes = node.attributes
    this.#ready = this.load([])
  }

  get ready(): Promise<void> { return this.#ready }

  get loaded(): boolean { return this.#loaded }

  get openable(): boolean {
    return Boolean(this.options.commands?.executeAction && this.action?.res_model)
  }

  dependsOn(name: string): boolean {
    const domain = this.action?.pyson_domain
    return typeof domain === 'string' && domain.includes(`_actions.${name}.`)
  }

  async open(): Promise<void> {
    if (!this.action) return
    await this.options.commands?.executeAction?.(
      // The pane domain already resolves the board selection, which a plain action cannot.
      { ...this.action, pyson_domain: new Encoder().encode(exactDurations(this.domain)) } as unknown as RpcValue,
      { model: '', id: 0, ids: [] },
      { ...this.board.context },
    )
  }

  refresh(): Promise<void> {
    this.#refreshing ??= this.#refresh().finally(() => { this.#refreshing = undefined })
    return this.#refreshing
  }

  async #refresh(): Promise<void> {
    try {
      if (this.#loaded) {
        const failed = this.error !== undefined
        // A retry must not show the records of a filter that no longer matches the selection.
        if (failed) this.#applyDomain(this.board.actions)
        // Searching replaces the records and would drop the unsaved edits.
        if (failed || !this.screen?.modified) await this.display()
        return
      }
      if (this.error === undefined) {
        await this.#ready
        return
      }
      this.#unsubscribeScreen?.()
      this.screen?.dispose()
      this.screen = undefined
      this.error = undefined
      this.#changed()
      await this.load(this.board.actions)
    } catch {
      // The pane keeps and shows its own error.
    }
  }

  get title(): string {
    return typeof this.attributes.string === 'string' && this.attributes.string
      ? this.attributes.string
      : this.action?.name ?? this.name
  }

  get active(): { readonly active_id: number | null; readonly active_ids: readonly number[] } {
    const screen = this.screen
    const record = screen?.currentRecord
    if (screen && record) {
      return {
        active_id: record.id,
        active_ids: screen.selectedRecords.map(selected => selected.id),
      }
    }
    return { active_id: null, active_ids: [] }
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
    this.board.changed()
  }

  dispose(): void {
    this.#unsubscribeScreen?.()
    this.#listeners.clear()
  }

  private async load(actions: readonly BoardActionController[]): Promise<void> {
    try {
      const actWindow = new Model('ir.action.act_window', this.options.session)
      const action = await actWindow.execute<ActionValue>('get', [this.name], {})
      this.action = action
      if (typeof action.res_model === 'string' && action.res_model) {
        await this.options.modelAccess?.load?.(action.res_model)
      }
      const params = decodeActionParams(action, this.board.context, this.options.session, userId(this.options))
      this.context = params.evaluationContext
      this.updateDomain(actions)
      const model = new Model(action.res_model ?? '', this.options.session)
      const group = new Group(model, {
        context: params.context,
        ...(this.options.modelAccess ? { modelAccess: this.options.modelAccess } : {}),
      })
      const screen = new ScreenController(group, {
        mode: params.mode,
        viewIds: params.viewIds,
        domain: this.domain,
        order: params.order,
        tabDomain: params.tabDomain,
        searchValue: params.searchValue,
        viewport: this.options.viewport,
        createView: this.options.createView ?? createBoardScreenView,
        rowActivate: this.options.rowActivate ?? (current => this.activateRow(current)),
        commands: this.options.commands,
        recordModified: () => this.board.recordMessage(),
        search: {
          parserOptions: {
            ...(this.options.formPorts?.locale ? { locale: this.options.formPorts.locale } : {}),
            localeDateFormat: () => localeDateFormat(this.options.session.locale),
          },
          domain: this.domain,
          initialDomain: params.searchValue as Domain | undefined,
          contextDomain: params.contextDomain,
          contextModel: params.contextModel,
          tabs: searchTabs(params.tabDomain),
          limit: params.limit,
          order: params.order,
        },
      })
      this.screen = screen
      this.watchScreen(screen)
      this.#selectionKey = this.selectionKey(screen)
      this.#changed()
      await screen.switchView()
      await screen.search()
      this.#loaded = true
      this.#changed()
    } catch (error) {
      this.error = error
      this.#changed()
      throw error
    }
  }

  private watchScreen(screen: ScreenController): void {
    this.#unsubscribeScreen?.()
    this.#unsubscribeScreen = screen.subscribe(() => {
      const key = this.selectionKey(screen)
      this.#changed()
      if (key !== this.#selectionKey) {
        this.#selectionKey = key
        this.board.recordMessage()
      }
    })
  }

  private selectionKey(screen: ScreenController): string {
    return JSON.stringify([
      screen.currentRecord?.id ?? null,
      screen.selectedRecords.map(record => record.id),
    ])
  }

  async activateRow(screen = this.screen): Promise<void> {
    if (!screen?.currentRecord) return
    const record = screen.currentRecord
    if (screen.currentView?.type === 'tree' && Number(screen.currentView.attributes.keyword_open) === 1) {
      const ids = screen.selectedRecords.map(selected => selected.id)
      await this.options.commands?.openKeyword?.(
        'tree_open',
        { model: screen.model.name, id: record.id, ids },
        { ...screen.group._context },
      )
      return
    }
    if (this.formWindow && !this.formWindow.destroyed) return
    const controller = new FormWindowController(screen, undefined, {
      title: this.title,
      saveBeforeClose: true,
      onDestroy: () => {
        if (this.formWindow === controller) {
          this.formWindow = undefined
          this.#changed()
        }
      },
    })
    this.formWindow = controller
    this.#changed()
  }

  async display(): Promise<void> {
    if (!this.screen) return
    try {
      await this.screen.search({ text: this.screen.page.text })
    } catch (error) {
      this.error = error
      this.#changed()
      throw error
    }
    if (this.#loaded && this.error !== undefined) {
      this.error = undefined
      this.#changed()
    }
  }

  recordMessage(): void {
    this.board.activeChanged(this)
  }

  propagate(actions: readonly BoardActionController[]): void {
    try {
      this.updateDomain(actions)
    } catch (error) {
      // A broken filter must not abort the interaction in the pane that changed.
      this.error = error
      this.#changed()
    }
  }

  updateDomain(actions: readonly BoardActionController[]): void {
    if (!this.#applyDomain(actions)) return
    this.#changed()
    if (this.screen) void this.display().catch(() => undefined)
  }

  #applyDomain(actions: readonly BoardActionController[]): boolean {
    const domainContext: Record<string, unknown> = { ...this.context }
    domainContext._actions = Object.fromEntries(actions.map(action => [action.name, action.active]))
    const decoder = new Decoder(domainContext)
    const source = this.action?.pyson_domain === undefined ? '[]' : this.action.pyson_domain
    const newDomain = decodedDomain(decoder.decode(source as string))
    if (compareArrays(this.domain as unknown as readonly unknown[], newDomain as unknown as readonly unknown[])) return false
    mutableDomain(this.domain).splice(0, mutableDomain(this.domain).length, ...mutableDomain(newDomain))
    return true
  }
}

export class BoardController {
  readonly view: BoardView
  readonly context: RpcObject
  readonly actions: BoardActionController[] = []
  readonly ready: Promise<void>
  readonly #listeners = new Set<() => void>()
  readonly #actionNodes = new Map<BoardActionNode, BoardActionController>()

  constructor(
    definition: BoardViewDefinition | string,
    context: RpcObject = {},
    private readonly options: BoardControllerOptions,
  ) {
    this.context = { ...context }
    this.view = parseBoard(typeof definition === 'string' ? { arch: definition } : definition)
    for (const node of boardActionNodes(this.view)) {
      const action = new BoardActionController(this, node, options)
      this.actions.push(action)
      this.#actionNodes.set(node, action)
    }
    // A failing pane reports its own error instead of failing the whole board.
    this.ready = Promise.allSettled(this.actions.map(action => action.ready)).then(() => undefined)
  }

  actionFor(node: BoardActionNode): BoardActionController | undefined {
    return this.#actionNodes.get(node)
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  changed(): void {
    for (const listener of this.#listeners) listener()
  }

  dispose(): void {
    for (const action of this.actions) action.dispose()
    this.#listeners.clear()
  }

  /** Panes whose selection filters another pane. */
  get scopes(): readonly BoardActionController[] {
    return this.actions.filter(source => this.actions.some(
      target => target !== source && target.dependsOn(source.name),
    ))
  }

  async reload(): Promise<void> {
    await Promise.all(this.actions.map(action => action.refresh()))
    this.changed()
  }

  activeChanged(eventAction: BoardActionController): void {
    for (const action of this.actions) {
      if (action !== eventAction) action.propagate(this.actions)
    }
  }

  recordMessage(): void {
    for (const action of this.actions) action.propagate(this.actions)
  }
}

export function boardNodeKey(node: BoardNode): string {
  return `${node.type}:${node.type === 'action' ? node.name : ''}:${String(node.attributes.name ?? '')}`
}
