// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import type { RpcRequest } from '../../protocol/transport'
import { PreferencesController, reloadAfterPreferences } from './preferences'

const view = {
  type: 'form',
  view_id: 91,
  arch: '<form><field name="language"/><field name="date_format"/><field name="status_bar"/></form>',
  fields: {
    language: { name: 'language', type: 'char', string: 'Language' },
    date_format: { name: 'date_format', type: 'char', string: 'Date format' },
    status_bar: { name: 'status_bar', type: 'char', string: 'Status bar' },
  },
} as const

function setup(preferences: RpcObject = {
  language: 'en',
  date_format: '%d.%m.%Y',
  status_bar: 'Ada',
}) {
  const calls: RpcRequest[] = []
  const call = vi.fn(async (request: RpcRequest): Promise<RpcValue> => {
    calls.push(request)
    if (request.method === 'model.res.user.get_preferences_fields_view') return view
    if (request.method === 'model.res.user.get_preferences') return preferences
    if (request.method === 'model.res.user.set_preferences') return null
    throw new Error(`Unexpected RPC: ${request.method}`)
  })
  return { call, calls, session: { context: {}, call } }
}

describe('user preferences', () => {
  it('loads the server-defined form and preference values for the current user', async () => {
    const { calls, session } = setup()

    const controller = await PreferencesController.create(session, 7)
    await controller.open()

    expect(calls.map(request => request.method)).toEqual([
      'model.res.user.get_preferences_fields_view',
      'model.res.user.get_preferences',
    ])
    expect(calls[1].params).toEqual([false])
    expect(controller.screen.currentRecord?.id).toBe(7)
    expect(controller.screen.currentRecord?.fieldGetClient('language')).toBe('en')
    expect(controller.screen.currentRecord?.fieldGetClient('date_format')).toBe('%d.%m.%Y')
  })

  it('writes changed preference values through set_preferences and closes', async () => {
    const { calls, session } = setup()
    const controller = await PreferencesController.create(session, 7)
    await controller.open()
    await controller.screen.currentRecord?.fieldSetClient('status_bar', 'Ada Lovelace')

    expect(await controller.response('RESPONSE_OK')).toBe(true)

    const write = calls.find(request => request.method === 'model.res.user.set_preferences')
    expect(write?.params?.[0]).toEqual({ status_bar: 'Ada Lovelace' })
    expect(controller.destroyed).toBe(true)
  })

  it('reloads the session context before rebuilding menu and user preferences', async () => {
    const order: string[] = []
    const session = {
      async reloadContext() {
        order.push('context')
      },
    }

    await reloadAfterPreferences(session, async () => {
      order.push('menu')
    })

    expect(order).toEqual(['context', 'menu'])
  })
})
