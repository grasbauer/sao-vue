/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/action.js action, keyword, report and URL dispatch.
import { downloadFile } from '../core/files'
import { unwrapParenthesizedLabel } from '../core/labels'
import type { Domain } from '../domain'
import { Decoder } from '../domain/pyson'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcTransport } from '../protocol/transport'
import type { ViewId, ViewType } from '../views/schema'
import type { WorkspaceTabAttributes } from '../workspace/route'

export interface ActionSession extends RpcTransport {
  readonly context: RpcObject
  readonly userId?: number | null
}

export interface ActionValue {
  id?: number
  type?: string
  name?: string
  keyword?: string
  url?: string
  wiz_name?: string
  report_name?: string
  direct_print?: boolean
  window?: boolean
  res_model?: string
  res_id?: number | readonly number[]
  context_model?: string
  context_domain?: string
  limit?: number | null
  pyson_context?: string | null
  pyson_domain?: string | null
  pyson_order?: string | null
  pyson_search_value?: string | null
  views?: unknown
  view_id?: unknown
  domains?: unknown
  email?: unknown
  pyson_email?: unknown
  [key: string]: unknown
}

export type ActionData = Record<string, RpcValue>

interface ActWindowParams {
  [key: string]: unknown
  icon: string
  view_ids?: readonly ViewId[]
  mode?: readonly ViewType[]
  context: RpcObject
  domain?: Domain
  order?: unknown
  search_value?: unknown
  tab_domain?: unknown
  model?: string
  res_id?: number | readonly number[]
  context_model?: string
  context_domain?: string
  limit?: number
  name?: string
}

export interface WizardExecution {
  readonly icon: string
  readonly action: string
  readonly data: ActionData
  readonly context: RpcObject
  readonly window: boolean
  readonly name: string
  readonly directPrint?: RpcValue
}

export interface ReportExecution {
  readonly name: string
  readonly data?: RpcObject
  readonly directPrint?: RpcValue
  readonly direct_print?: RpcValue
  readonly context?: RpcObject
}

export interface ActionDispatcherPorts {
  readonly locale?: Locale
  readonly userId?: number | null | (() => number | null | undefined)
  openTab?(attributes: WorkspaceTabAttributes): void | Promise<void>
  openWizard?(attributes: WizardExecution): void | Promise<void>
  openUrl?(url: string): void | Promise<void>
  download?(data: RpcValue, name: string): void | Promise<void>
  selectAction?(
    title: string,
    values: Readonly<Record<string, ActionValue>>,
    alwaysAsk: boolean,
  ): ActionValue | undefined | Promise<ActionValue | undefined>
  alert?(message: string): void
}

function cloneObject(value: RpcObject | undefined): ActionData {
  return { ...(value ?? {}) } as ActionData
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function empty(value: unknown): boolean {
  return !isObject(value) || Object.keys(value).length === 0
}

function pysonSource(value: unknown, fallback: string): string {
  return value ? String(value) : fallback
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

function ids(value: unknown): readonly number[] {
  return Array.isArray(value) ? value.filter((id): id is number => typeof id === 'number') : []
}

export class ActionDispatcher {
  constructor(
    private readonly session: ActionSession,
    private readonly ports: ActionDispatcherPorts = {},
  ) {}

  private get locale(): Locale {
    return this.ports.locale ?? english
  }

  private get userId(): number | null | undefined {
    const configured = this.ports.userId
    return typeof configured === 'function' ? configured() : configured !== undefined ? configured : this.session.userId
  }

  private async addNameSuffix(name: string, data: ActionData, context: RpcObject): Promise<string> {
    const model = data.model
    const allIds = ids(data.ids)
    if (typeof model !== 'string' || !model || !Array.isArray(data.ids)) return name
    const maxRecords = 5
    const positive = allIds.filter(id => id >= 0).slice(0, maxRecords)
    if (!positive.length) return name
    const result = await this.session.call({
      method: `model.${model}.read`,
      params: [positive, ['rec_name']],
      context,
    })
    const rows = Array.isArray(result) ? result : []
    let suffix = rows.map(row => isObject(row) ? row.rec_name : undefined).join(this.locale.gettext(', '))
    if (allIds.length > positive.length) suffix += this.locale.gettext(',...')
    return suffix ? this.locale.gettext('%1 (%2)', name, unwrapParenthesizedLabel(suffix)) : name
  }

  async execAction(action: ActionValue, dataInput?: RpcObject, contextInput?: RpcObject): Promise<void> {
    const context = cloneObject(contextInput)
    const data = cloneObject(dataInput)
    delete context.active_id
    delete context.active_ids
    delete context.active_model
    if (typeof action.id === 'number') data.action_id = action.id

    const icon = typeof action['icon.rec_name'] === 'string' ? action['icon.rec_name'] : ''
    const name = action.name ?? ''
    switch (action.type) {
      case 'ir.action.act_window': {
        const params: ActWindowParams = { icon, context: {} }
        const rows = viewRows(action.views)
        if (rows.length) {
          params.view_ids = rows.map(([id]) => id)
          params.mode = rows.map(([, type]) => type)
        } else {
          const viewId = firstId(action.view_id)
          if (viewId !== undefined) params.view_ids = [viewId]
        }

        const initialContext: Record<string, unknown> = {
          active_model: data.model || null,
          active_id: data.id || null,
          active_ids: data.ids || [],
          ...this.session.context,
          _user: this.userId,
        }
        let decoder = new Decoder(initialContext)
        const decodedContext = decoder.decode(pysonSource(action.pyson_context, '{}'))
        params.context = {
          ...context,
          ...(isObject(decodedContext) ? decodedContext as RpcObject : {}),
        }
        const evaluationContext: Record<string, unknown> = { ...initialContext, ...params.context }
        evaluationContext.context = evaluationContext
        decoder = new Decoder(evaluationContext)
        params.domain = decoder.decode(action.pyson_domain === undefined ? '[]' : action.pyson_domain as string) as Domain
        params.order = decoder.decode(action.pyson_order as string)
        params.search_value = decoder.decode(pysonSource(action.pyson_search_value, '[]'))
        const tabDomain: unknown[] = []
        if (Array.isArray(action.domains)) {
          for (const element of action.domains) {
            if (!Array.isArray(element)) continue
            tabDomain.push([element[0], decoder.decode(element[1] as string), element[2]])
          }
        }
        params.tab_domain = tabDomain
        params.model = action.res_model || data.res_model as string | undefined
        params.res_id = (action.res_id || data.res_id) as number | readonly number[] | undefined
        params.context_model = action.context_model
        params.context_domain = action.context_domain
        if (action.limit !== undefined && action.limit !== null) params.limit = action.limit

        const title = action.keyword ? await this.addNameSuffix(name, data, params.context) : name
        params.name = title
        if (!this.ports.openTab) throw new TypeError('Opening window action tabs requires an openTab port')
        await this.ports.openTab(params as WorkspaceTabAttributes)
        return
      }
      case 'ir.action.wizard': {
        const title = (action.keyword || 'form_action') === 'form_action'
          ? await this.addNameSuffix(name, data, context)
          : name
        if (!this.ports.openWizard) throw new TypeError('Executing wizards requires an openWizard port')
        await this.openWizard({
          icon,
          action: action.wiz_name ?? '',
          data,
          context,
          window: Boolean(action.window),
          name: title,
        })
        return
      }
      case 'ir.action.report':
        await this.execReport({
          name: action.report_name ?? '',
          data,
          directPrint: action.direct_print,
          context,
        })
        return
      case 'ir.action.url': {
        const url = action.url ?? ''
        if (this.ports.openUrl) await this.ports.openUrl(url)
        else if (typeof window !== 'undefined') window.open(url, '_blank', 'noreferrer,noopener')
        return
      }
      default:
        return
    }
  }

  async execKeyword(
    keyword: string,
    data: RpcObject,
    context: RpcObject = {},
    warning = true,
    alwaysAsk = false,
  ): Promise<boolean> {
    const result = await this.session.call({
      method: 'model.ir.action.keyword.get_keyword',
      params: [keyword, [data.model ?? null, data.id ?? null]],
      context: {},
    })
    const keyact: Record<string, ActionValue> = {}
    if (Array.isArray(result)) {
      for (const item of result) {
        if (!isObject(item)) continue
        const action = item as ActionValue
        const actionName = typeof action.name === 'string' ? action.name.split(' / ').pop() ?? '' : ''
        keyact[actionName] = action
      }
    }

    const keys = Object.keys(keyact).sort()
    if (!keys.length) {
      if (warning) {
        const notify = this.ports.alert ?? ((message: string) => {
          if (typeof window !== 'undefined') window.alert(message)
        })
        notify(this.locale.gettext('No action defined.'))
      }
      return false
    }
    let selected: ActionValue | undefined
    if (keys.length === 1 && !alwaysAsk) {
      selected = keyact[keys[0]]
    } else {
      if (!this.ports.selectAction) throw new TypeError('Choosing keyword actions requires a selectAction port')
      try {
        selected = await this.ports.selectAction(this.locale.gettext('Select your action'), keyact, alwaysAsk)
      } catch {
        return false
      }
    }
    if (!selected) return false
    await this.execAction(selected, data, context)
    return true
  }

  async execReport(attributes: ReportExecution): Promise<void> {
    const data = cloneObject(attributes.data)
    const directPrint = attributes.directPrint ?? attributes.direct_print
    const context = {
      ...this.session.context,
      ...(attributes.context ?? {}),
      direct_print: directPrint,
    } as RpcObject
    const result = await this.session.call({
      method: `report.${attributes.name}.execute`,
      params: [ids(data.ids), data],
      context,
    })
    if (!Array.isArray(result)) throw new TypeError('Report execution must return a payload array')
    const [reportType, payload, , reportName] = result
    const fileName = `${String(reportName)}.${String(reportType)}`
    const download = this.ports.download ?? ((content: RpcValue, name: string) => {
      downloadFile(content as unknown as BlobPart, name)
    })
    await download(payload, fileName)
  }

  async openWizard(attributes: WizardExecution): Promise<void> {
    if (!this.ports.openWizard) throw new TypeError('Executing wizards requires an openWizard port')
    await this.ports.openWizard(attributes)
  }

  async getActionValue(actionId: number, context?: RpcObject): Promise<ActionValue> {
    const result = await this.session.call({
      method: 'model.ir.action.get_action_value',
      params: [actionId],
      context,
    })
    if (!isObject(result)) throw new TypeError('Action lookup must return an action object')
    return result as ActionValue
  }

  async execute(
    actionInput: ActionValue | number,
    data?: RpcObject,
    context?: RpcObject,
    keyword = false,
  ): Promise<void> {
    const action = typeof actionInput === 'number'
      ? await this.getActionValue(actionInput, context)
      : actionInput
    if (keyword && !action.keyword) {
      const keywords: Record<string, string> = {
        'ir.action.report': 'form_report',
        'ir.action.wizard': 'form_action',
        'ir.action.act_window': 'form_relate',
      }
      const mapped = action.type ? keywords[action.type] : undefined
      if (mapped) action.keyword = mapped
    }
    await this.execAction(action, data, context)
  }
}

export function evaluateAction<T extends ActionValue>(
  action: T,
  atype: string,
  record: { exprEval(expression: unknown): unknown },
): T & { email: Record<string, unknown> } {
  void atype
  const evaluatedAction = { ...action }
  let email: Record<string, unknown> = {}
  if ('pyson_email' in action) {
    const evaluated = record.exprEval(action.pyson_email)
    if (isObject(evaluated) && !empty(evaluated)) email = { ...evaluated }
  }
  if (!Object.hasOwn(email, 'subject')) {
    email.subject = (action.name ?? '').replace(/_/g, '')
  }
  evaluatedAction.email = email
  return evaluatedAction as T & { email: Record<string, unknown> }
}
