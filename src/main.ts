import { createApp, h } from 'vue'
import App from './App.vue'
import { handleServiceCallback } from './auth/browser'
import SessionGate from './auth/SessionGate.vue'
import { installSaoCompatibility } from './extensions/compatibility'
import type { SaoCompatibilityWindow } from './extensions/compatibility'
import { prioritizeCustomStyle } from './extensions/customization'
import { createDynamicLocale, loadLocale } from './i18n/locale'
import { requestNotificationPermission } from './services/notifications'

if (!handleServiceCallback(window)) {
  installSaoCompatibility(window as unknown as SaoCompatibilityWindow)
  prioritizeCustomStyle(document)
  void requestNotificationPermission()
  const locale = createDynamicLocale(await loadLocale(navigator.language))
  installSaoCompatibility(window as unknown as SaoCompatibilityWindow, locale)
  document.documentElement.lang = locale.language
  document.documentElement.dir = locale.direction
  createApp({
    render: () => h(App, { locale }, () => h(SessionGate, { locale })),
  }).mount('#app')
}
