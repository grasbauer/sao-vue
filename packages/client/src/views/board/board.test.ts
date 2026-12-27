// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { DataRecord } from '@sao-vue/sdk'
import type { RpcValue } from '@sao-vue/sdk'
import type { RpcRequest } from '@sao-vue/sdk'
import type { ScreenController } from '../../screens/controller'
import type { ScreenView } from '../../screens/view'
import { DateOnly } from '@sao-vue/sdk'
import { Decoder } from '@sao-vue/sdk'
import { english } from '@sao-vue/sdk'
import { CalendarController } from '../calendar/controller'
import { GraphController } from '../graph/controller'
import { ListFormViewController } from '../list-form/controller'
import BoardView from './BoardView.vue'
import { BoardController } from './controller'
import { boardActionNodes, parseBoard } from './parser'

const tree = {
  type: 'tree', view_id: 17, arch: '<tree keyword_open="1"><field name="name"/></tree>',
  fields: { name: { name: 'name', type: 'char' } },
} as const

const calendar = {
  type: 'calendar', view_id: 33,
  arch: '<calendar dtstart="start"><field name="name"/></calendar>',
  fields: {
    name: { name: 'name', type: 'char' },
    start: { name: 'start', type: 'date' },
  },
} as const

const graph = {
  type: 'graph', view_id: 34,
  arch: '<graph><x><field name="name"/></x><y><field name="amount"/></y></graph>',
  fields: {
    name: { name: 'name', type: 'char' },
    amount: { name: 'amount', type: 'float' },
  },
} as const

const listForm = {
  type: 'list-form', view_id: 35,
  arch: '<form><field name="name"/></form>',
  fields: { name: { name: 'name', type: 'char' } },
} as const

function action(overrides: Record<string, unknown> = {}) {
  return {
    type: 'ir.action.act_window',
    name: 'Parties',
    res_model: 'party.party',
    views: [[17, 'tree']],
    pyson_context: '{}',
    pyson_domain: '[]',
    pyson_order: 'null',
    pyson_search_value: '[]',
    domains: [],
    limit: null,
    ...overrides,
  }
}

function fixture(actions: Record<string, ReturnType<typeof action>>, treeDefinition: unknown = tree) {
  const calls: RpcRequest[] = []
  const searches: RpcRequest[] = []
  const session = {
    context: { language: 'en', company: 7 },
    userId: 42,
    async call(request: RpcRequest): Promise<RpcValue> {
      calls.push(request)
      if (request.method === 'model.ir.action.act_window.get') {
        return actions[String(request.params?.[0])] as RpcValue
      }
      if (request.method?.endsWith('.fields_view_get')) {
        if (request.params?.[1] === 'calendar') return calendar as unknown as RpcValue
        if (request.params?.[1] === 'graph') return graph as unknown as RpcValue
        if (request.params?.[1] === 'list-form') return listForm as unknown as RpcValue
        return treeDefinition as unknown as RpcValue
      }
      if (request.method?.endsWith('.search')) {
        searches.push(request)
        return [1, 2]
      }
      throw new Error(`Unexpected RPC: ${request.method}`)
    },
  }
  return { calls, searches, session }
}

function selectedRecordsView(store: Map<ScreenController, DataRecord[]>) {
  return (_view: unknown, screen: ScreenController): ScreenView => {
    const selectedRecords: DataRecord[] = []
    store.set(screen, selectedRecords)
    return { selectedRecords }
  }
}

describe('board XML parser', () => {
  it('parses nested board containers and action panes with upstream expansion defaults', () => {
    const view = parseBoard({
      view_id: 11,
      arch: `<board col="2">
        <group col="1"><action name="first" string="First" colspan="1"/></group>
        <notebook><page string="Page"><action name="second" yexpand="0"/></page></notebook>
      </board>`,
    })
    expect(view).toMatchObject({ type: 'board', id: 11, columns: 2 })
    const actions = boardActionNodes(view)
    expect(actions.map(node => [node.name, node.attributes.yexpand, node.attributes.yfill])).toEqual([
      ['first', true, true],
      ['second', 0, true],
    ])
    expect(view.children[0]).toMatchObject({ type: 'group', columns: 1 })
    expect(view.children[1]).toMatchObject({ type: 'notebook' })
  })

  it('rejects malformed boards, missing action names and unknown nodes', () => {
    expect(() => parseBoard({ arch: '<form/>' })).toThrow('Expected <board>')
    expect(() => parseBoard({ arch: '<board><action/></board>' })).toThrow('requires a name')
    expect(() => parseBoard({ arch: '<board><bogus/></board>' })).toThrow('Unexpected <bogus>')
    expect(() => parseBoard({ arch: '<board>' })).toThrow('Invalid view XML')
  })
})

describe('board action panes', () => {
  it('loads linked action screens with decoded context, views, search value, order and tab domains', async () => {
    const { calls, searches, session } = fixture({
      first: action({
        pyson_context: '{"user": {"__class__": "Eval", "v": "_user", "d": null}}',
        pyson_order: '[["name", "ASC"]]',
        pyson_search_value: '[["name", "ilike", "A%"]]',
        domains: [['Open', '[["state", "=", "open"]]', false]],
        context_model: 'company.company',
        context_domain: '[["company", "=", 7]]',
      }),
    })
    const board = new BoardController(
      '<board><action name="first" string="Directory"/></board>',
      { employee: 3 },
      { session, createView: () => ({}) },
    )
    await board.ready

    const pane = board.actions[0]
    expect(pane.title).toBe('Directory')
    expect(pane.screen?.model.name).toBe('party.party')
    expect(pane.screen?.currentView).toMatchObject({ id: 17, type: 'tree' })
    expect(pane.screen?.group.context).toMatchObject({ company: 7, employee: 3, user: 42 })
    expect(calls.map(call => call.method)).toEqual([
      'model.ir.action.act_window.get',
      'model.party.party.fields_view_get',
      'model.party.party.search',
    ])
    expect(calls[1]).toMatchObject({ params: [17, 'tree'] })
    expect(searches[0].params?.[0]).toEqual([
      'AND',
      ['AND', [['name', 'ilike', 'A%']], [['company', '=', 7]]],
      [['state', '=', 'open']],
    ])
    expect(searches[0].params?.[3]).toEqual([['name', 'ASC']])
    expect(searches[0].context).toMatchObject({ context_model: 'company.company' })
    expect(pane.screen?.tabs).toEqual([{ label: 'Open', domain: [['state', '=', 'open']], count: false }])
  })

  it('parses dashboard search dates with the session locale format', async () => {
    const treeWithDate = {
      ...tree,
      arch: '<tree keyword_open="1"><field name="name"/><field name="start"/></tree>',
      fields: {
        ...tree.fields,
        start: { name: 'start', type: 'date', string: 'Start' },
      },
    } as const
    const { session } = fixture({ first: action() }, treeWithDate)
    const localizedSession = { ...session, locale: { date: '%d.%m.%Y' } }
    const board = new BoardController(
      '<board><action name="first"/></board>',
      {},
      { session: localizedSession, createView: () => ({}), formPorts: { locale: english } },
    )
    await board.ready

    expect(board.actions[0].screen?.parser.parse('Start: 16.10.2026')).toEqual([
      ['start', '=', new DateOnly({ year: 2026, month: 9, day: 16 })],
    ])

    localizedSession.locale = { date: '%m/%d/%Y' }
    expect(board.actions[0].screen?.parser.parse('Start: 10/16/2026')).toEqual([
      ['start', '=', new DateOnly({ year: 2026, month: 9, day: 16 })],
    ])
  })

  it('registers calendar controllers so board searches include the displayed period', async () => {
    const { session } = fixture({
      events: action({ views: [[33, 'calendar']] }),
    })
    const board = new BoardController(
      '<board><action name="events"/></board>',
      {},
      { session },
    )
    await board.ready

    const controller = board.actions[0].screen?.currentViewController
    expect(controller).toBeInstanceOf(CalendarController)
    expect(controller?.currentDomain?.()).toEqual([['id', '=', -1]])
  })

  it('loads model access before a board calendar pane searches its records', async () => {
    const { session } = fixture({
      events: action({ views: [[33, 'calendar']] }),
    })
    const order: string[] = []
    const call = session.call.bind(session)
    session.call = async request => {
      if (request.method?.endsWith('.search')) order.push(`search:${request.method}`)
      return call(request)
    }
    const modelAccess = {
      get: vi.fn(() => ({ read: true, write: true, create: true, delete: false })),
      load: vi.fn(async (model: string) => { order.push(`access:${model}`) }),
    }
    const board = new BoardController(
      '<board><action name="events"/></board>',
      {},
      { session, modelAccess },
    )
    await board.ready

    expect(modelAccess.load).toHaveBeenCalledExactlyOnceWith('party.party')
    expect(order).toEqual(['access:party.party', 'search:model.party.party.search'])
  })

  it('registers graph controllers for board graph panes', async () => {
    const { session } = fixture({
      events: action({ views: [[34, 'graph']] }),
    })
    const board = new BoardController(
      '<board><action name="events"/></board>',
      {},
      { session },
    )
    await board.ready

    expect(board.actions[0].screen?.currentViewController).toBeInstanceOf(GraphController)
  })

  it('registers list-form controllers for board list-form panes', async () => {
    const { session } = fixture({
      events: action({ views: [[35, 'list-form']] }),
    })
    const board = new BoardController(
      '<board><action name="events"/></board>',
      {},
      { session },
    )
    await board.ready

    expect(board.actions[0].screen?.currentViewController).toBeInstanceOf(ListFormViewController)
  })

  it('propagates active selection ids into linked action domains and reloads the target pane', async () => {
    const { searches, session } = fixture({
      source: action({ res_model: 'source.model' }),
      target: action({
        res_model: 'target.model',
        pyson_domain: '[["parent_id", "in", {"__class__": "Eval", "v": "_actions.source.active_ids", "d": []}]]',
      }),
    })
    const selections = new Map<ScreenController, DataRecord[]>()
    const board = new BoardController(
      '<board><action name="source"/><action name="target"/></board>',
      {},
      { session, createView: selectedRecordsView(selections) },
    )
    await board.ready
    const [source, target] = board.actions
    const sourceScreen = source.screen
    const targetScreen = target.screen
    expect(sourceScreen).toBeDefined()
    expect(targetScreen).toBeDefined()
    if (!sourceScreen || !targetScreen) return
    const [first, second] = sourceScreen.group.records
    const selected = selections.get(sourceScreen)
    expect(selected).toBeDefined()
    if (!selected) return

    await sourceScreen.selectRecord(first)
    selected.push(first, second)
    await sourceScreen.selectRecord(first)

    await vi.waitFor(() => {
      expect(target.domain).toEqual([['parent_id', 'in', [1, 2]]])
    })
    const targetSearches = searches.filter(call => call.method === 'model.target.model.search')
    expect(targetSearches.at(-1)?.params?.[0]).toEqual([['parent_id', 'in', [1, 2]]])
    expect(targetSearches.length).toBeGreaterThan(1)

    const propagatedSearches = searches.filter(call => call.method === 'model.target.model.search').length
    board.recordMessage()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(searches.filter(call => call.method === 'model.target.model.search')).toHaveLength(propagatedSearches)
  })

  it('uses every selected record for keyword-open row activation in board panes', async () => {
    const { session } = fixture({ source: action() })
    const selections = new Map<ScreenController, DataRecord[]>()
    const openKeyword = vi.fn()
    const board = new BoardController(
      '<board><action name="source"/></board>',
      {},
      { session, createView: selectedRecordsView(selections), commands: { openKeyword } },
    )
    await board.ready
    const screen = board.actions[0].screen
    expect(screen).toBeDefined()
    if (!screen) return
    const [first, second] = screen.group.records
    const selected = selections.get(screen)
    if (!selected) return
    await screen.selectRecord(first)
    selected.push(first, second)

    await screen.activateRow()

    expect(openKeyword).toHaveBeenCalledExactlyOnceWith(
      'tree_open',
      { model: 'party.party', id: 1, ids: [1, 2] },
      screen.group._context,
    )
  })
})

describe('board recovery and shared scope', () => {
  function failing(model: string) {
    const base = fixture({
      first: action(),
      second: action({ res_model: 'target.model' }),
    })
    const state = { fail: true }
    const session = {
      ...base.session,
      async call(request: RpcRequest): Promise<RpcValue> {
        if (state.fail && request.method === `model.${model}.search`) throw new Error('timeout')
        return base.session.call(request)
      },
    }
    return { ...base, session, state }
  }

  it('keeps the other panes usable and retries only the failed pane', async () => {
    const { searches, session, state } = failing('target.model')
    const board = new BoardController(
      '<board><action name="first"/><action name="second"/></board>',
      {},
      { session, createView: () => ({}) },
    )
    await expect(board.ready).resolves.toBeUndefined()
    const [first, second] = board.actions
    expect(first.error).toBeUndefined()
    expect(second.error).toBeInstanceOf(Error)

    state.fail = false
    const firstSearches = () => searches.filter(call => call.method === 'model.party.party.search').length
    const before = firstSearches()
    await second.refresh()

    expect(second.error).toBeUndefined()
    expect(second.loaded).toBe(true)
    expect(firstSearches()).toBe(before)

    state.fail = true
    await expect(board.reload()).resolves.toBeUndefined()
    expect(second.error).toBeInstanceOf(Error)
    state.fail = false
    await board.reload()
    expect(second.error).toBeUndefined()
    board.dispose()
  })

  it('shows a retry in the failed pane only', async () => {
    const { session, state } = failing('target.model')
    const board = new BoardController(
      '<board><action name="first"/><action name="second"/></board>',
      {},
      { session },
    )
    await board.ready
    const wrapper = mount(BoardView, { props: { board } })

    expect(wrapper.findAll(".sao-board-action-pane > [role='alert']:not([data-error])")).toHaveLength(1)
    expect(wrapper.findAll("[data-action='open']")).toHaveLength(0)
    state.fail = false
    await wrapper.get("[data-action='retry']").trigger('click')
    await vi.waitFor(() => expect(wrapper.find(".sao-board-action-pane > [role='alert']:not([data-error])").exists()).toBe(false))
    wrapper.unmount()
    board.dispose()
  })

  it('keeps unsaved edits when refreshing all panes', async () => {
    const { searches, session } = fixture({ first: action() })
    const board = new BoardController('<board><action name="first"/></board>', {}, { session })
    await board.ready
    const screen = board.actions[0].screen!
    const record = screen.group.records[0]
    await record.load('name')
    await record.fieldSetClient('name', 'Edited')
    expect(record.modified).toBe(true)
    const before = searches.length
    const wrapper = mount(BoardView, { props: { board } })

    await wrapper.get("[data-action='refresh-all']").trigger('click')
    await vi.waitFor(() => expect(wrapper.find(".sao-board-view > header > [role='alert']").exists()).toBe(true))

    expect(searches).toHaveLength(before)
    expect(screen.group.records[0]).toBe(record)
    wrapper.unmount()
    board.dispose()
  })

  it('keeps row activation working beside a pane with an invalid filter', async () => {
    const { session } = fixture({
      first: action(),
      broken: action({ res_model: 'target.model', pyson_domain: '{}' }),
    })
    const openKeyword = vi.fn()
    const board = new BoardController(
      '<board><action name="first"/><action name="broken"/></board>',
      {},
      { session, createView: selectedRecordsView(new Map()), commands: { openKeyword } },
    )
    await board.ready
    const [first, broken] = board.actions
    const screen = first.screen!

    await screen.selectRecord(screen.group.records[0])
    await screen.activateRow()

    expect(openKeyword).toHaveBeenCalledOnce()
    expect(broken.error).toBeInstanceOf(TypeError)
    board.dispose()
  })

  it('opens a pane with its durations intact', async () => {
    const pysonDomain = '[["delay", "in", [{"__class__": "TimeDelta", "d": 1, "s": 3600, "m": 500000}]]]'
    const { session } = fixture({ first: action({ pyson_domain: pysonDomain }) })
    const executeAction = vi.fn()
    const board = new BoardController(
      '<board><action name="first"/></board>',
      {},
      { session, commands: { executeAction } },
    )
    await board.ready

    await board.actions[0].open()

    const opened = executeAction.mock.calls[0][0] as { pyson_domain: string }
    expect(new Decoder().decode(opened.pyson_domain)).toEqual(new Decoder().decode(pysonDomain))
    board.dispose()
  })

  it('keeps a pane failed on retry while the selection still breaks its filter', async () => {
    const selected = '{"__class__": "Bool", "v": {"__class__": "Eval", "v": "_actions.source.active_ids", "d": []}}'
    const { searches, session } = fixture({
      source: action(),
      target: action({
        res_model: 'target.model',
        pyson_domain: `{"__class__": "If", "c": ${selected}, "t": {}, "e": []}`,
      }),
    })
    const selections = new Map<ScreenController, DataRecord[]>()
    const board = new BoardController(
      '<board><action name="source"/><action name="target"/></board>',
      {},
      { session, createView: selectedRecordsView(selections) },
    )
    await board.ready
    const [source, target] = board.actions
    const screen = source.screen!
    const targetSearches = () => searches.filter(call => call.method === 'model.target.model.search').length
    const [first] = screen.group.records
    selections.get(screen)!.push(first)
    await screen.selectRecord(first)
    expect(target.error).toBeInstanceOf(TypeError)
    const before = targetSearches()

    await target.refresh()

    expect(target.error).toBeInstanceOf(TypeError)
    expect(targetSearches()).toBe(before)

    selections.get(screen)!.splice(0)
    await screen.selectRecord(null)
    await target.refresh()

    expect(target.error).toBeUndefined()
    expect(targetSearches()).toBe(before + 1)
    board.dispose()
  })

  it('names the panes whose selection scopes others and opens a pane with its domain', async () => {
    const { session } = fixture({
      source: action({ res_model: 'source.model' }),
      target: action({
        res_model: 'target.model',
        pyson_domain: '[["parent_id", "in", {"__class__": "Eval", "v": "_actions.source.active_ids", "d": []}]]',
      }),
    })
    const executeAction = vi.fn()
    const board = new BoardController(
      '<board><action name="source" string="Orders"/><action name="target" string="Lines"/></board>',
      {},
      { session, commands: { executeAction } },
    )
    await board.ready
    const wrapper = mount(BoardView, { props: { board } })

    expect(wrapper.get(".sao-board-view > header > [role='status']").text()).toBe('Scope: Orders (no selection)')
    await wrapper.findAll("[data-action='open']")[1].trigger('click')
    expect(executeAction).toHaveBeenCalledOnce()
    expect(executeAction.mock.calls[0][0]).toMatchObject({
      res_model: 'target.model',
      pyson_domain: '[["parent_id","in",[]]]',
    })
    wrapper.unmount()
    board.dispose()
  })
})
