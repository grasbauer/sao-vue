/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import {
  allNotificationsTabAttributes,
  getNotificationCount,
  getNotifications,
  notificationBadgeText,
  notificationTabAttributes,
  openNotification,
  userNotificationBodies,
  userNotificationCount,
} from './notification-menu'
import type { UserNotification } from './notification-menu'

function session(result: (request: RpcRequest) => RpcValue | Promise<RpcValue>) {
  return {
    database: 'fixture',
    context: { language: 'en', company: 1 } as RpcObject,
    userId: 12,
    call: vi.fn(async request => result(request)),
  }
}

function notification(overrides: Partial<UserNotification> = {}): UserNotification {
  return {
    id: 7,
    label: 'A label',
    description: 'A description',
    icon: null,
    unread: true,
    model: 'party.party',
    records: [4],
    hasRecords: true,
    action: null,
    ...overrides,
  }
}

describe('notification menu service', () => {
  it('loads notifications with the upstream RPC and normalizes display fields', async () => {
    const rpc = session(request => {
      expect(request).toMatchObject({ method: 'model.res.notification.get', params: [] })
      return [
        {
          id: 7,
          label: 'Label',
          description: 'Description',
          icon: 'tryton-notification-on',
          unread: true,
          model: 'party.party',
          records: [4],
          action: 12,
        },
        { id: 8, label: 'Empty', description: '', unread: false },
        { id: 'invalid', label: 'Skipped' },
      ] as unknown as RpcValue
    })
    expect(await getNotifications(rpc)).toEqual([
      {
        id: 7,
        label: 'Label',
        description: 'Description',
        icon: 'tryton-notification-on',
        unread: true,
        model: 'party.party',
        records: [4],
        hasRecords: true,
        action: 12,
      },
      {
        id: 8,
        label: 'Empty',
        description: '',
        icon: null,
        unread: false,
        model: null,
        records: [],
        hasRecords: false,
        action: null,
      },
    ])
  })

  it('gets the unread count and formats the badge like upstream', async () => {
    const rpc = session(request => {
      expect(request).toMatchObject({ method: 'model.res.notification.get_count', params: [] })
      return 10
    })
    expect(await getNotificationCount(rpc)).toBe(10)
    expect(notificationBadgeText(1)).toBe('1')
    expect(notificationBadgeText(9)).toBe('9')
    expect(notificationBadgeText(10)).toBe('9+')
  })

  it('builds record tabs for one or many records and for all user notifications', () => {
    const context = { language: 'en' } as RpcObject
    expect(notificationTabAttributes(notification(), context)).toEqual({
      model: 'party.party',
      context,
      domain: [['id', 'in', [4]]],
      res_id: 4,
      mode: ['form', 'tree'],
    })
    expect(notificationTabAttributes(notification({ records: [4, 5] }), context)).toEqual({
      model: 'party.party',
      context,
      domain: [['id', 'in', [4, 5]]],
    })
    expect(notificationTabAttributes(notification({ hasRecords: false, records: [] }), context)).toBeNull()
    expect(allNotificationsTabAttributes(context, 12)).toEqual({
      model: 'res.notification',
      context,
      domain: [['user', '=', 12]],
    })
  })

  it('opens records and actions before marking an unread notification read', async () => {
    const calls: string[] = []
    const rpc = session(request => {
      calls.push(`${request.method}:${JSON.stringify(request.params)}`)
      return null
    })
    const action = { id: 20, type: 'ir.action.act_window', name: 'Action' }
    const openTab = vi.fn(async () => { calls.push('open-tab') })
    const executeAction = vi.fn(async () => { calls.push('execute-action') })
    await openNotification(
      rpc,
      notification({ records: [4, 5], action }),
      openTab,
      executeAction,
    )
    expect(openTab).toHaveBeenCalledWith({
      model: 'party.party',
      context: rpc.context,
      domain: [['id', 'in', [4, 5]]],
    })
    expect(executeAction).toHaveBeenCalledWith(action)
    await vi.waitFor(() => {
      expect(calls).toContain('model.res.notification.mark_read:[[7]]')
    })
    expect(calls.indexOf('model.res.notification.mark_read:[[7]]')).toBeGreaterThan(calls.indexOf('open-tab'))
    expect(calls.indexOf('model.res.notification.mark_read:[[7]]')).toBeGreaterThan(calls.indexOf('execute-action'))
  })

  it('does not mark read notifications read again', async () => {
    const rpc = session(() => null)
    const openTab = vi.fn()
    await openNotification(rpc, notification({ unread: false }), openTab, vi.fn())
    expect(rpc.call).not.toHaveBeenCalled()
  })

  it('parses user-notification bus messages for count and browser bodies', () => {
    const message = {
      type: 'user-notification',
      count: 3,
      content: ['First', 'Second', 3],
    }
    expect(userNotificationCount(message)).toBe(3)
    expect(userNotificationBodies(message)).toEqual(['First', 'Second'])
    expect(userNotificationCount({ type: 'user-notification', count: '3' })).toBeNull()
    expect(userNotificationCount({ type: 'notification', count: 3 })).toBeNull()
    expect(userNotificationBodies({ type: 'user-notification' })).toEqual([])
  })
})
