// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { english } from '../i18n/locale'
import type { RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { Group, Model } from '../data'
import { ScreenController } from '../screens/controller'
import type { ScreenOptions } from '../screens/controller'
import { CalendarController } from '../views/calendar/controller'
import { GraphController } from '../views/graph/controller'
import { TreeViewController } from '../views/tree/controller'
import { Many2OneTreeColumn } from '../views/tree/columns'
import { parseView } from '../views/parser'
import type { CalendarView, GraphView, TreeView } from '../views/schema'
import { createScreenView } from '../screens/view-factory'
import { createFormWorkspaceTab, screenOptionsFor, treeOpenRecordTabAttributes } from './screen-tab'
import type { CreateFormWorkspaceTabOptions } from './screen-tab'

const tree = {
  type: 'tree', view_id: 17, arch: '<tree><field name="name"/></tree>',
  fields: { name: { name: 'name', type: 'char' } },
} as const
const form = {
  type: 'form', view_id: 29, arch: '<form><field name="name"/></form>',
  fields: { name: { name: 'name', type: 'char' } },
} as const

function options(overrides: Partial<CreateFormWorkspaceTabOptions> = {}): CreateFormWorkspaceTabOptions {
  return {
    session: {
      context: { language: 'en' },
      call: async (request: RpcRequest): Promise<RpcValue> => {
        throw new Error(`Unexpected RPC: ${request.method}`)
      },
    },
    createView: () => ({}),
    ...overrides,
  }
}

function controllerOptions(screen: ScreenController): ScreenOptions {
  return (screen as unknown as { options: ScreenOptions }).options
}

afterEach(() => vi.restoreAllMocks())

describe('screen workspace tab factory', () => {
  it('maps deep-link attributes into screen and search options', () => {
    const mapped = screenOptionsFor({
      model: 'party.party',
      mode: ['tree', 'form'], view_ids: [17, 29],
      domain: [['active', '=', true]],
      search_value: [['name', 'ilike', 'A%']],
      tab_domain: [['Open', [['state', '=', 'open']], false]],
      context_domain: '[["company", "=", 1]]', context_model: 'company.company',
      limit: 50, readonly: true, exclude_field: 'parent',
    }, options())
    expect(mapped).toMatchObject({
      mode: ['tree', 'form'], viewIds: [17, 29], readonly: true, excludeField: 'parent',
      tabDomain: [['Open', [['state', '=', 'open']], false]],
      searchValue: [['name', 'ilike', 'A%']],
    })
    expect(mapped.search).toMatchObject({
      initialDomain: [['name', 'ilike', 'A%']],
      contextDomain: '[["company", "=", 1]]', contextModel: 'company.company', limit: 50,
    })
    expect(mapped.search?.tabs).toEqual([{ label: 'Open', domain: [['state', '=', 'open']], count: false }])
    expect(screenOptionsFor({ tab_domain: [[null], 'invalid', ['All']] }, options()).search?.tabs)
      .toEqual([{ label: 'All', domain: [], count: true }])
    expect(screenOptionsFor({}, options()).search?.tabs).toEqual([])
  })

  it('passes the session locale date format and UI locale to search parsing', () => {
    const session = {
      context: { language: 'de' },
      locale: { date: '%d.%m.%Y' },
      call: async (): Promise<RpcValue> => [],
    }
    const mapped = screenOptionsFor({ model: 'party.party' }, options({
      session,
      formPorts: { locale: english },
    }))

    const parserOptions = mapped.search?.parserOptions
    expect(parserOptions?.locale).toBe(english)
    expect(typeof parserOptions?.localeDateFormat).toBe('function')
    if (typeof parserOptions?.localeDateFormat !== 'function') return
    expect(parserOptions.localeDateFormat()).toBe('%d.%m.%Y')
    session.locale = { date: '%m/%d/%Y' }
    expect(parserOptions.localeDateFormat()).toBe('%m/%d/%Y')
  })

  it('maps relational tree openings into workspace tab attributes', () => {
    expect(treeOpenRecordTabAttributes({
      model: 'party.party',
      resId: 42,
      name: 'Party',
      context: { company: 1 },
      mode: ['form'],
      viewIds: ['29', '17'],
    })).toEqual({
      model: 'party.party',
      res_id: 42,
      name: 'Party',
      context: { company: 1 },
      mode: ['form'],
      view_ids: [29, 17],
    })
  })

  it('injects the record-opening port into tree relation columns', () => {
    const openRecord = vi.fn()
    const session = {
      context: { language: 'en' },
      call: async (): Promise<RpcValue> => [],
    }
    const descriptions = {
      name: { name: 'name', type: 'char' },
      parent: { name: 'parent', type: 'many2one', relation: 'party.party' },
    } as const
    const model = new Model('sale.sale', session)
    model.addFields(descriptions)
    const group = new Group(model, { context: { company: 5 } })
    const [record] = group.load([1])
    record.values.parent = 42
    const screen = new ScreenController(group)
    const view = parseView({
      type: 'tree', view_id: 17,
      arch: '<tree><field name="parent" mode="tree,form" view_ids="17,29"/></tree>',
      fields: descriptions,
    }) as TreeView

    const controller = createScreenView(view, screen, { openRecord }) as TreeViewController
    const column = controller.fieldColumns[0]
    if (!(column instanceof Many2OneTreeColumn)) throw new Error('Expected a many2one column')
    column.open(record)

    expect(openRecord).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      model: 'party.party',
      resId: 42,
      mode: ['form'],
      viewIds: ['29', '17'],
      context: expect.objectContaining({ company: 5 }),
    }))
  })

  it('creates graph controllers wired to graph_open keyword dispatch', async () => {
    const openKeyword = vi.fn()
    const session = {
      context: { language: 'en' },
      call: async (): Promise<RpcValue> => [],
    }
    const descriptions = {
      date: { name: 'date', type: 'date' },
      amount: { name: 'amount', type: 'float' },
    } as const
    const model = new Model('party.party', session)
    model.addFields(descriptions)
    const group = new Group(model, { context: { company: 5 } })
    const [record] = group.load([1])
    Object.assign(record.values, { date: '2024-01-01', amount: 4 })
    record.loaded.date = true
    record.loaded.amount = true
    const screen = new ScreenController(group, { commands: { openKeyword } })
    const view = parseView({
      type: 'graph', view_id: 31,
      arch: '<graph><x><field name="date"/></x><y><field name="amount"/></y></graph>',
      fields: descriptions,
    }) as GraphView

    const controller = createScreenView(view, screen)
    expect(controller).toBeInstanceOf(GraphController)
    await (controller as GraphController).updateData()
    await (controller as GraphController).action({ x: '2024-01-01' })

    expect(openKeyword).toHaveBeenCalledExactlyOnceWith('graph_open', {
      model: 'party.party', id: 1, ids: [1],
    }, { company: 5 }, false)
  })

  it('creates calendar controllers for calendar workspace views', () => {
    const session = {
      context: { language: 'en' },
      call: async (): Promise<RpcValue> => [],
    }
    const fields = {
      name: { name: 'name', type: 'char' },
      date: { name: 'date', type: 'date' },
      end: { name: 'end', type: 'date' },
    } as const
    const model = new Model('calendar.event', session)
    model.addFields(fields)
    const screen = new ScreenController(new Group(model, {}))
    const view = parseView({
      type: 'calendar', view_id: 33,
      arch: '<calendar dtstart="date" dtend="end"><field name="name"/></calendar>',
      fields,
    }) as CalendarView

    expect(createScreenView(view, screen)).toBeInstanceOf(CalendarController)
  })

  it('opens a positive record deep link without creating or searching and drops tab domains', async () => {
    const search = vi.spyOn(ScreenController.prototype, 'search').mockResolvedValue(undefined)
    const create = vi.spyOn(ScreenController.prototype, 'newRecord').mockResolvedValue(undefined)
    const modelName = { get: () => 'Party / Parties' }
    const tab = await createFormWorkspaceTab({
      model: 'party.party', res_id: 42, mode: ['form', 'tree'], view_ids: [29, 17],
      views_preload: { 17: tree, 29: form }, tab_domain: [['Open', [], true]],
    }, options({ modelName }))
    const screen = tab.screen as ScreenController
    expect(tab.name).toBe('Party / Parties')
    expect(screen.currentRecord?.id).toBe(42)
    expect(create).not.toHaveBeenCalled()
    expect(search).not.toHaveBeenCalled()
    expect(controllerOptions(screen).tabDomain).toBeUndefined()
    expect(tab.attributes.tab_domain).toBeUndefined()
  })

  it('shares the factory model access provider with toolbar sensitivity', async () => {
    const tab = await createFormWorkspaceTab({
      model: 'party.party', res_id: 42, mode: ['form'], view_ids: [29], views_preload: { 29: form },
    }, options({ modelAccess: { get: () => ({ read: true, write: true, create: true, delete: true }) } }))
    expect(tab.state.commands?.copy).toBe(true)
    expect(tab.state.commands?.save).toBe(false)
  })

  it('creates a draft for form-first workspace links', async () => {
    const create = vi.spyOn(ScreenController.prototype, 'newRecord').mockResolvedValue(undefined)
    const search = vi.spyOn(ScreenController.prototype, 'search').mockResolvedValue(undefined)
    await createFormWorkspaceTab({
      model: 'party.party', mode: ['form'], view_ids: [29], views_preload: { 29: form },
    }, options())
    expect(create).toHaveBeenCalledOnce()
    expect(search).not.toHaveBeenCalled()
  })

  it('runs the initial upstream search for searchable tree-first workspace links', async () => {
    const create = vi.spyOn(ScreenController.prototype, 'newRecord').mockResolvedValue(undefined)
    const search = vi.spyOn(ScreenController.prototype, 'search').mockResolvedValue(undefined)
    await createFormWorkspaceTab({
      model: 'party.party', mode: ['tree', 'form'], view_ids: [17, 29],
      views_preload: { 17: tree, 29: form }, tab_domain: [['Open', [], true]],
    }, options())
    expect(search).toHaveBeenCalledOnce()
    expect(create).not.toHaveBeenCalled()
  })

  it('exposes model chat support and creates a session-backed chat controller', async () => {
    const calls: RpcRequest[] = []
    const register = vi.fn()
    const unregister = vi.fn()
    const tab = await createFormWorkspaceTab({
      model: 'party.party', res_id: 42, mode: ['form'], view_ids: [29], views_preload: { 29: form },
    }, options({
      login: 'alice',
      modelChat: { hasOwn: model => model === 'party.party' },
      chatBus: { listening: true, register, unregister },
      session: {
        context: { language: 'en' },
        call: async (request: RpcRequest): Promise<RpcValue> => {
          calls.push(request)
          if (request.method === 'model.ir.chat.channel.get') return []
          if (request.method === 'model.ir.chat.channel.get_followers') return []
          return null
        },
      },
    }))

    expect(tab.chatEnabled).toBe(true)
    await tab.runCommand('chat')
    expect(tab.chat?.resource).toBe('party.party,42')
    expect(register).toHaveBeenCalledWith('chat:party.party,42', tab.chat?.notify)

    await tab.chat?.open()
    expect(calls.map(call => call.method)).toEqual([
      'model.party.party.resources',
      'model.ir.chat.channel.get',
      'model.ir.chat.channel.get_followers',
    ])
    const controller = tab.chat
    tab.dispose()
    expect(unregister).toHaveBeenCalledWith('chat:party.party,42', controller?.notify)
  })

  it('does not enable chat for models outside the chat model cache', async () => {
    const tab = await createFormWorkspaceTab({
      model: 'party.party', res_id: 42, mode: ['form'], view_ids: [29], views_preload: { 29: form },
    }, options({ modelChat: { hasOwn: () => false } }))
    expect(tab.chatEnabled).toBe(false)
  })

  it('rejects model-less attributes and treats res_id zero like upstream falsy values', async () => {
    await expect(createFormWorkspaceTab({}, options())).rejects.toThrow('require a model')
    const create = vi.spyOn(ScreenController.prototype, 'newRecord').mockResolvedValue(undefined)
    await createFormWorkspaceTab({
      model: 'party.party', res_id: 0, mode: ['form'], view_ids: [29], views_preload: { 29: form },
    }, options())
    expect(create).toHaveBeenCalledOnce()
  })
})
