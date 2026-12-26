import { afterEach, expect, test, vi } from 'vitest'
import { requestNotificationPermission, showNotification } from './notifications'

afterEach(() => vi.unstubAllGlobals())

test('displays notifications only when browser permission is granted', () => {
  const Notification = vi.fn(function () {})
  vi.stubGlobal('Notification', Object.assign(Notification, { permission: 'default' }))
  showNotification('Reminder')
  Object.assign(Notification, { permission: 'denied' })
  showNotification('Reminder')
  expect(Notification).not.toHaveBeenCalled()
  Object.assign(Notification, { permission: 'granted' })
  showNotification('Reminder', 'Hello')
  showNotification('No body')
  expect(Notification.mock.calls).toEqual([
    ['Reminder', { body: 'Hello' }],
    ['No body', { body: '' }],
  ])
})

test('delegates permission requests to the browser and tolerates rejected prompts', async () => {
  const requestPermission = vi.fn().mockResolvedValueOnce('denied').mockRejectedValueOnce(new Error('Blocked'))
  vi.stubGlobal('Notification', { requestPermission })
  await requestNotificationPermission()
  await expect(requestNotificationPermission()).resolves.toBeUndefined()
  expect(requestPermission).toHaveBeenCalledTimes(2)
})

test('does nothing when the browser API or native constructor is unavailable', async () => {
  vi.stubGlobal('Notification', undefined)
  expect(() => showNotification('Reminder')).not.toThrow()
  await expect(requestNotificationPermission()).resolves.toBeUndefined()

  const Notification = vi.fn(function () { throw new TypeError('Use a service worker') })
  vi.stubGlobal('Notification', Object.assign(Notification, { permission: 'granted' }))
  expect(() => showNotification('Reminder')).not.toThrow()
  expect(Notification).toHaveBeenCalledOnce()
})
