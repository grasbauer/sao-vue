/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/screen.js (Sao.Screen tree state).
import { Model } from '@sao-vue/sdk'
import type { DataRecord, Group } from '@sao-vue/sdk'
import type { Domain } from '@sao-vue/sdk'
import { stringifyRpc } from '@sao-vue/sdk'
import type { RpcValue } from '@sao-vue/sdk'
import type { ViewDescriptor } from '../views/schema'
import type { IdPath, ScreenViewState } from './view'

const method = 'model.ir.ui.view_tree_state.get'
const childrenField = (view: ViewDescriptor) => view.type === 'tree' ? view.childrenField : null
const persistent = (view: ViewDescriptor) => Boolean(parseInt(String(view.attributes.tree_state), 10))

function decodePaths(json: string): readonly IdPath[] {
  const value: unknown = JSON.parse(json)
  if (!Array.isArray(value) || !value.every(path =>
    Array.isArray(path) && path.every(id => Number.isInteger(id)))) {
    throw new TypeError('Invalid screen tree paths')
  }
  return value
}

export interface ScreenStatePorts {
  invalidateCache?(method: string): void
  loadError?(error: unknown): void
}

export class ScreenTreeState {
  readonly #states = new Map<string, ScreenViewState>()
  readonly #restored = new Set<ViewDescriptor>()
  readonly #model: Model

  constructor(private group: Group, private domain: Domain, private readonly ports?: ScreenStatePorts) {
    this.#model = new Model('ir.ui.view_tree_state', group.model.session)
  }

  #args(view: ViewDescriptor) {
    const parentId = this.group.parent?.id
    const domain = parentId !== undefined
      ? [...this.domain, [this.group.excludeField, '=', parentId]]
      : this.domain
    return [this.group.model.name, stringifyRpc(domain as RpcValue), childrenField(view)] as const
  }

  setGroup(group: Group): void {
    this.group = group
    this.reset()
  }

  setDomain(domain: Domain): void {
    this.domain = domain
    this.reset()
  }

  reset(view?: ViewDescriptor): void {
    if (view) this.#restored.delete(view)
    else this.#restored.clear()
  }

  remember(view: ViewDescriptor, state: ScreenViewState): void {
    this.#states.set(JSON.stringify(this.#args(view)), state)
  }

  async save(view: ViewDescriptor, state: ScreenViewState): Promise<void> {
    if (!persistent(view) || (this.group.parent && this.group.parent.id < 0)) return
    await this.#model.execute('set', [
      ...this.#args(view), JSON.stringify(state.expanded), JSON.stringify(state.selected),
    ], {})
    this.ports?.invalidateCache?.(method)
  }

  async restore(view: ViewDescriptor): Promise<ScreenViewState | undefined> {
    if (view.type !== 'tree' && view.type !== 'form' && view.type !== 'list-form') return
    if (this.#restored.has(view) || (view.type === 'form' && this.#restored.size)) return
    if (this.group.parent && this.group.parent.id < 0) return
    const args = this.#args(view)
    const key = JSON.stringify(args)
    this.#restored.add(view)
    let state = this.#states.get(key)
    if (!state && persistent(view)) {
      try {
        const [expanded, selected] = await this.#model.execute<readonly [string, string]>('get', args, {})
        state = { expanded: decodePaths(expanded), selected: decodePaths(selected) }
        this.#states.set(key, state)
      } catch (error) {
        this.ports?.loadError?.(error)
        return
      }
    }
    return state
  }

  async resolve(path: IdPath, children: string | null): Promise<DataRecord | null> {
    let group: Group | undefined = this.group
    let record: DataRecord | null = null
    for (const [index, id] of path.entries()) {
      const found: DataRecord | undefined = group?.get(id)
      if (!found) break
      record = found
      if (children && index < path.length - 1) group = await record.childrenGroup(children)
    }
    return record
  }
}
