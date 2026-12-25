/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Composition root for Sao.Tab.Form using the ported Screen controller and view controllers.
import { localeDateFormat } from '../core/values/temporal-format'
import { Group, Model } from '../data'
import type { DataSession } from '../data'
import type { Domain } from '../domain'
import type { RpcObject, RpcValue } from '../protocol/codec'
import { ChatChannelClient, RecordChatController } from '../features/chat/controller'
import type { ChatBus } from '../features/chat/controller'
import { ScreenController } from '../screens/controller'
import type { ScreenCommandPorts, ScreenOptions } from '../screens/controller'
import type { ScreenView, ScreenViewDefinition } from '../screens/view'
import type { ModelAccessProvider, ModelChat, ModelName } from '../services/metadata'
import type { ModelHistory } from '../services/metadata'
import { CalendarController } from '../views/calendar/controller'
import { FormViewController } from '../views/form/controller'
import type { FormActionPorts, FormDescriptor } from '../views/form/state'
import { GraphController } from '../views/graph/controller'
import { ListFormViewController } from '../views/list-form/controller'
import { TreeViewController } from '../views/tree/controller'
import type { TreeColumnPorts } from '../views/tree/columns'
import type { CalendarView, GraphView, ListFormView, TreeView, ViewDescriptor, ViewId, ViewType } from '../views/schema'
import { isWorkspaceListView } from './persistence'
import { FormWorkspaceTab } from './tabs'
import type { FormTabPorts, WorkspaceScreenLike } from './tabs'
import type { WorkspaceTabAttributes } from './route'

type TreeOpenRecordParams = Parameters<NonNullable<TreeColumnPorts['openRecord']>>[0]

export function treeOpenRecordTabAttributes(params: TreeOpenRecordParams): WorkspaceTabAttributes {
  const viewIds = (params.viewIds ?? []).flatMap(value => {
    if (!value) return []
    const id = Number(value)
    return [Number.isFinite(id) ? id : null] as ViewId[]
  })
  const rawId = params.resId
  const resId = typeof rawId === 'number' ? rawId : typeof rawId === 'string' ? Number(rawId) : NaN
  const context = params.context
  return {
    ...(params.model ? { model: params.model } : {}),
    ...(Number.isFinite(resId) ? { res_id: resId } : {}),
    ...(params.name ? { name: params.name } : {}),
    ...(context !== null && typeof context === 'object' && !Array.isArray(context)
      ? { context: context as RpcObject }
      : {}),
    ...(params.mode ? { mode: params.mode as readonly ViewType[] } : {}),
    ...(viewIds.length ? { view_ids: viewIds } : {}),
  }
}

export interface CreateFormWorkspaceTabOptions {
  readonly session: DataSession
  readonly restoring?: boolean
  readonly modelAccess?: ModelAccessProvider
  readonly modelChat?: Pick<ModelChat, 'hasOwn'>
  readonly modelHistory?: Pick<ModelHistory, 'includes'>
  readonly modelName?: Pick<ModelName, 'get'>
  readonly chatBus?: ChatBus
  readonly login?: string | (() => string | undefined)
  readonly ports?: FormTabPorts
  readonly commands?: ScreenCommandPorts
  readonly formPorts?: FormActionPorts
  readonly viewport?: () => readonly [width: number, height: number] | undefined
  readonly createView?: (view: ViewDescriptor, screen: ScreenController) => ScreenView
}

export function createScreenView(
  view: ViewDescriptor,
  screen: ScreenController,
  formPorts: FormActionPorts = {},
): ScreenView {
  switch (view.type) {
    case 'tree':
      return new TreeViewController(view as TreeView, screen, {
        ...(formPorts.openRecord ? { openRecord: formPorts.openRecord } : {}),
      })
    case 'form':
      return new FormViewController(view as FormDescriptor, screen, formPorts)
    case 'graph':
      return new GraphController(view as GraphView, screen, {
        openKeyword: (keyword, data, context, warning) => screen.openKeyword(keyword, data, context, warning),
      })
    case 'calendar':
      return new CalendarController(view as CalendarView, screen)
    case 'list-form':
      return new ListFormViewController(view as ListFormView, screen, formPorts)
    default: {
      const exhaustive: never = view
      throw new TypeError(`Unsupported view type: ${JSON.stringify(exhaustive)}`)
    }
  }
}

function searchTabs(value: RpcValue | undefined) {
  if (!Array.isArray(value)) return []
  return value.flatMap(entry => {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') return []
    return [{ label: entry[0], domain: (entry[1] ?? []) as Domain, count: entry[2] !== false }]
  })
}

export function screenOptionsFor(attributes: WorkspaceTabAttributes, options: CreateFormWorkspaceTabOptions): ScreenOptions {
  const domain = (attributes.domain ?? []) as Domain
  return {
    mode: attributes.mode as readonly ViewType[] | undefined,
    viewIds: attributes.view_ids,
    viewsPreload: attributes.views_preload as Readonly<Partial<Record<string, ScreenViewDefinition>>> | undefined,
    domain,
    readonly: Boolean(attributes.readonly),
    excludeField: typeof attributes.exclude_field === 'string' ? attributes.exclude_field : undefined,
    order: attributes.order as ScreenOptions['order'],
    tabDomain: attributes.tab_domain,
    searchValue: attributes.search_value,
    viewport: options.viewport,
    createView: options.createView ?? ((view, screen) => createScreenView(view, screen, options.formPorts)),
    commands: options.commands,
    search: {
      parserOptions: {
        ...(options.formPorts?.locale ? { locale: options.formPorts.locale } : {}),
        localeDateFormat: () => localeDateFormat(options.session.locale),
      },
      domain,
      initialDomain: attributes.search_value as Domain | undefined,
      contextDomain: attributes.context_domain,
      contextModel: attributes.context_model,
      tabs: searchTabs(attributes.tab_domain),
      limit: attributes.limit === undefined ? undefined : attributes.limit,
      order: attributes.order as ScreenOptions['order'],
    },
  }
}

export async function createFormWorkspaceTab(
  input: WorkspaceTabAttributes,
  options: CreateFormWorkspaceTabOptions,
): Promise<FormWorkspaceTab> {
  const modelName = input.model
  if (!modelName) throw new TypeError('Workspace form tabs require a model')
  const attributes = { ...input, model: modelName }
  if (attributes.res_id) delete attributes.tab_domain
  if (!attributes.name) attributes.name = options.modelName?.get(attributes.model) || attributes.model
  const model = new Model(attributes.model, options.session)
  const group = new Group(model, {
    context: attributes.context ?? {},
    ...(options.modelAccess ? { modelAccess: options.modelAccess } : {}),
  })
  const screen = new ScreenController(group, screenOptionsFor(attributes, options))
  const modelAccess = options.ports?.modelAccess ?? options.modelAccess
  const modelChat = options.ports?.modelChat ?? options.modelChat
  const modelHistory = options.ports?.modelHistory ?? options.modelHistory
  if (modelChat && 'loadNames' in modelChat && typeof modelChat.loadNames === 'function') {
    await modelChat.loadNames()
  }
  const contextLogin = options.session.context.login
  const configuredLogin = options.login ?? (typeof contextLogin === 'string' ? contextLogin : undefined)
  const currentLogin = typeof configuredLogin === 'function' ? configuredLogin : () => configuredLogin
  const chatClient = new ChatChannelClient(options.session, currentLogin)
  const createChat = options.ports?.createChat ?? (
    (reference: string) => new RecordChatController(reference, chatClient, options.chatBus)
  )
  const tabPorts: FormTabPorts = {
    ...options.ports,
    ...(modelAccess ? { modelAccess } : {}),
    ...(modelChat ? { modelChat } : {}),
    ...(modelHistory ? { modelHistory } : {}),
    createChat,
  }
  const view = await screen.switchView()
  if (options.restoring) {
    const expectedView = attributes.view_ids?.[0]
    const resId = attributes.res_id
    if ((expectedView != null && view?.id !== expectedView)
      || (resId === undefined ? !isWorkspaceListView(view?.type) : view?.type !== 'form')) {
      throw new Error('Saved workspace view is not available')
    }
  }
  if (attributes.res_id || (options.restoring && attributes.res_id === 0)) {
    const ids = Array.isArray(attributes.res_id) ? attributes.res_id : [attributes.res_id]
    await screen.load(ids)
    const first = ids.length ? group.get(ids[0]) : undefined
    if (first) await screen.selectRecord(first)
    if (options.restoring) await screen.display()
  } else {
    if (screen.currentView?.type === 'form') await screen.newRecord()
    if (screen.currentView && (['tree', 'graph', 'calendar'].includes(screen.currentView.type)
      || (options.restoring && screen.currentView.type === 'list-form'))) {
      await screen.search()
    }
  }
  if (options.restoring && typeof attributes.res_id === 'number') {
    const resId = attributes.res_id
    if (screen.currentRecord?.id !== resId || screen.currentRecord.exception) {
      throw new Error('Saved workspace record could not be loaded')
    }
    const rows = await model.execute<{ id: number }[]>('read', [[resId], ['id']], screen.context, false)
    if (!rows.some(row => row.id === resId)) throw new Error('Saved workspace record is not available')
  }
  return new FormWorkspaceTab(screen as unknown as WorkspaceScreenLike, attributes, tabPorts)
}
