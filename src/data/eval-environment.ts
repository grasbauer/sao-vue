/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/common.js (EvalEnvironment); see COPYRIGHT and LICENSE.
import type { DataRecordLike } from './types'

export type EvalType = 'eval' | 'on_change'

export interface EvalEnvironment extends Record<string, unknown> {
  id: number
  get(item: string, defaultValue?: unknown): unknown
}

export function createEvalEnvironment(
  record: DataRecordLike,
  evalType: EvalType = 'eval',
): EvalEnvironment {
  const environment: Record<string, unknown> = evalType === 'eval'
    ? { ...record.getEval() }
    : Object.fromEntries(
        Object.entries(record.model.fields).map(([key, field]) => [
          key,
          field.getOnChangeValue(record),
        ]),
      )

  environment.id = record.id

  if (record.group.parent) {
    const parentRecord = record.group.parent
    Object.defineProperty(environment, `_parent_${record.group.parentName}`, {
      enumerable: true,
      configurable: true,
      get() {
        return createEvalEnvironment(parentRecord, evalType)
      },
    })
  }

  environment.get = function get(this: Record<string, unknown>, item: string, defaultValue?: unknown) {
    if (Object.hasOwn(this, item)) return this[item]
    return defaultValue
  }

  return environment as EvalEnvironment
}
