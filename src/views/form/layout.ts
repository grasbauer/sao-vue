/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Container) and sao/src/common.js.
import type { FormNode } from '../schema'

export type Alignment = 'start' | 'center' | 'end'

export interface GridPlacement {
  readonly colStart: number
  readonly colEnd: number
  readonly rowStart: number
  readonly rowEnd: number
}

export interface GridCell {
  readonly index: number
  readonly node: FormNode
  readonly label?: Extract<FormNode, { type: 'label' | 'separator' }>
  readonly empty: boolean
  readonly placement: GridPlacement
  readonly cellClasses: readonly string[]
  readonly labelClasses?: readonly string[]
  readonly widgetClasses: readonly string[]
  readonly help: string | undefined
}

export interface FormGridLayout {
  readonly columns: number
  readonly containerClass: string
  readonly cells: readonly GridCell[]
  readonly baseCols: readonly string[]
  readonly baseRows: readonly string[]
}

export interface ResolvedGridTemplate {
  readonly columns: string
  readonly rows: string
}

const SKIPPED_ACCESSKEYS = new Set(['d', 'e', 'f', 'i', 'n', 't', 'w'])

export function accesskey(text: string | undefined): string | undefined {
  if (!text) return undefined
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i).toLowerCase()
    if (!SKIPPED_ACCESSKEYS.has(ch)) {
      return ch
    }
  }
  return undefined
}

export function toXmlBool(value: unknown): boolean | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase()
    if (trimmed === '' || trimmed === '0' || trimmed === 'false') return false
    return true
  }
  return Boolean(value)
}

export function alignClass(value: number): Alignment {
  if (value === 0.5) return 'center'
  return value <= 0.5 ? 'start' : 'end'
}

export function effectiveXAlign(value: number, xexpand: boolean): Alignment {
  if (value === 0.5) return xexpand ? 'start' : 'center'
  return alignClass(value)
}

export function isNodeExcluded(node: FormNode, screenReadonly: boolean): boolean {
  if (node.type === 'button' && screenReadonly) return true
  if ('excluded' in node && node.excluded) return true
  return false
}

function nodeColspan(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.trunc(value)) : 1
}

export function buildFormGrid(
  columns: number,
  nodes: readonly FormNode[],
  options: { readonly screenReadonly?: boolean; readonly expandedFields?: ReadonlySet<string> } = {},
): FormGridLayout {
  const col = columns < 0 ? 0 : columns
  const screenReadonly = Boolean(options.screenReadonly)
  const containerClasses = ['form-container']
  if (col <= 0) containerClasses.push('form-hcontainer')
  else if (col === 1) containerClasses.push('form-vcontainer')

  let curCol = 1
  let curRow = 1
  const xexpandCols = new Set<number>()
  const colspans: number[][] = []
  const yexpandRows = new Set<number>()
  const cells: GridCell[] = []

  for (let index = 0; index < nodes.length; index++) {
    const first = nodes[index]
    const next = nodes[index + 1]
    const label = first.type === 'label' ? first : undefined
    const paired = label && next?.type === 'field' && label.attributes.name === next.name
      && !isNodeExcluded(label, screenReadonly) && !isNodeExcluded(next, screenReadonly)
    const node = paired ? next : first
    const stackedLabel = paired && node.attributes.widget !== 'boolean' ? label : undefined
    if (node.type === 'newline') {
      curCol = 1
      curRow += 1
      continue
    }

    const attrs: Record<string, unknown> = { ...node.attributes }
    const empty = isNodeExcluded(node, screenReadonly)

    if (!empty && node.type === 'field' && options.expandedFields?.has(node.name)) {
      if (attrs.yexpand === undefined) attrs.yexpand = true
      if (attrs.yfill === undefined) attrs.yfill = true
    }

    const yexpand = Boolean(toXmlBool(attrs.yexpand))
    if (!empty && node.type === 'field' && attrs.yalign === undefined) attrs.yalign = yexpand ? 0 : 0.5

    let colspan = nodeColspan(attrs.colspan) + (paired ? nodeColspan(label.attributes.colspan) : 0)
    const xfill = attrs.xfill === undefined ? true : Boolean(toXmlBool(attrs.xfill))
    const xexpand = attrs.xexpand === undefined ? true : Boolean(toXmlBool(attrs.xexpand))
    const labelExpands = Boolean(toXmlBool(stackedLabel?.attributes.xexpand))
    const cellExpands = xexpand || labelExpands
    const yfill = Boolean(toXmlBool(attrs.yfill))

    if (col > 0) {
      if (colspan > col) colspan = col
      if (curCol + colspan > col + 1) {
        curCol = 1
        curRow += 1
      }
    }

    const placement: GridPlacement = {
      colStart: curCol,
      colEnd: curCol + colspan,
      rowStart: curRow,
      rowEnd: curRow + 1,
    }

    if (empty) {
      cells.push({
        index,
        node,
        empty: true,
        placement,
        cellClasses: ['form-item', 'empty'],
        widgetClasses: [],
        help: undefined,
      })
      curCol += colspan
      continue
    }

    if (cellExpands && colspan === 1) {
      xexpandCols.add(curCol)
    } else if (cellExpands) {
      const span: number[] = []
      for (let i = curCol; i < curCol + colspan; i++) span.push(i)
      colspans.push(span)
    }
    if (yexpand) {
      yexpandRows.add(curRow)
    }
    curCol += colspan

    const cellClasses = ['form-item']
    const widgetClasses: string[] = []
    const xalign = typeof attrs.xalign === 'number' ? attrs.xalign : node.type === 'label' ? 1 : 0
    const alignment = `xalign-${effectiveXAlign(xalign, xexpand)}`

    if (paired) cellClasses.push(stackedLabel ? 'form-item--stacked' : 'form-item--inline')
    cellClasses.push(paired && !stackedLabel ? 'xalign-start' : alignment)
    if (cellExpands) cellClasses.push('xexpand')
    if (xfill) {
      cellClasses.push('xfill')
      if (xexpand) widgetClasses.push('xexpand')
    }
    if (typeof attrs.yalign === 'number') {
      cellClasses.push(`yalign-${alignClass(attrs.yalign)}`)
    }
    if (yfill) {
      cellClasses.push('yfill')
      if (yexpand) widgetClasses.push('yexpand')
    }

    const labelAlign = stackedLabel?.attributes.xalign
    const labelClasses = stackedLabel
      ? [`xalign-${effectiveXAlign(typeof labelAlign === 'number' ? labelAlign : 0, labelExpands)}`]
      : node.type === 'label' ? widgetClasses : undefined
    if (labelClasses && labelExpands && toXmlBool(stackedLabel?.attributes.xfill) !== false) {
      labelClasses.push('xexpand')
    }

    cells.push({
      index,
      node,
      label,
      empty: false,
      placement,
      cellClasses,
      labelClasses,
      widgetClasses,
      help: typeof attrs.help === 'string' && attrs.help ? attrs.help : undefined,
    })
    if (paired) index += 1
  }

  for (const span of colspans) {
    if (!span.some(c => xexpandCols.has(c))) {
      xexpandCols.add(Math.round((span[0] + span[span.length - 1]) / 2))
    }
  }

  const effectiveCols = col <= 0 ? curCol : col
  const baseCols: string[] = []
  const minColumn = 'var(--form-column-min, min-content)'
  for (let i = 1; i <= effectiveCols; i++) {
    baseCols.push(`minmax(${minColumn}, ${xexpandCols.has(i) ? `${effectiveCols}fr` : 'min-content'})`)
  }

  const baseRows: string[] = []
  for (let i = 1; i <= curRow; i++) {
    baseRows.push(yexpandRows.size && yexpandRows.has(i)
      ? `minmax(min-content, ${curRow}fr)`
      : 'min-content')
  }

  return {
    columns: col,
    containerClass: containerClasses.join(' '),
    cells,
    baseCols,
    baseRows,
  }
}

export function computeGridTemplate(
  layout: FormGridLayout,
  isCellVisible: (cell: GridCell) => boolean,
): ResolvedGridTemplate {
  const cols = layout.baseCols.slice()
  const rows = layout.baseRows.slice()
  const colCells: boolean[][] = cols.map(() => [])
  const rowCells: boolean[][] = rows.map(() => [])

  for (const cell of layout.cells) {
    const visible = !cell.empty && isCellVisible(cell)
    for (let c = cell.placement.colStart; c < cell.placement.colEnd; c++) {
      if (c - 1 >= 0 && c - 1 < colCells.length) {
        colCells[c - 1].push(visible)
      }
    }
    for (let r = cell.placement.rowStart; r < cell.placement.rowEnd; r++) {
      if (r - 1 >= 0 && r - 1 < rowCells.length) {
        rowCells[r - 1].push(visible)
      }
    }
  }

  for (let i = 0; i < cols.length; i++) {
    if (colCells[i].every(visible => !visible)) {
      cols[i] = '0px'
    }
  }
  for (let i = 0; i < rows.length; i++) {
    if (rowCells[i].every(visible => !visible)) {
      rows[i] = '0px'
    }
  }

  return {
    columns: cols.join(' '),
    rows: rows.join(' '),
  }
}
