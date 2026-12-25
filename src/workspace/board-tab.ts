/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/tab.js (Sao.Tab.Board).
import { Model } from '../data'
import { compareArrays } from '../domain'
import type { RpcObject } from '../protocol/codec'
import type { ModelName } from '../services/metadata'
import { BoardController } from '../views/board/controller'
import type { BoardControllerOptions } from '../views/board/controller'
import type { ViewId } from '../views/schema'
import { FormWorkspaceTab, WorkspaceTab } from './tabs'
import type { WorkspaceCommandId, WorkspaceTabState } from './tabs'
import { createFormWorkspaceTab } from './screen-tab'
import type { CreateFormWorkspaceTabOptions } from './screen-tab'
import type { WorkspaceTabAttributes } from './route'

export interface CreateBoardWorkspaceTabOptions extends BoardControllerOptions {
  readonly modelName?: Pick<ModelName, 'get'>
}

interface UiViewDefinition {
  readonly arch?: unknown
  readonly view_id?: ViewId
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
}

export class BoardWorkspaceTab extends WorkspaceTab {
  readonly model?: string
  readonly viewId: ViewId
  readonly context: RpcObject
  board: BoardController | null = null
  readonly ready: Promise<BoardController>
  private readonly compareContext: unknown

  constructor(
    attributes: WorkspaceTabAttributes,
    private readonly options: CreateBoardWorkspaceTabOptions,
  ) {
    super(attributes)
    this.model = typeof attributes.model === 'string' ? attributes.model : undefined
    this.viewId = Array.isArray(attributes.view_ids) && attributes.view_ids.length
      ? attributes.view_ids[0]
      : null
    this.context = { ...(attributes.context ?? {}) }
    this.compareContext = attributes.context
    this.setName(attributes.name || (this.model && this.options.modelName?.get(this.model)) || this.model || '')
    this.ready = this.load()
  }

  private async load(): Promise<BoardController> {
    const uiView = new Model('ir.ui.view', this.options.session)
    const definition = await uiView.execute<UiViewDefinition>('view_get', [this.viewId], this.context)
    if (typeof definition.arch !== 'string') throw new TypeError('Board views must return an XML architecture')
    const board = new BoardController({
      arch: definition.arch,
      view_id: definition.view_id ?? this.viewId,
    }, this.context, this.options)
    this.board = board
    this.changed()
    await board.ready
    this.changed()
    return board
  }

  override compare(attributes: WorkspaceTabAttributes): boolean {
    if (!attributes) return false
    return this.model === attributes.model
      && compareArrays(
        [...(this.attributes.view_ids ?? [])],
        [...(attributes.view_ids ?? [])],
      )
      && sameJson(this.compareContext, attributes.context)
  }

  override get state(): WorkspaceTabState {
    const commands = Object.fromEntries([
      'switch_', 'previous', 'next', 'search', 'new_', 'save', 'copy', 'delete_', 'logs', 'revision',
      'attach', 'note', 'chat', 'action', 'relate', 'print', 'email', 'export', 'import',
    ].map(id => [id, false])) as WorkspaceTabState['commands']
    return { commands: { ...commands, reload: true, close: true } }
  }

  override async runCommand(id: WorkspaceCommandId): Promise<void> {
    if (id === 'reload') await this.reload()
  }

  async reload(): Promise<void> {
    await this.board?.reload()
    this.changed()
  }

  recordMessage(): void {
    this.board?.recordMessage()
    this.changed()
  }

  refreshResources(): void {}
  updateResources(): void {}

  override dispose(): void {
    this.board?.dispose()
    super.dispose()
  }
}

export async function createBoardWorkspaceTab(
  attributes: WorkspaceTabAttributes,
  options: CreateBoardWorkspaceTabOptions,
): Promise<BoardWorkspaceTab> {
  const tab = new BoardWorkspaceTab(attributes, options)
  await tab.ready
  return tab
}

export type CreateWorkspaceTabOptions = Omit<CreateFormWorkspaceTabOptions, 'session' | 'modelAccess'> & CreateBoardWorkspaceTabOptions

export function createWorkspaceTab(
  attributes: WorkspaceTabAttributes,
  options: CreateWorkspaceTabOptions,
): Promise<BoardWorkspaceTab | FormWorkspaceTab> {
  if (attributes.model) return createFormWorkspaceTab(attributes, options)
  return createBoardWorkspaceTab(attributes, options)
}
