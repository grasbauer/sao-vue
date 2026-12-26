/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view.js.
import type { ViewType } from './schema'

export function viewIdsFor(
  viewType: ViewType,
  attributes: Readonly<Record<string, unknown>>,
): string[] {
  const { mode, view_ids: viewIds } = attributes
  const modes = (typeof mode === 'string' && mode ? mode : 'tree,form').split(',')
  const ids = (typeof viewIds === 'string' ? viewIds : '').split(',')
  const index = modes.indexOf(viewType)
  return index >= 0 && index < ids.length ? [...ids.slice(index), ...ids.slice(0, index)] : []
}

interface Row {
  readonly record: { readonly id: number }
  readonly rows?: readonly Row[]
}

export function idPathToPath(
  tree: { readonly rows: readonly Row[] },
  idPath: readonly (number | string)[] | null | undefined,
): number[] {
  const path: number[] = []
  let rows = tree.rows
  for (const id of idPath ?? []) {
    const index = rows.findIndex(row => row.record.id === Number(id))
    if (index < 0) break
    path.push(index)
    rows = rows[index].rows ?? []
  }
  return path
}
