/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/sao.js URL codec and sao/src/screen.js get_url.
import type { Domain } from '../domain'
import { parseRpc, stringifyRpc } from '../protocol/codec'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { ViewId, ViewType } from '../views/schema'

export interface WorkspaceTabAttributes {
  model?: string
  res_id?: number | readonly number[]
  domain?: Domain
  context_domain?: string
  view_ids?: readonly ViewId[]
  mode?: readonly ViewType[]
  context?: RpcObject
  context_model?: string
  search_value?: RpcValue
  tab_domain?: RpcValue
  name?: string
  limit?: number | null
  readonly [key: string]: unknown
}

export interface ModelDeepLink {
  readonly type: 'model'
  readonly model: string
  readonly resId?: number
  readonly attributes: WorkspaceTabAttributes
}

export interface WizardDeepLink {
  readonly type: 'wizard'
  readonly action: string
  readonly data: RpcValue
  readonly directPrint: RpcValue
  readonly name: RpcValue
  readonly window: RpcValue
  readonly context: RpcValue
}

export interface ReportDeepLink {
  readonly type: 'report'
  readonly name: string
  readonly data: RpcValue
  readonly directPrint: RpcValue
  readonly context: RpcValue
}

export interface UrlDeepLink {
  readonly type: 'url'
  readonly url: string
}

export type WorkspaceDeepLink = ModelDeepLink | WizardDeepLink | ReportDeepLink | UrlDeepLink

export interface WorkspaceHash {
  readonly database: string
  readonly path: string
}

function rpc(json: string): RpcValue {
  return parseRpc(json)
}

function decodePart(part: string): string {
  return decodeURIComponent(part)
}

export function workspaceHash(database: string, path = ''): string {
  return `#${encodeURIComponent(database)}${path ? `/${path}` : ''}`
}

export function splitWorkspaceHash(hash: string): WorkspaceHash | null {
  const raw = hash.replace(/^#!?/, '')
  if (!raw) return null
  const slash = raw.indexOf('/')
  const encodedDatabase = slash < 0 ? raw : raw.slice(0, slash)
  try {
    const database = decodeURIComponent(encodedDatabase)
    if (!database) return null
    return { database, path: slash < 0 ? '' : raw.slice(slash + 1) }
  } catch {
    return null
  }
}

function paramsFrom(path: string): [path: string, Record<string, string>] {
  const separator = path.indexOf(';')
  if (separator < 0) return [path, {}]
  const params: Record<string, string> = {}
  for (const part of path.slice(separator + 1).split('&')) {
    if (!part) continue
    const [key = '', value = ''] = part.split('=', 2).map(decodePart)
    params[key] = value
  }
  return [path.slice(0, separator), params]
}

function jsonParam(params: Record<string, string>, name: string, fallback: string): RpcValue {
  return rpc(params[name] ?? fallback)
}

export function decodeLegacyPath(url: string): WorkspaceDeepLink | null {
  const [rawPath, params] = paramsFrom(url)
  const path = rawPath.split('/').filter((part, index) => index > 0 || part)
  const type = path.shift()
  try {
    switch (type) {
      case 'model': {
        const model = path.shift()
        if (!model) return null
        const attributes: WorkspaceTabAttributes = {
          model,
          view_ids: jsonParam(params, 'views', '[]') as readonly ViewId[],
          search_value: jsonParam(params, 'search_value', '[]'),
          domain: jsonParam(params, 'domain', '[]') as Domain,
          context_domain: params.context_domain,
          context: jsonParam(params, 'context', '{}') as RpcObject,
          context_model: params.context_model,
          tab_domain: jsonParam(params, 'tab_domain', '[]'),
        }
        if (params.limit !== undefined) {
          const limit = jsonParam(params, 'limit', 'null')
          if (limit !== null && typeof limit !== 'number') return null
          attributes.limit = limit
        }
        if (params.name) {
          const name = jsonParam(params, 'name', '""')
          if (typeof name !== 'string') return null
          attributes.name = name
        }
        const id = path.shift()
        let resId: number | undefined
        if (id) {
          resId = Number(id)
          if (!Number.isFinite(resId)) return null
          attributes.res_id = resId
          attributes.mode = ['form', 'tree']
        }
        return { type: 'model', model, resId, attributes }
      }
      case 'wizard': {
        const action = path[0]
        if (!action) return null
        return {
          type: 'wizard', action,
          data: jsonParam(params, 'data', '{}'),
          directPrint: jsonParam(params, 'direct_print', 'false'),
          name: jsonParam(params, 'name', '""'),
          window: jsonParam(params, 'window', 'false'),
          context: jsonParam(params, 'context', '{}'),
        }
      }
      case 'report': {
        const name = path[0]
        if (!name) return null
        return {
          type: 'report', name,
          data: jsonParam(params, 'data', '{}'),
          directPrint: jsonParam(params, 'direct_print', 'false'),
          context: jsonParam(params, 'context', '{}'),
        }
      }
      case 'url': {
        const target = jsonParam(params, 'url', 'false')
        return typeof target === 'string' && target ? { type: 'url', url: target } : null
      }
      default:
        return null
    }
  } catch {
    return null
  }
}

export function decodeWorkspaceHash(hash: string): WorkspaceDeepLink | null {
  const split = splitWorkspaceHash(hash)
  if (!split?.path) return null
  return decodeLegacyPath(split.path)
}

function empty(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0
  if (value !== null && typeof value === 'object') return Object.keys(value).length === 0
  return value === undefined || value === null
}

function dump(value: RpcValue): string {
  return stringifyRpc(value)
}

export interface ModelRouteState {
  readonly model: string
  domain?: Domain
  readonly contextDomain?: string
  context?: RpcObject
  readonly contextModel?: string
  name?: string
  readonly viewIds?: readonly ViewId[]
  readonly viewType?: ViewType
  readonly recordId?: number | null
  readonly tabDomain?: RpcValue
  readonly searchValue?: RpcValue
}

export function encodeModelPath(state: ModelRouteState): string {
  const query: [string, string][] = []
  if (!empty(state.domain)) query.push(['domain', dump(state.domain as RpcValue)])
  if (!empty(state.contextDomain)) query.push(['context_domain', String(state.contextDomain)])
  if (!empty(state.context)) query.push(['context', dump(state.context as RpcValue)])
  if (state.contextModel) query.push(['context_model', state.contextModel])
  if (state.name) query.push(['name', dump(state.name)])

  const path = ['model', state.model]
  if (state.viewType && state.viewType !== 'form') {
    if (!empty(state.tabDomain)) query.push(['tab_domain', dump(state.tabDomain as RpcValue)])
    if (!empty(state.searchValue)) query.push(['search_value', dump(state.searchValue as RpcValue)])
  } else if (state.recordId !== null && state.recordId !== undefined && state.recordId > -1) {
    path.push(String(state.recordId))
  }
  if (!empty(state.viewIds)) query.push(['views', dump(state.viewIds as RpcValue)])

  const queryString = query.map(entry => entry.map(encodeURIComponent).join('=')).join('&')
  return `${path.join('/')}${queryString ? `;${queryString}` : ''}`
}

export function rotateViewIds(viewIds: readonly ViewId[], current: ViewId): readonly ViewId[] {
  const index = viewIds.indexOf(current)
  return index < 0 ? viewIds : [...viewIds.slice(index), ...viewIds.slice(0, index)]
}
