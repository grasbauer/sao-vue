/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { DateOnly } from '../core/values/temporal'
import { parseRpc } from '../protocol/codec'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { decodeLegacyPath } from '../workspace/route'
import { workspaceDeepLinkOpen } from '../workspace/router'
import { Workspace, WorkspaceTab } from '../workspace/tabs'
import { ActionDispatcher } from './action'
import type { ActionSession } from './action'
import { actionDeepLinkPorts } from './routes'

function rpcSession(
  handler: (request: RpcRequest) => RpcValue | Promise<RpcValue>,
  context: RpcObject = {},
): { session: ActionSession; calls: RpcRequest[] } {
  const calls: RpcRequest[] = []
  return {
    calls,
    session: {
      context,
      userId: 7,
      async call(request) {
        calls.push(request)
        return handler(request)
      },
    },
  }
}

describe('action deep-link ports', () => {
  it('routes wizard links through the injected wizard host with decoded payloads', async () => {
    const { session, calls } = rpcSession(() => {
      throw new Error('Unexpected RPC')
    })
    const openWizard = vi.fn()
    const dispatcher = new ActionDispatcher(session, { openWizard })
    const workspace = new Workspace(attributes => new WorkspaceTab(attributes))
    const open = workspaceDeepLinkOpen(workspace, actionDeepLinkPorts(dispatcher))
    const data = encodeURIComponent(JSON.stringify({
      ids: [1, 2],
      model: 'party.party',
      when: { __class__: 'date', year: 2024, month: 2, day: 29 },
      payload: { __class__: 'bytes', base64: 'AA==' },
    }))
    const link = decodeLegacyPath(
      `wizard/party.erase;data=${data}`
      + '&direct_print=true&name=%22Erase%20parties%22&window=true'
      + '&context=%7B%22company%22%3A2%7D',
    )
    if (!link) throw new Error('Expected a wizard link')

    await expect(open(link)).resolves.toBe(true)

    expect(calls).toHaveLength(0)
    expect(openWizard).toHaveBeenCalledOnce()
    const attributes = openWizard.mock.calls[0][0]
    expect(attributes).toMatchObject({
      icon: '',
      action: 'party.erase',
      data: { ids: [1, 2], model: 'party.party' },
      directPrint: true,
      name: 'Erase parties',
      window: true,
      context: { company: 2 },
    })
    expect(attributes.data.when).toBeInstanceOf(DateOnly)
    expect(attributes.data.payload).toEqual(Uint8Array.of(0))
  })

  it('routes report links into report generation and file download', async () => {
    const payload = parseRpc('["pdf",{"__class__":"bytes","base64":"AH+A/w=="},false,"Party labels"]')
    const { session, calls } = rpcSession(request => {
      expect(request.method).toBe('report.party.label.execute')
      return payload
    }, { language: 'en', company: 1 })
    const download = vi.fn()
    const dispatcher = new ActionDispatcher(session, { download })
    const workspace = new Workspace(attributes => new WorkspaceTab(attributes))
    const open = workspaceDeepLinkOpen(workspace, actionDeepLinkPorts(dispatcher))
    const link = decodeLegacyPath(
      'report/party.label;data=%7B%22ids%22%3A%5B1%2C2%5D%7D'
      + '&direct_print=true&context=%7B%22company%22%3A2%7D',
    )
    if (!link) throw new Error('Expected a report link')

    await expect(open(link)).resolves.toBe(true)

    expect(calls[0]).toMatchObject({
      method: 'report.party.label.execute',
      params: [[1, 2], { ids: [1, 2] }],
      context: { language: 'en', company: 2, direct_print: true },
    })
    expect(download).toHaveBeenCalledOnce()
    expect(download.mock.calls[0][0]).toEqual(Uint8Array.of(0, 127, 128, 255))
    expect(download.mock.calls[0][1]).toBe('Party labels.pdf')
  })
})
