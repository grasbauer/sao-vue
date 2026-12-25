/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Notification menu behavior ported from Tryton's sao/src/notification.js.
import type { ActionValue } from '../actions/action'
import type { RpcObject } from '../protocol/codec'
import type { WorkspaceTabAttributes } from '../workspace/route'
import type { ShellSession } from './menu'

export interface UserNotification {
  readonly id: number
  readonly label: string
  readonly description: string
  readonly icon: string | null
  readonly unread: boolean
  readonly model: string | null
  readonly records: readonly number[]
  readonly hasRecords: boolean
  readonly action: number | ActionValue | null
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function ids(value: unknown): readonly number[] {
  return Array.isArray(value)
    ? value.filter((item): item is number => typeof item === 'number' && Number.isSafeInteger(item))
    : []
}

function action(value: unknown): number | ActionValue | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  return object(value) ? value as ActionValue : null
}

function notification(value: unknown): UserNotification | null {
  const row = object(value)
  const id = row?.id
  if (!row || typeof id !== 'number' || !Number.isSafeInteger(id)) return null
  return {
    id,
    label: text(row.label),
    description: text(row.description),
    icon: text(row.icon) || null,
    unread: Boolean(row.unread),
    model: text(row.model) || null,
    records: ids(row.records),
    hasRecords: Array.isArray(row.records),
    action: action(row.action),
  }
}

export async function getNotifications(session: ShellSession): Promise<UserNotification[]> {
  const result = await session.call({
    method: 'model.res.notification.get',
    params: [],
  })
  if (!Array.isArray(result)) return []
  return result.flatMap(row => {
    const parsed = notification(row)
    return parsed ? [parsed] : []
  })
}

export async function getNotificationCount(session: ShellSession): Promise<number> {
  const result = await session.call({
    method: 'model.res.notification.get_count',
    params: [],
  })
  return typeof result === 'number' && Number.isFinite(result) ? Math.max(0, result) : 0
}

export async function markNotificationRead(session: ShellSession, notificationId: number): Promise<void> {
  await session.call({
    method: 'model.res.notification.mark_read',
    params: [[notificationId]],
  })
}

export function notificationBadgeText(count: number): string {
  return count > 9 ? '9+' : String(count)
}

export function userNotificationCount(message: Readonly<Record<string, unknown>>): number | null {
  if (message.type !== 'user-notification' || typeof message.count !== 'number'
    || !Number.isFinite(message.count)) return null
  return Math.max(0, message.count)
}

export function userNotificationBodies(message: Readonly<Record<string, unknown>>): readonly string[] {
  return Array.isArray(message.content)
    ? message.content.filter((body): body is string => typeof body === 'string')
    : []
}

export function notificationTabAttributes(
  notification: UserNotification,
  context: RpcObject,
): WorkspaceTabAttributes | null {
  if (!notification.model || !notification.hasRecords) return null
  const attributes: WorkspaceTabAttributes = {
    model: notification.model,
    context: { ...context },
    domain: [['id', 'in', [...notification.records]]],
  }
  if (notification.records.length === 1) {
    attributes.res_id = notification.records[0]
    attributes.mode = ['form', 'tree']
  }
  return attributes
}

export function allNotificationsTabAttributes(
  context: RpcObject,
  userId: number,
): WorkspaceTabAttributes {
  return {
    model: 'res.notification',
    context: { ...context },
    domain: [['user', '=', userId]],
  }
}

export async function openNotification(
  session: ShellSession,
  notification: UserNotification,
  openTab: (attributes: WorkspaceTabAttributes) => void | Promise<void>,
  executeAction: (action: number | ActionValue) => void | Promise<void>,
): Promise<void> {
  const pending: Promise<void>[] = []
  const attributes = notificationTabAttributes(notification, session.context)
  if (attributes) pending.push(Promise.resolve(openTab(attributes)))
  if (notification.action) pending.push(Promise.resolve(executeAction(notification.action)))
  await Promise.all(pending)
  if (notification.unread) {
    void markNotificationRead(session, notification.id).catch(error => console.error(error))
  }
}
