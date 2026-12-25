/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Connects legacy wizard/report deep links to the action dispatcher ports.
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { WorkspaceDeepLinkOpenPorts } from '../workspace/router'
import type { ActionDispatcher } from './action'

function objectValue(value: RpcValue): RpcObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)
    ? value as RpcObject
    : {}
}

export function actionDeepLinkPorts(dispatcher: ActionDispatcher): WorkspaceDeepLinkOpenPorts {
  return {
    async openWizard(link) {
      await dispatcher.openWizard({
        icon: '',
        action: link.action,
        data: objectValue(link.data) as Record<string, RpcValue>,
        directPrint: link.directPrint,
        name: typeof link.name === 'string' ? link.name : '',
        window: link.window === true,
        context: objectValue(link.context),
      })
    },
    async openReport(link) {
      await dispatcher.execReport({
        name: link.name,
        data: objectValue(link.data),
        directPrint: link.directPrint,
        context: objectValue(link.context),
      })
    },
  }
}
