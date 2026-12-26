// @vitest-environment jsdom
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Duration } from '../../core/values/duration'
import { Group, Model } from '../../data'
import type { DataRecord, DataSession, FieldDescription } from '../../data'
import type { RpcRequest } from '../../protocol/transport'
import { parseView } from '../parser'
import type { TreeView } from '../schema'
import type { ViewScreen } from '../registry'
import {
  BinaryTreeColumn,
  ButtonTreeColumn,
  createTreeColumn,
  TreeAffix,
  TreeColumn,
  treeColumnRegistry,
  TreeSymbol,
} from './columns'
import {
  SELECTION_NONE,
  SELECTION_SINGLE,
  treeColumnOptionalState,
  treeColumnWidthState,
  TreeViewController,
} from './controller'
import { treeEditorRegistry } from './editors'
import TreeViewRenderer from './TreeView.vue'

type TestScreen = ViewScreen & {
  readonly group: Group
  currentRecord: DataRecord | null
  executeButton: ReturnType<typeof vi.fn>
  activateRow: ReturnType<typeof vi.fn<() => void>>
}

const fieldDescriptions: Record<string, FieldDescription> = {
  name: { name: 'name', type: 'char', string: 'Name' },
  amount: { name: 'amount', type: 'float', string: 'Amount', digits: [20, 2] },
  unit: { name: 'unit', type: 'char', string: 'Unit' },
  icon: { name: 'icon', type: 'char', string: 'Icon' },
  lines: { name: 'lines', type: 'one2many', relation: 'test.tree', relation_field: 'parent' },
  parent: { name: 'parent', type: 'many2one', relation: 'test.tree' },
  active: { name: 'active', type: 'boolean' },
  choice: { name: 'choice', type: 'selection', selection: [['a', 'A'], ['b', 'B']] },
  choices: { name: 'choices', type: 'multiselection', selection: [['a', 'A'], ['b', 'B']] },
  reference: { name: 'reference', type: 'reference', selection: [['test.tree', 'Tree']] },
  payload: { name: 'payload', type: 'binary' },
  metadata: { name: 'metadata', type: 'dict' },
  progress: { name: 'progress', type: 'float' },
  duration: { name: 'duration', type: 'timedelta' },
  sequence: { name: 'sequence', type: 'integer' },
}

beforeEach(() => {
  for (const key of Object.keys(treeColumnWidthState)) delete treeColumnWidthState[key]
  for (const key of Object.keys(treeColumnOptionalState)) delete treeColumnOptionalState[key as never]
})

type ReadHandler = (ids: readonly number[], fields: readonly string[]) => Record<string, unknown>[]

function session(read?: ReadHandler): { session: DataSession; calls: RpcRequest[] } {
  const calls: RpcRequest[] = []
  return {
    calls,
    session: {
      context: { language: 'en' },
      async call(request: RpcRequest) {
        calls.push(request)
        if (request.method.endsWith('.read')) {
          return (read ? read(request.params?.[0] as readonly number[], request.params?.[1] as readonly string[]) : []) as never
        }
        if (request.method.endsWith('.get_symbol')) return ['$', 1]
        return null
      },
    },
  }
}

function setup(
  config?: Partial<ConstructorParameters<typeof Group>[1]>,
  read?: ReadHandler,
) {
  const transport = session(read)
  const model = new Model('test.tree', transport.session)
  model.addFields(fieldDescriptions)
  const group = new Group(model, config)
  return { ...transport, model, group }
}

function loadRows(group: Group, rows: Record<number, Record<string, unknown>>): DataRecord[] {
  return group.load(Object.keys(rows).map(Number), false, -1, rows as never)
}

function makeScreen(group: Group): TestScreen {
  const screen = {
    group,
    records: group.records,
    currentRecord: null,
    readonly: false,
    executeButton: vi.fn(),
    activateRow: vi.fn<() => void>(),
    async selectRecord(record: DataRecord | null) {
      await Promise.resolve()
      screen.currentRecord = record
      return true
    },
  } as unknown as TestScreen
  return screen
}

function treeView(arch: string, childrenField: string | null = null): TreeView {
  const view = parseView({
    type: 'tree', view_id: 12, field_childs: childrenField, fields: fieldDescriptions, arch,
  })
  if (view.type !== 'tree') throw new Error('Expected a tree view')
  return view
}

describe('tree column registry', () => {
  it('registers the same common widget keys as upstream sao', () => {
    expect(Object.keys(treeColumnRegistry)).toEqual([
      'binary', 'boolean', 'callto', 'char', 'date', 'dict', 'email', 'float', 'image',
      'integer', 'many2many', 'many2one', 'numeric', 'one2many', 'one2one', 'progressbar',
      'reference', 'selection', 'multiselection', 'sip', 'text', 'time', 'timedelta', 'url',
    ])
    expect(Object.keys(treeEditorRegistry)).toEqual([
      'binary', 'boolean', 'callto', 'char', 'date', 'email', 'float', 'integer',
      'many2many', 'many2one', 'numeric', 'one2many', 'one2one', 'reference',
      'selection', 'sip', 'text', 'time', 'timedelta', 'url',
    ])
    const { model } = setup()
    for (const Factory of Object.values(treeColumnRegistry)) {
      expect(new Factory(model, { name: 'name' })).toBeInstanceOf(TreeColumn)
    }
  })

  it('formats common scalar, relational, binary, collection and progress values', async () => {
    const { group, model } = setup()
    const [record] = loadRows(group, {
      1: {
        id: 1,
        name: 'Alpha',
        amount: 12.5,
        active: true,
        choice: 'a',
        'choice:string': 'A',
        choices: ['a', 'b'],
        'choices:string': 'A;B',
        reference: ['test.tree', 1],
        'reference.': { rec_name: 'Alpha' },
        payload: 2000,
        metadata: { one: 1, two: 2 },
        progress: 0.42,
      },
    })
    const cases = [
      ['char', 'Alpha'],
      ['float', '12.50'],
      ['boolean', 'true'],
      ['selection', 'A'],
      ['multiselection', 'A;B'],
      ['reference', 'Tree,Alpha'],
      ['binary', '2kB'],
      ['dict', '(2)'],
      ['progressbar', '42%'],
    ] as const
    for (const [widget, expected] of cases) {
      const column = createTreeColumn(model, {
        type: 'field', name: {
          char: 'name', float: 'amount', boolean: 'active', selection: 'choice',
          multiselection: 'choices', reference: 'reference', binary: 'payload',
          dict: 'metadata', progressbar: 'progress',
        }[widget],
        attributes: { name: {
          char: 'name', float: 'amount', boolean: 'active', selection: 'choice',
          multiselection: 'choices', reference: 'reference', binary: 'payload',
          dict: 'metadata', progressbar: 'progress',
        }[widget], widget },
        sortable: false, optional: false, affixes: [],
      })
      if (widget === 'boolean' || widget === 'progressbar') {
        const state = await column.render(record)
        expect(widget === 'boolean' ? String(state.checked) : state.text).toBe(expected)
      } else {
        expect(column.textualValue(record)).toBe(expected)
      }
    }
  })

  it('loads related currency digits once before formatting numeric cells', async () => {
    const calls: string[] = []
    const model = new Model('test.tree', {
      context: { language: 'en' },
      async call(request: RpcRequest) {
        calls.push(request.method)
        return [16, 2] as never
      },
    })
    model.addFields({
      currency: { name: 'currency', type: 'many2one', relation: 'test.currency' },
      total: { name: 'total', type: 'numeric', digits: '"currency"' },
    })
    const records = loadRows(new Group(model), {
      1: { currency: 3, total: 1320 },
      2: { currency: 3, total: 0 },
    })
    const column = createTreeColumn(model, { kind: 'field', affixes: [], attributes: { name: 'total', widget: 'numeric' } } as never)

    const cells = await Promise.all(records.map(record => column.render(record)))

    expect(cells.map(cell => cell.text)).toEqual(['1,320.00', '0.00'])
    expect(calls.filter(method => method.endsWith('.get_digits'))).toEqual(['model.test.currency.get_digits'])
  })

  it('downloads binary cell data without an injected file port', async () => {
    const { group, model } = setup()
    const [record] = loadRows(group, {
      1: { id: 1, payload: Uint8Array.of(1, 2, 3) },
    })
    const column = createTreeColumn(model, {
      type: 'field', name: 'payload',
      attributes: { name: 'payload', widget: 'binary', filename: 'name' },
      sortable: false, optional: false, affixes: [],
    })
    if (!(column instanceof BinaryTreeColumn)) throw new Error('Expected a binary column')
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const createObjectURL = vi.fn(() => 'blob:tree-binary')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(window.URL, 'createObjectURL', { configurable: true, value: createObjectURL })
    Object.defineProperty(window.URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL })

    await column.saveAs(record)

    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(click).toHaveBeenCalledOnce()
    click.mockRestore()
  })

  it('builds upstream ordered protocol, icon, XML and symbol affixes', async () => {
    const { group, model } = setup()
    const [record] = loadRows(group, {
      1: { id: 1, name: 'Alpha', unit: 'pcs', icon: 'tryton-tag', amount: 5 },
    })
    const view = treeView(`<tree>
      <field name="name" icon="icon" symbol="unit">
        <prefix string="Item: "/>
        <suffix name="unit" icon="tryton-tag"/>
      </field>
    </tree>`)
    const node = view.children[0]
    if (node.type !== 'field') throw new Error('Expected a field')
    const column = createTreeColumn(model, node)
    expect(column.prefixes.map(affix => affix.constructor)).toEqual([TreeAffix, TreeAffix, TreeSymbol])
    expect(column.suffixes.map(affix => affix.constructor)).toEqual([TreeSymbol, TreeAffix])
    expect((column.prefixes.at(-1) as TreeSymbol).position).toBe(0)
    expect((column.suffixes[0] as TreeSymbol).position).toBe(1)
    await expect(column.prefixes[1].render(record)).resolves.toMatchObject({
      kind: 'text', text: 'Item: ', invisible: false,
    })
    await expect(column.suffixes[1].render(record)).resolves.toMatchObject({
      kind: 'icon', invisible: false,
    })
  })
})

describe('tree rows, hierarchy and selection', () => {
  function hierarchical() {
    const { group } = setup()
    const [root, second, third] = loadRows(group, {
      1: { id: 1, name: 'Root', amount: 10 },
      2: { id: 2, name: 'Second', amount: 20 },
      3: { id: 3, name: 'Third', amount: 30 },
    })
    const children = new Group(group.model)
    children.setParent(root)
    children.parentName = 'parent'
    children.childName = 'lines'
    root.values.lines = children
    root.loaded.lines = true
    loadRows(children, {
      11: { id: 11, name: 'Child', amount: 4 },
      12: { id: 12, name: 'Leaf', amount: 6 },
    })
    return { group, root, second, third, children }
  }

  it('materializes row index and id paths, expansion state and listed paths', async () => {
    const { group } = hierarchical()
    const screen = makeScreen(group)
    const view = treeView('<tree><field name="name"/></tree>', 'lines')
    const controller = new TreeViewController(view, screen)

    await controller.display({ selected: [[1, 11]], expanded: [[1]] })

    expect(controller.rows.map(row => row.path)).toEqual(['0', '1', '2'])
    expect(controller.rowPaths).toEqual(['0', '0.0', '0.1', '1', '2'])
    expect(controller.rows[0].rows.map(row => row.idPath)).toEqual([[1, 11], [1, 12]])
    expect(controller.selectedPaths).toEqual([[1, 11]])
    expect(controller.expandedPaths).toEqual([[1]])
    expect(controller.listedPaths).toEqual([[1], [1, 11], [1, 12], [2], [3]])
    expect(controller.listedRecords.map(record => record.id)).toEqual([1, 11, 12, 2, 3])

    controller.collapseRow(controller.rows[0])
    expect(controller.expandedPaths).toEqual([])
    expect(controller.listedPaths).toEqual([[1], [2], [3]])

    await controller.expandRow(controller.rows[0])
    expect(controller.expandedPaths).toEqual([[1]])
    expect(controller.rows[0].rows.map(row => row.record.id)).toEqual([11, 12])
  })

  it('rebuilds expanded child rows when their group changes', async () => {
    const { group, children } = hierarchical()
    const controller = new TreeViewController(treeView('<tree><field name="name"/></tree>', 'lines'), makeScreen(group))
    await controller.display({ selected: [], expanded: [[1]] })
    expect(controller.rows[0].rows.map(row => row.record.id)).toEqual([11, 12])

    children.remove(children.get(11)!, true, true)
    await controller.display()

    expect(controller.rows[0].rows.map(row => row.record.id)).toEqual([12])
    expect(controller.expandedPaths).toEqual([[1]])
  })

  it('keeps selection and expansion when focusing an already displayed row', async () => {
    const { group, children } = hierarchical()
    const screen = makeScreen(group)
    const controller = new TreeViewController(treeView('<tree><field name="name"/></tree>', 'lines'), screen)
    await controller.display({ selected: [[1, 11]], expanded: [[1]] })
    screen.currentRecord = children.get(11)!

    await controller.focus()

    expect(controller.selectedPaths).toEqual([[1, 11]])
    expect(controller.expandedPaths).toEqual([[1]])
    expect(controller.rows[0].rows.map(row => row.record.id)).toEqual([11, 12])
  })

  it('moves the selection to the current record when navigation redisplays the tree', async () => {
    const { group, second } = hierarchical()
    const screen = makeScreen(group)
    const controller = new TreeViewController(treeView('<tree><field name="name"/></tree>', 'lines'), screen)
    await controller.display({ selected: [[1]], expanded: [] })
    expect(controller.selectedPaths).toEqual([[1]])

    screen.currentRecord = second
    await controller.display()

    expect(controller.selectedPaths).toEqual([[2]])
    expect(controller.selectedRecords).toEqual([second])
  })

  it('restores expansion recursively through row index paths', async () => {
    const { group, root, children } = hierarchical()
    const grandChildren = new Group(group.model)
    const child = children.get(11)!
    grandChildren.setParent(child)
    grandChildren.parentName = 'parent'
    grandChildren.childName = 'lines'
    child.values.lines = grandChildren
    child.loaded.lines = true
    loadRows(grandChildren, { 111: { id: 111, name: 'Grandchild', amount: 1 } })
    expect(root).toBe(group.get(1))

    const controller = new TreeViewController(treeView('<tree><field name="name"/></tree>', 'lines'), makeScreen(group))
    await controller.display()
    await controller.expandToPath([0, 0, 0], [[1, 11, 111]])

    expect(controller.rows[0].rows[0].rows.map(row => row.record.id)).toEqual([111])
    expect(controller.expandedPaths).toEqual([[1], [1, 11]])
    expect(controller.listedPaths).toEqual([[1], [1, 11], [1, 11, 111], [1, 12], [2], [3]])
  })

  it('implements single, multiple, range and select-all selection semantics', async () => {
    const { group } = setup({ config: { displaySize: 1 } })
    loadRows(group, {
      1: { id: 1, name: 'One', amount: 1 },
      2: { id: 2, name: 'Two', amount: 2 },
      3: { id: 3, name: 'Three', amount: 3 },
    })
    const screen = makeScreen(group)
    const controller = new TreeViewController(treeView('<tree><field name="name"/></tree>'), screen)
    await controller.display()

    expect(controller.rows).toHaveLength(1)
    controller.selectAll(true)
    expect(controller.selectionState).toBe('all')
    expect(controller.selectedRecords.map(record => record.id)).toEqual([1, 2, 3])
    controller.selectAll(false)
    expect(controller.selectedRecords).toEqual([])

    controller.displaySize = 3
    await controller.display()
    controller.selectRecords(group.get(1)!, group.get(3)!)
    expect(controller.selectedRecords.map(record => record.id)).toEqual([1, 2, 3])
    controller.selectRow(controller.rows[1], { ctrl: true })
    expect(controller.selectedRecords.map(record => record.id)).toEqual([1, 3])

    controller.selectRecords(null, null)
    controller.setRowSelection(controller.rows[0], true)
    controller.setRowSelection(controller.rows[2], true)
    expect(controller.selectedRecords.map(record => record.id)).toEqual([1, 3])

    controller.selectRecords(null, null)
    await controller.activateRow(controller.rows[1])
    expect(controller.selectedRecords.map(record => record.id)).toEqual([2])
    expect(screen.activateRow).toHaveBeenCalledOnce()

    const singleScreen = {
      ...makeScreen(group),
      attributes: { selection_mode: SELECTION_SINGLE },
    } as unknown as TestScreen
    const single = new TreeViewController(treeView('<tree><field name="name"/></tree>'), singleScreen)
    single.displaySize = 3
    await single.display()
    single.selectRow(single.rows[0])
    single.selectRow(single.rows[1])
    expect(single.selectedRecords.map(record => record.id)).toEqual([2])

    const noneScreen = {
      ...makeScreen(group),
      attributes: { selection_mode: SELECTION_NONE },
    } as unknown as TestScreen
    const none = new TreeViewController(treeView('<tree><field name="name"/></tree>'), noneScreen)
    none.displaySize = 3
    await none.display()
    none.selectRow(none.rows[0])
    expect(none.selectedRecords).toEqual([])
  })
})

describe('tree sorting, buttons and summaries', () => {
  it('cycles ascending, descending and default order while reordering loaded rows', async () => {
    const { group } = setup()
    loadRows(group, {
      1: { id: 1, name: 'One', amount: 20 },
      2: { id: 2, name: 'Two', amount: 5 },
      3: { id: 3, name: 'Three', amount: 10 },
    })
    const controller = new TreeViewController(
      treeView('<tree><field name="amount"/></tree>'), makeScreen(group),
    )
    await controller.display()
    const column = controller.fieldColumns[0]

    await expect(controller.sortByColumn(column)).resolves.toEqual([['amount', 'ASC']])
    expect(group.records.map(record => record.id)).toEqual([2, 3, 1])
    await expect(controller.sortByColumn(column)).resolves.toEqual([['amount', 'DESC']])
    expect(group.records.map(record => record.id)).toEqual([1, 3, 2])
    await expect(controller.sortByColumn(column)).resolves.toBeNull()
    expect(group.records.map(record => record.id)).toEqual([1, 2, 3])

    const wrapper = mount(TreeViewRenderer, {
      props: { view: controller.view, screen: controller.screen, controller },
    })
    await flushPromises()
    const header = wrapper.get('th.sortable')
    expect(header.attributes('tabindex')).toBe('0')
    expect(header.attributes('aria-sort')).toBe('none')
    await header.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(header.attributes('aria-sort')).toBe('ascending')
    expect(group.records.map(record => record.id)).toEqual([2, 3, 1])
    await header.trigger('keydown', { key: ' ' })
    await flushPromises()
    expect(header.attributes('aria-sort')).toBe('descending')
    await header.trigger('click')
    await flushPromises()
    expect(header.attributes('aria-sort')).toBe('none')
    wrapper.unmount()
  })

  it('ignores nullish order directions when positioning rows and initializing sort state', async () => {
    for (const direction of [null, undefined]) {
      const { group } = setup()
      loadRows(group, {
        1: { id: 1, name: 'One', amount: 20 },
        2: { id: 2, name: 'Two', amount: 5 },
      })
      const screen = {
        ...makeScreen(group),
        order: [['id', direction]],
        defaultOrder: [['id', 'ASC']],
      } as unknown as TestScreen
      const controller = new TreeViewController(
        treeView('<tree><field name="amount"/></tree>'), screen,
      )
      expect(controller.newPosition).toBe(0)
      await expect(controller.sortByColumn(controller.fieldColumns[0])).resolves.toEqual([['amount', 'ASC']])
      expect(group.records.map(record => record.id)).toEqual([2, 1])
    }
  })

  it('uses screen search order for fully loaded groups and updates the screen order', async () => {
    const { group } = setup()
    loadRows(group, {
      1: { id: 1, name: 'One', amount: 20 },
      2: { id: 2, name: 'Two', amount: 5 },
      3: { id: 3, name: 'Three', amount: 10 },
    })
    const searchFilterMock = vi.fn(async () => [3, 2, 1])
    const screen = {
      ...makeScreen(group),
      order: null,
      searchCount: 3,
      searchText: '',
      searchFilter: searchFilterMock,
    } as unknown as TestScreen
    const controller = new TreeViewController(
      treeView('<tree><field name="amount"/></tree>'), screen,
    )
    await controller.display()

    await expect(controller.sortByColumn(controller.fieldColumns[0])).resolves.toEqual([['amount', 'ASC']])
    expect(searchFilterMock).toHaveBeenCalledWith('', true)
    expect((screen as unknown as { order: unknown }).order).toEqual([['amount', 'ASC']])
    expect(group.records.map(record => record.id)).toEqual([3, 2, 1])
  })

  it('exposes multiple and column buttons and executes them through the screen', async () => {
    const { group } = setup()
    const [record] = loadRows(group, { 1: { id: 1, name: 'One', amount: 1 } })
    const screen = makeScreen(group)
    screen.currentRecord = record
    const controller = new TreeViewController(treeView(`<tree>
      <field name="name"/>
      <button name="confirm" multiple="1" string="Confirm"/>
      <button name="open" string="Open"/>
    </tree>`), screen)
    await controller.display()

    expect(controller.multipleButtons.map(button => button.name)).toEqual(['confirm'])
    expect(controller.buttons.map(button => button.name)).toEqual(['open', 'confirm'])
    const button = controller.columns.find(column => column.type === 'button')
    expect(button).toBeInstanceOf(ButtonTreeColumn)
    screen.currentRecord = null
    controller.rows[0].selected = false
    await controller.clickButton(button as ButtonTreeColumn, record)
    expect(screen.executeButton).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'open' }))
    expect(screen.currentRecord).toBe(record)
    expect(controller.rows[0].selected).toBe(true)

    await controller.clickButton(button as ButtonTreeColumn, record)
    expect(screen.executeButton).toHaveBeenCalledWith(expect.objectContaining({ name: 'open' }))
    await controller.clickMultipleButton(controller.multipleButtons[0])
    expect(screen.executeButton).toHaveBeenCalledWith(expect.objectContaining({ name: 'confirm' }))

    const readonlyController = new TreeViewController(controller.view, {
      ...makeScreen(group), screenReadonly: true,
    } as unknown as TestScreen)
    expect(readonlyController.fieldColumns.map(column => column.name)).toEqual(['name'])
    expect(readonlyController.buttons).toEqual([])
  })

  it('loads visible summary fields before publishing the rows', async () => {
    const { group } = setup(undefined, ids => ids.map(id => ({ id, amount: id * 2 })))
    group.load([1, 2])
    const controller = new TreeViewController(treeView(
      '<tree><field name="amount" sum="1"/></tree>',
    ), makeScreen(group))

    await controller.display()

    const [amount] = controller.summaries
    expect(amount.loaded).toBe(true)
    expect(amount.total).toBe(6)
    expect(amount.text).toBe('0.00\n6.00')
  })

  it('aggregates total and selected sums with field digits and duration formatting', async () => {
    const { group } = setup()
    loadRows(group, {
      1: { id: 1, name: 'One', amount: 10.5, duration: new Duration({ hours: 1 }) },
      2: { id: 2, name: 'Two', amount: 20.25, duration: new Duration({ minutes: 30 }) },
    })
    const controller = new TreeViewController(treeView(
      '<tree><field name="amount" sum="1"/><field name="duration" sum="1"/></tree>',
    ), makeScreen(group))
    await controller.display()
    controller.rows[0].selected = true
    controller.touch()

    const [amount, duration] = controller.summaries
    expect(amount.total).toBe(30.75)
    expect(amount.selected).toBe(10.5)
    expect(amount.text).toBe('10.50\n30.75')
    expect(duration.total).toBeInstanceOf(Duration)
    expect(duration.text).toBe('01:00\n01:30')
  })
})

describe('tree editable rows, column state and reorder', () => {
  it('stores optional visibility and custom width state with upstream payloads', async () => {
    const { group, calls } = setup()
    loadRows(group, {
      1: { id: 1, name: 'One', unit: 'pcs', amount: 1 },
    })
    const view = treeView(`<tree>
      <field name="name" width="100"/>
      <field name="unit" optional="1"/>
      <field name="amount" optional="0"/>
    </tree>`)
    const controller = new TreeViewController(view, makeScreen(group))
    await controller.display()

    const [name, unit, amount] = controller.fieldColumns
    expect(name.visible).toBe(true)
    expect(unit.visible).toBe(false)
    expect(amount.visible).toBe(true)
    expect(controller.widthStyle(name)).toBe('100px')

    controller.toggleOptionalColumn(unit, true, false)
    controller.saveOptional()
    expect(calls.at(-1)).toMatchObject({
      method: 'model.ir.ui.view_tree_optional.set_optional',
      params: [12, { unit: [false], amount: [false] }],
    })

    controller.setColumnWidth(name, 180)
    controller.saveColumnWidths()
    expect(calls.at(-1)).toMatchObject({
      method: 'model.ir.ui.view_tree_width.set_width',
      params: ['test.tree', { name: [180], unit: [null], amount: [null] }, window.screen.width],
    })

    const restored = new TreeViewController(view, makeScreen(group))
    expect(restored.widthStyle(restored.fieldColumns[0])).toBe('180px')
    restored.resetColumnWidths()
    expect(calls.at(-1)).toMatchObject({
      method: 'model.ir.ui.view_tree_width.reset_width',
      params: ['test.tree', window.screen.width],
    })
    expect(restored.widthStyle(restored.fieldColumns[0])).toBe('100px')
  })

  it('moves rows with upstream reorder payload and sequence updates', async () => {
    const { group } = setup()
    loadRows(group, {
      1: { id: 1, name: 'One', sequence: 1 },
      2: { id: 2, name: 'Two', sequence: 2 },
      3: { id: 3, name: 'Three', sequence: 3 },
    })
    const controller = new TreeViewController(treeView(
      '<tree sequence="sequence"><field name="name"/><field name="sequence"/></tree>',
    ), makeScreen(group))
    await controller.display()

    const move = await controller.moveRow(controller.rows[0], null, 2)

    expect(move).toMatchObject({
      record: group.get(1),
      from: { parent: null, position: 0, group },
      to: { parent: null, position: 1, group },
    })
    expect(controller.rows.map(row => row.record.id)).toEqual([2, 1, 3])
    expect(group.records.map(record => record.id)).toEqual([2, 1, 3])
    expect(group.records.map(record => record.fieldGet('sequence'))).toEqual([2, 3, 4])
  })

  it('keeps an invalid edited row when another cell is clicked', async () => {
    const { group, model } = setup()
    model.fields.name.description.required = true
    loadRows(group, {
      1: { id: 1, name: null, amount: 1 },
      2: { id: 2, name: 'Two', amount: 2 },
    })
    const controller = new TreeViewController(treeView(
      '<tree editable="1"><field name="name"/><field name="amount"/></tree>',
    ), makeScreen(group))
    await controller.display()

    const [invalidRow, otherRow] = controller.rows
    controller.editRow(invalidRow)
    controller.editCell(otherRow, 0)

    expect(controller.editedRow).toBe(invalidRow)
    expect(controller.editedRow?.editedColumn).toBe(0)
  })

  it('commits editor values and handles tab, row and escape keyboard edits', async () => {
    const { group } = setup()
    const [first] = loadRows(group, {
      1: { id: 1, name: 'One', amount: 1 },
      2: { id: 2, name: 'Two', amount: 2 },
    })
    const view = treeView('<tree editable="1"><field name="name" optional="0"/><field name="amount"/></tree>')
    const screen = makeScreen(group)
    const controller = new TreeViewController(view, screen)
    const wrapper = mount(TreeViewRenderer, {
      props: { view, screen, controller },
    })
    await flushPromises()

    const editedRow = controller.rows[0]
    controller.editRow(editedRow)
    await flushPromises()
    await wrapper.find('.widget-editable input').setValue('Draft')
    await controller.display()
    await flushPromises()
    expect(controller.editedRow).toBe(editedRow)
    expect(controller.editedRow?.record.id).toBe(1)
    expect(controller.editedRow?.editedColumn).toBe(0)
    const input = wrapper.find('.widget-editable input')
    expect(input.exists()).toBe(true)
    expect((input.element as HTMLInputElement).value).toBe('Draft')
    await input.setValue('Updated')
    await input.trigger('keydown', { key: 'Tab' })
    await flushPromises()

    expect(first.fieldGet('name')).toBe('Updated')
    expect(controller.rows[0].editedColumn).toBe(1)

    const amountEditor = wrapper.find('td.edited input')
    expect(amountEditor.exists()).toBe(true)
    await amountEditor.trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(controller.editedRow?.record.id).toBe(2)
    expect(controller.editedRow?.editedColumn).toBe(1)

    const nextEditor = wrapper.find('td.edited input')
    await nextEditor.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(controller.editedRow).toBeNull()

    const previousRow = controller.rows[1]
    await controller.setRowSelection(previousRow, true)
    expect(screen.currentRecord).toBe(previousRow.record)
    controller.toggleOptionalColumn(controller.fieldColumns[0], false, false)
    await flushPromises()
    const row = wrapper.get('tbody tr')
    await row.trigger('keydown', { key: 'E' })
    await flushPromises()
    expect(screen.currentRecord).toBe(editedRow.record)
    expect(controller.selectedRecords).toEqual([editedRow.record])
    expect(controller.editedRow).toBe(editedRow)
    expect(editedRow.editedColumn).toBe(1)
    await row.trigger('keydown', { key: 'e' })
    await flushPromises()
    expect(screen.currentRecord).toBe(editedRow.record)
    expect(controller.selectedRecords).toEqual([editedRow.record])
    await wrapper.get('td.edited input').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    controller.toggleOptionalColumn(controller.fieldColumns[0], true, false)

    const activatingClick = document.createElement('button')
    activatingClick.addEventListener('click', () => controller.editRow(editedRow))
    document.body.append(activatingClick)
    activatingClick.click()
    await flushPromises()
    expect(controller.editedRow).toBe(editedRow)
    activatingClick.remove()
    wrapper.unmount()
  })
})

describe('tree renderer', () => {
  it('fades the right edge only while more columns remain off screen', async () => {
    const { group } = setup()
    loadRows(group, { 1: { id: 1, name: 'One', amount: 10 } })
    const view = treeView('<tree><field name="name"/><field name="amount"/></tree>')
    const wrapper = mount(TreeViewRenderer, { props: { view, screen: makeScreen(group) } })
    await flushPromises()
    const scroll = wrapper.get('.treeview')
    expect(scroll.classes()).not.toContain('tree-more-columns')

    Object.defineProperties(scroll.element, { scrollWidth: { value: 600 }, clientWidth: { value: 390 } })
    for (const [scrollLeft, more] of [[0, true], [210, false], [-100, true], [-210, false]] as const) {
      scroll.element.scrollLeft = scrollLeft
      await scroll.trigger('scroll')
      expect(scroll.classes().includes('tree-more-columns')).toBe(more)
    }
    wrapper.unmount()
  })

  it('places the column menu before selection in a flat tree', async () => {
    const { group } = setup()
    loadRows(group, { 1: { id: 1, name: 'One', amount: 10 } })
    const screen = makeScreen(group)
    const view = treeView('<tree><field name="name"/><field name="amount" optional="0" sum="1"/></tree>')
    const wrapper = mount(TreeViewRenderer, { props: { view, screen } })
    await flushPromises()

    const [menuHeader, selectionHeader] = wrapper.findAll('thead th')
    const [menuPlaceholder, rowSelection] = wrapper.findAll('tbody td')
    expect(selectionHeader.get('input').attributes('type')).toBe('checkbox')
    expect(menuPlaceholder.element.childElementCount).toBe(0)
    expect(rowSelection.get('input').attributes('type')).toBe('checkbox')
    expect(wrapper.get('tfoot th').attributes('colspan')).toBe('2')

    const menu = menuHeader.get('button')
    await menu.trigger('click')
    await menuHeader.get('input').setValue(false)
    expect(wrapper.find('thead .pinned-identity + th').exists()).toBe(false)
    await menuHeader.get('input').setValue(true)
    expect(wrapper.get('thead .pinned-identity + th').text()).toBe('Amount')
    await menu.trigger('click')
    wrapper.unmount()

    const emptyView = treeView('<tree><field name="name"/></tree>')
    const emptyTree = mount(TreeViewRenderer, { props: { view: emptyView, screen: makeScreen(setup().group) } })
    await flushPromises()
    expect(emptyTree.find('thead button').exists()).toBe(false)
    expect(emptyTree.get('thead th:first-child input').attributes('type')).toBe('checkbox')
    expect(emptyTree.find('tbody tr').exists()).toBe(false)
    emptyTree.unmount()
  })

  it('renders hierarchy rows, cells, buttons and summaries', async () => {
    const { group } = setup()
    const [parent] = loadRows(group, {
      1: { id: 1, name: 'Parent', amount: 10.5 },
      2: { id: 2, name: 'Other', amount: 20.25 },
    })
    const children = new Group(group.model)
    children.setParent(parent)
    children.parentName = 'parent'
    children.childName = 'lines'
    parent.values.lines = children
    parent.loaded.lines = true
    loadRows(children, { 11: { id: 11, name: 'Child', amount: 1 } })
    const view = treeView(`<tree>
      <field name="unit" optional="1"/>
      <field name="name"/>
      <field name="amount" sum="1"/>
      <button name="process" string="Process"/>
      <button name="confirm" multiple="1" string="Confirm"/>
      <button name="blocked" multiple="1" string="Blocked" states='{"readonly": true}'/>
      <button name="hidden" multiple="1" string="Hidden" states='{"invisible": true}'/>
    </tree>`, 'lines')
    const screen = makeScreen(group)
    const controller = new TreeViewController(view, screen)
    const wrapper = mount(TreeViewRenderer, {
      attachTo: document.body,
      props: { view, screen, controller },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Parent')
    expect(wrapper.text()).toContain('Process')
    expect(wrapper.text()).toContain('10.50')
    expect(wrapper.findAll('tbody tr')).toHaveLength(2)
    expect(wrapper.find('.tree-selection-bar').exists()).toBe(false)
    expect(wrapper.find('.tree-selection-actions').exists()).toBe(false)
    expect(wrapper.get('thead .pinned-identity').text()).toBe('Name')
    expect(wrapper.get('tbody .pinned-identity').text()).toContain('Parent')
    expect(wrapper.find('tfoot .pinned-identity').exists()).toBe(true)
    expect(wrapper.findAll('thead .pinned-drag, tbody .pinned-drag')).toHaveLength(3)
    expect(wrapper.findAll('thead .pinned-selection, tbody .pinned-selection')).toHaveLength(3)
    expect(wrapper.find('thead th:first-child .tree-menu-toggle').exists()).toBe(true)
    expect(wrapper.get('thead th:nth-child(2)').get('input').attributes('type')).toBe('checkbox')
    expect(wrapper.find('tbody td:first-child .draggable-handle__icon').exists()).toBe(true)
    expect(wrapper.get('tbody td:nth-child(2)').get('input').attributes('type')).toBe('checkbox')
    expect(wrapper.get('thead .pinned-identity').attributes('aria-sort')).toBeUndefined()

    expect(wrapper.find('[aria-label="Row density"]').exists()).toBe(false)

    await controller.rows[0].expand()
    await flushPromises()
    expect(wrapper.text()).toContain('Child')

    const [parentRow, childRow, otherRow] = wrapper.findAll('tbody tr')
    await parentRow.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(childRow.element)
    await childRow.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(otherRow.element)
    await otherRow.trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(childRow.element)
    await parentRow.get('input').trigger('keydown', { key: ' ' })
    expect(wrapper.find('.tree-selection-bar').exists()).toBe(false)
    expect(controller.selectedRecords).toEqual([])
    await parentRow.trigger('keydown', { key: ' ' })
    expect(wrapper.find('.tree-selection-bar').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('1 selected')
    expect(wrapper.get('tfoot .value').element.textContent).toBe('10.50\n30.75')
    expect(parentRow.classes()).toContain('selected')
    const selectAll = wrapper.get<HTMLInputElement>('thead .selection-state > input')
    expect(selectAll.element.indeterminate).toBe(true)
    const actions = wrapper.get('.tree-controls .tree-selection-actions')
    const [confirm, blocked] = actions.findAll('button')
    expect(actions.findAll('button').map(button => button.text())).toEqual(['Confirm', 'Blocked'])
    expect(blocked.attributes('disabled')).toBeDefined()
    await confirm.trigger('click')
    expect(screen.executeButton).toHaveBeenCalledWith(expect.objectContaining({ name: 'confirm' }))
    await selectAll.setValue(true)
    expect(controller.selectedRecords).toHaveLength(3)
    await selectAll.setValue(false)
    expect(wrapper.find('.tree-selection-bar').exists()).toBe(false)
    expect(wrapper.find('.tree-selection-actions').exists()).toBe(false)
    expect(controller.selectedRecords).toEqual([])
    expect(wrapper.find('.tree-controls').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Keyboard:')

    screen.activateRow.mockClear()
    await wrapper.find('button.expander').trigger('keydown.enter')
    expect(screen.activateRow).not.toHaveBeenCalled()
    await wrapper.find('tbody tr').trigger('keydown.enter')
    expect(screen.activateRow).toHaveBeenCalledOnce()
    screen.activateRow.mockClear()
    await wrapper.find('tbody tr td span[tabindex="0"]').trigger('keydown.enter')
    expect(screen.activateRow).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('opens a many2one record when its link is clicked', async () => {
    const { group } = setup()
    loadRows(group, {
      1: { id: 1, parent: 2, 'parent.': { rec_name: 'Parent' } },
    })
    const view = treeView('<tree><field name="parent"/></tree>')
    const screen = makeScreen(group)
    const openRecord = vi.fn()
    const controller = new TreeViewController(view, screen, { openRecord })
    const wrapper = mount(TreeViewRenderer, {
      props: { view, screen, controller },
    })
    await flushPromises()
    const link = wrapper.get('tbody a')
    expect(link.text()).toBe('Parent')
    await link.trigger('click')

    expect(openRecord).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      model: 'test.tree',
      resId: 2,
      mode: ['form'],
    }))
    expect(screen.activateRow).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
