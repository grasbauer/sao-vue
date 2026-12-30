// @vitest-environment jsdom

import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { parseView } from '../parser'
import type { FormView } from '../schema'
import { accesskey, alignClass, buildFormGrid, computeGridTemplate, effectiveXAlign, toXmlBool } from './layout'

function parseForm(arch: string, options?: Parameters<typeof parseView>[1]): FormView {
  const view = parseView({ type: 'form', view_id: 1, arch }, options)
  if (view.type !== 'form') throw new Error('Expected form view')
  return view
}

describe('form grid layout', () => {
  test('uses a nonbreaking space before required label markers', () => {
    const style = document.createElement('style')
    style.textContent = readFileSync(existsSync('src/views/form/form.css') ? 'src/views/form/form.css' : 'packages/client/src/views/form/form.css', 'utf8')
    document.head.append(style)
    const marker = Array.from(style.sheet?.cssRules ?? []).find(
      (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.selectorText === '.sao-form label.required::after',
    )
    style.remove()
    expect(marker?.style.getPropertyValue('content')).toBe('"\u00a0*"')
  })

  test('places cells in 1-indexed CSS grid, wraps rows, handles newline and colspan clamping', () => {
    const view = parseForm(`
      <form col="4">
        <label name="a" string="A:" colspan="2" xexpand="0"/>
        <field name="a" colspan="2" yexpand="1" yfill="1"/>
        <newline/>
        <label name="b" string="B:"/>
        <field name="b" colspan="6" xexpand="0" xfill="0"/>
        <field name="c"/>
      </form>
    `)
    const grid = buildFormGrid(view.columns, view.children)
    expect(grid.containerClass).toBe('form-container')
    expect(grid.cells.map(c => c.placement)).toEqual([
      { colStart: 1, colEnd: 5, rowStart: 1, rowEnd: 2 },
      { colStart: 1, colEnd: 5, rowStart: 2, rowEnd: 3 },
      { colStart: 1, colEnd: 2, rowStart: 3, rowEnd: 4 },
    ])
    expect(grid.cells[0].cellClasses).toContain('form-item--stacked')
    expect(grid.cells[0].label).toBe(view.children[0])
    expect(grid.cells[0].node).toBe(view.children[1])
    expect(grid.cells[0].widgetClasses).toEqual(['xexpand', 'yexpand'])
    expect(grid.cells[1].cellClasses).not.toContain('xexpand')
    expect(grid.cells[1].cellClasses).not.toContain('xfill')
    // The expanding span already overlaps col 1, which expands because of field c.
    expect(grid.baseCols).toEqual([
      'minmax(var(--form-column-min, min-content), 4fr)',
      'minmax(var(--form-column-min, min-content), min-content)',
      'minmax(var(--form-column-min, min-content), min-content)',
      'minmax(var(--form-column-min, min-content), min-content)',
    ])
    expect(grid.baseRows).toEqual(['minmax(min-content, 3fr)', 'min-content', 'min-content'])
  })

  test('supports horizontal (col<=0) and vertical (col=1) container variants', () => {
    const hView = parseForm('<form col="-1"><field name="a"/><field name="b"/></form>')
    const hGrid = buildFormGrid(hView.columns, hView.children)
    expect(hGrid.containerClass).toBe('form-container form-hcontainer')
    expect(hGrid.cells.map(c => c.placement)).toEqual([
      { colStart: 1, colEnd: 2, rowStart: 1, rowEnd: 2 },
      { colStart: 2, colEnd: 3, rowStart: 1, rowEnd: 2 },
    ])
    // Trailing empty column collapses to 0px when computing template
    const hTemplate = computeGridTemplate(hGrid, () => true)
    expect(hTemplate.columns).toBe('minmax(var(--form-column-min, min-content), 3fr) minmax(var(--form-column-min, min-content), 3fr) 0px')

    const vView = parseForm('<form col="1"><field name="a" yexpand="1" yfill="1"/><field name="b"/></form>')
    const vGrid = buildFormGrid(vView.columns, vView.children)
    expect(vGrid.containerClass).toBe('form-container form-vcontainer')
    expect(vGrid.baseRows).toEqual(['minmax(min-content, 2fr)', 'min-content'])
    expect(vGrid.cells[0].cellClasses).toContain('yfill')
    expect(vGrid.cells[0].widgetClasses).toContain('yexpand')
    expect(vGrid.cells[0].cellClasses).toContain('yalign-start')
    expect(vGrid.cells[1].cellClasses).toContain('yalign-center')
  })

  test('preserves independent caption alignment and expansion in a stacked span', () => {
    const view = parseForm(`
      <form col="6">
        <label name="amount" colspan="2" xalign="0.5" xexpand="0"/>
        <field name="amount" xalign="1" xexpand="0" yalign="1"/>
        <label name="total" colspan="2" xalign="1" xexpand="1" xfill="0"/>
        <field name="total" xalign="0" xexpand="0"/>
      </form>
    `)
    const grid = buildFormGrid(view.columns, view.children)
    const [amount, total] = grid.cells
    expect(amount.placement).toMatchObject({ colStart: 1, colEnd: 4 })
    expect(amount.labelClasses).toEqual(['xalign-center'])
    expect(amount.cellClasses).toEqual(expect.arrayContaining(['xalign-end', 'yalign-end']))
    expect(amount.cellClasses).not.toContain('xexpand')
    expect(total.placement).toMatchObject({ colStart: 4, colEnd: 7 })
    expect(total.labelClasses).toEqual(['xalign-end'])
    expect(total.cellClasses).toEqual(expect.arrayContaining(['xalign-start', 'xexpand']))
    expect(total.widgetClasses).not.toContain('xexpand')
    expect(grid.baseCols).toEqual([
      'minmax(var(--form-column-min, min-content), min-content)',
      'minmax(var(--form-column-min, min-content), min-content)',
      'minmax(var(--form-column-min, min-content), min-content)',
      'minmax(var(--form-column-min, min-content), min-content)',
      'minmax(var(--form-column-min, min-content), 6fr)',
      'minmax(var(--form-column-min, min-content), min-content)',
    ])
  })

  test('collapses completely hidden columns and rows to 0px', () => {
    const view = parseForm(`
      <form col="2">
        <label string="A:"/>
        <field name="a"/>
        <label name="a" string="B:"/>
        <field name="b"/>
      </form>
    `)
    const grid = buildFormGrid(view.columns, view.children)
    const hiddenRow2 = computeGridTemplate(grid, cell => cell.placement.rowStart === 1)
    expect(hiddenRow2.columns).toBe('minmax(var(--form-column-min, min-content), min-content) minmax(var(--form-column-min, min-content), 2fr)')
    expect(hiddenRow2.rows).toBe('min-content 0px')

    const hiddenCol1 = computeGridTemplate(grid, cell => cell.placement.colStart === 2)
    expect(hiddenCol1.columns).toBe('0px minmax(var(--form-column-min, min-content), 2fr)')
    expect(hiddenCol1.rows).toBe('min-content min-content')
  })

  test('keeps excluded field and readonly button slots as empty cells', () => {
    const view = parseForm(
      '<form col="3"><label name="parent"/><field name="parent"/><button name="confirm" string="Confirm"/></form>',
      { excludeField: 'parent' },
    )
    const grid = buildFormGrid(view.columns, view.children, { screenReadonly: true })
    expect(grid.cells.every(cell => cell.empty)).toBe(true)
    expect(grid.cells).toHaveLength(3)
    const template = computeGridTemplate(grid, () => true)
    expect(template.columns).toBe('0px 0px 0px')
    expect(template.rows).toBe('0px')
  })

  test('computes alignment classes, XML booleans, and accesskey skipping reserved shortcuts', () => {
    expect(alignClass(0)).toBe('start')
    expect(alignClass(0.5)).toBe('center')
    expect(alignClass(1)).toBe('end')
    expect(effectiveXAlign(0.5, true)).toBe('start')
    expect(effectiveXAlign(0.5, false)).toBe('center')

    expect(toXmlBool(undefined)).toBeUndefined()
    expect(toXmlBool('0')).toBe(false)
    expect(toXmlBool('1')).toBe(true)
    expect(toXmlBool(false)).toBe(false)
    expect(toXmlBool(true)).toBe(true)

    // Skips d, e, f, i, n, t, w
    expect(accesskey('Define')).toBeUndefined()
    expect(accesskey('Name:')).toBe('a')
    expect(accesskey('Confirm')).toBe('c')
  })
})
