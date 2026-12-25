/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Menu, favorites and global-search behavior ported from Tryton's sao/src/sao.js.
import { ActionDispatcher } from '../actions/action'
import type { ActionValue } from '../actions/action'
import { Decoder } from '../domain/pyson'
import type { Domain } from '../domain'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { WorkspaceTabAttributes } from '../workspace/route'

export interface ShellSession {
  readonly context: RpcObject
  readonly userId?: number | null
  call(request: {
    method: string
    params?: readonly RpcValue[]
    context?: RpcObject
    processException?: boolean
  }): Promise<RpcValue>
}

export interface UserPreferences {
  readonly status_bar?: unknown
  readonly avatar_url?: unknown
  readonly avatar_badge_url?: unknown
  readonly pyson_menu?: unknown
  readonly actions?: unknown
  readonly language?: unknown
  readonly language_direction?: unknown
  readonly locale?: unknown
  readonly [key: string]: unknown
}

export interface MenuEntry {
  readonly id: number
  readonly name: string
  readonly icon: string | null
  readonly favorite: boolean | null
  readonly children: MenuEntry[]
}

export interface FavoriteEntry {
  readonly id: number
  readonly name: string
  readonly icon: string | null
}

export interface GlobalSearchEntry {
  readonly model: string
  readonly modelName: string
  readonly recordId: number
  readonly recordName: string
  readonly icon: string | null
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function id(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

function ids(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((item): item is number => id(item) !== null) : []
}

function rows(value: RpcValue): Record<string, unknown>[] {
  return Array.isArray(value) ? value.flatMap(row => object(row) ? [object(row)!] : []) : []
}

export async function getPreferences(session: ShellSession): Promise<UserPreferences> {
  const value = await session.call({
    method: 'model.res.user.get_preferences',
    params: [false],
  })
  const preferences = object(value)
  if (!preferences) throw new TypeError('User preferences must be an object')
  return preferences as UserPreferences
}

export function startupActionIds(preferences: UserPreferences): readonly number[] {
  return ids(preferences.actions)
}

export async function menuTabAttributes(
  session: ShellSession,
  preferences: UserPreferences,
): Promise<WorkspaceTabAttributes> {
  if (typeof preferences.pyson_menu !== 'string' || !preferences.pyson_menu) {
    throw new TypeError('User preferences do not define a menu action')
  }
  const action = new Decoder().decode(preferences.pyson_menu)
  if (!object(action)) throw new TypeError('The menu action must decode to an object')
  let attributes: WorkspaceTabAttributes | undefined
  const dispatcher = new ActionDispatcher(session, {
    openTab: params => { attributes = params },
  })
  await dispatcher.execAction(action as ActionValue, {}, {})
  if (!attributes?.model) throw new TypeError('The menu action did not open a model')
  return attributes
}

async function readMenuRows(
  session: ShellSession,
  model: string,
  recordIds: readonly number[],
  fields: readonly string[],
  context: RpcObject,
): Promise<Map<number, Record<string, unknown>>> {
  if (!recordIds.length) return new Map()
  const result = await session.call({
    method: `model.${model}.read`,
    params: [[...recordIds], [...fields]],
    context,
  })
  return new Map(rows(result).flatMap(row => {
    const rowId = id(row.id)
    return rowId === null ? [] : [[rowId, row] as const]
  }))
}

async function buildEntries(
  session: ShellSession,
  model: string,
  sourceRows: readonly Record<string, unknown>[],
  fields: readonly string[],
  context: RpcObject,
  seen: ReadonlySet<number>,
): Promise<MenuEntry[]> {
  const childIds = [...new Set(sourceRows.flatMap(row => ids(row.childs)))]
    .filter(child => !seen.has(child))
  const children = await readMenuRows(session, model, childIds, fields, context)
  const nextSeen = new Set([...seen, ...childIds])
  const entries: MenuEntry[] = []
  for (const row of sourceRows) {
    const rowId = id(row.id)
    if (rowId === null) continue
    const childRows = ids(row.childs)
      .flatMap(child => {
        const childRow = children.get(child)
        return childRow && !seen.has(child) ? [childRow] : []
      })
    entries.push({
      id: rowId,
      name: text(row.name) || text(row.rec_name) || String(rowId),
      icon: text(row.icon) || null,
      favorite: row.favorite === null ? null : Boolean(row.favorite),
      children: childRows.length
        ? await buildEntries(session, model, childRows, fields, context, nextSeen)
        : [],
    })
  }
  return entries
}

export async function loadMenuEntries(
  session: ShellSession,
  attributes: WorkspaceTabAttributes,
): Promise<{ model: string; context: RpcObject; entries: MenuEntry[] }> {
  const model = attributes.model
  if (!model) throw new TypeError('The menu action did not open a model')
  const context = { ...(object(attributes.context) ?? {}) } as RpcObject
  const fields = ['name', 'icon', 'favorite', 'childs']
  const result = await session.call({
    method: `model.${model}.search_read`,
    params: [
      (attributes.domain ?? []) as RpcValue,
      null,
      null,
      (attributes.order ?? null) as RpcValue,
      fields,
    ],
    context,
  })
  const rootRows = rows(result).filter(row => id(row.id) !== null)
  const seen = new Set(rootRows.map(row => id(row.id)!))
  return {
    model,
    context,
    entries: await buildEntries(session, model, rootRows, fields, context, seen),
  }
}

export function flattenMenuEntries(
  entries: readonly MenuEntry[],
  expanded: ReadonlySet<number>,
): readonly { entry: MenuEntry; depth: number }[] {
  const flattened: { entry: MenuEntry; depth: number }[] = []
  const visit = (items: readonly MenuEntry[], depth: number) => {
    for (const entry of items) {
      flattened.push({ entry, depth })
      if (entry.children.length && expanded.has(entry.id)) visit(entry.children, depth + 1)
    }
  }
  visit(entries, 0)
  return flattened
}

export function findMenuEntry(entries: readonly MenuEntry[], id: number): MenuEntry | undefined {
  for (const entry of entries) {
    if (entry.id === id) return entry
    const child = findMenuEntry(entry.children, id)
    if (child) return child
  }
  return undefined
}

export function replaceMenuEntry(
  entries: readonly MenuEntry[],
  replacement: MenuEntry,
): MenuEntry[] {
  return entries.map(entry => entry.id === replacement.id
    ? replacement
    : { ...entry, children: replaceMenuEntry(entry.children, replacement) })
}

export async function getFavorites(session: ShellSession, menuModel: string): Promise<FavoriteEntry[]> {
  const result = await session.call({
    method: `model.${menuModel}.favorite.get`,
    params: [],
  })
  if (!Array.isArray(result)) return []
  return result.flatMap(item => {
    if (!Array.isArray(item)) return []
    const favoriteId = id(item[0])
    return favoriteId === null ? [] : [{
      id: favoriteId,
      name: text(item[1]),
      icon: text(item[2]) || null,
    }]
  })
}

export async function setFavorite(
  session: ShellSession,
  menuModel: string,
  menuId: number,
  favorite: boolean,
): Promise<void> {
  await session.call({
    method: `model.${menuModel}.favorite.${favorite ? 'set' : 'unset'}`,
    params: [menuId],
  })
}

export async function globalSearch(
  session: ShellSession,
  text: string,
  menuModel: string,
  context: RpcObject,
  limit = 1000,
): Promise<GlobalSearchEntry[]> {
  if (!text.trim()) return []
  const result = await session.call({
    method: 'model.ir.model.global_search',
    params: [text, limit, menuModel],
    context,
    processException: false,
  })
  if (!Array.isArray(result)) return []
  return result.flatMap(item => {
    if (!Array.isArray(item)) return []
    const recordId = id(item[3])
    return recordId === null ? [] : [{
      model: text0(item[1]),
      modelName: text0(item[2]),
      recordId,
      recordName: text0(item[4]),
      icon: text0(item[5]) || null,
    }]
  })
}

function text0(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function globalSearchTabAttributes(
  entry: GlobalSearchEntry,
  context: RpcObject,
): WorkspaceTabAttributes {
  return {
    model: entry.model,
    res_id: entry.recordId,
    mode: ['form', 'tree'],
    name: entry.modelName,
    context: { ...context },
  }
}

export function menuKeywordData(menuModel: string, recordId: number): RpcObject {
  return { model: menuModel, id: recordId } as RpcObject
}

export function menuRootDomain(attributes: WorkspaceTabAttributes): Domain {
  return (attributes.domain ?? []) as Domain
}
