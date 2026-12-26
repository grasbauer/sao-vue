/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */

export async function requestNotificationPermission(): Promise<void> {
  try {
    await globalThis.Notification?.requestPermission()
  } catch {
    // Some browsers expose Notifications but do not allow permission prompts.
  }
}

export function showNotification(title: string, body?: string | null): void {
  try {
    const Notification = globalThis.Notification
    if (Notification?.permission === 'granted') {
      new Notification(title, { body: body || '' })
    }
  } catch {
    // Some browsers expose Notifications but do not support this constructor.
  }
}
