/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Adapters from screen and form command ports to the action dispatcher.
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { ScreenCommandPorts } from '../screens/controller'
import type { FormActionPorts, LinkActionValue } from '../views/form/state'
import type { ActionDispatcher, ActionValue } from './action'

function actionData(data: { readonly model: string; readonly id: number; readonly ids: readonly number[] }): RpcObject {
  return { ...data } as RpcObject
}

function actionObject(value: RpcValue): ActionValue {
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)) {
    return value as ActionValue
  }
  throw new TypeError('Screen action responses must be action objects or action ids')
}

export function screenActionPorts(
  dispatcher: ActionDispatcher,
): Pick<ScreenCommandPorts, 'openKeyword' | 'executeAction'> {
  return {
    async openKeyword(keyword, data, context, warning) {
      await dispatcher.execKeyword(keyword, actionData(data), context, warning)
    },
    async executeAction(action, data, context) {
      await dispatcher.execute(
        typeof action === 'number' ? action : actionObject(action),
        actionData(data),
        context,
      )
    },
  }
}

export function formActionPorts(
  dispatcher: ActionDispatcher,
): Pick<FormActionPorts, 'executeAction' | 'loadAction'> {
  return {
    async executeAction(actionId, data, context) {
      await dispatcher.execute(actionId, actionData(data), context, true)
    },
    async loadAction(actionId, context) {
      return await dispatcher.getActionValue(actionId, context as RpcObject) as LinkActionValue
    },
  }
}
