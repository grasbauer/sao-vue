/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Browser-global compatibility surface used by legacy custom.js scripts.
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { WorkspaceTabAttributes } from '../workspace/route'
import { createTranslatePlugin } from './plugins'
import type { LazyModelAccessProvider, SaoPluginRegistry } from './plugins'

export interface SaoCompatibility {
  __version__: string
  Plugins: SaoPluginRegistry
  i18n: Pick<Locale, 'gettext' | 'ngettext'>
  Tab: {
    create(attributes: WorkspaceTabAttributes): Promise<unknown>
  }
  [key: string]: unknown
}

export interface SaoCompatibilityWindow {
  Sao?: SaoCompatibility
}

type TabOpener = (attributes: WorkspaceTabAttributes) => unknown | Promise<unknown>

const fallbackRegistry: SaoPluginRegistry = []
const tabOpeners: TabOpener[] = []
const registryListeners = new Set<() => void>()
const observableRegistries = new WeakSet<object>()
let compatibilityLocale = english
let activeModelAccess: LazyModelAccessProvider | null = null

const dynamicLocale: Locale = {
  language: 'en',
  direction: 'ltr',
  gettext: (message, ...values) => compatibilityLocale.gettext(message, ...values),
  ngettext: (singular, plural, count, ...values) => compatibilityLocale.ngettext(singular, plural, count, ...values),
}

export function installSaoModelAccessProvider(provider: LazyModelAccessProvider): void {
  activeModelAccess = provider
}

function notifyPluginRegistryChanged(): void {
  for (const listener of registryListeners) listener()
}

export function subscribeSaoPluginRegistry(listener: () => void): () => void {
  registryListeners.add(listener)
  return () => { registryListeners.delete(listener) }
}

function observePluginRegistry(registry: SaoPluginRegistry): void {
  if (observableRegistries.has(registry)) return
  observableRegistries.add(registry)
  const push = registry.push
  Object.defineProperty(registry, 'push', {
    configurable: true,
    writable: true,
    value: function pushAndNotify(this: SaoPluginRegistry, ...plugins: SaoPluginRegistry) {
      const result = push.apply(this, plugins)
      notifyPluginRegistryChanged()
      return result
    },
  })
}

export function registerSaoTabOpener(opener: TabOpener): () => void {
  tabOpeners.push(opener)
  return () => {
    const index = tabOpeners.lastIndexOf(opener)
    if (index >= 0) tabOpeners.splice(index, 1)
  }
}

async function createTab(attributes: WorkspaceTabAttributes): Promise<unknown> {
  return tabOpeners.at(-1)?.(attributes) ?? null
}

const translatePlugin = createTranslatePlugin({
  modelAccess: {
    get: model => activeModelAccess?.get(model),
    load: model => activeModelAccess?.load?.(model) ?? Promise.resolve(),
  },
  locale: dynamicLocale,
  openTab: attributes => createTab(attributes),
  onAccessChange: notifyPluginRegistryChanged,
})

export function installSaoCompatibility(
  target: SaoCompatibilityWindow,
  locale: Locale = english,
): SaoCompatibility {
  const existing = target.Sao ?? ({} as SaoCompatibility)
  existing.__version__ = typeof existing.__version__ === 'string' ? existing.__version__ : '8.3.0'
  existing.Plugins = Array.isArray(existing.Plugins) ? existing.Plugins : []
  if (!existing.Plugins.includes(translatePlugin)) existing.Plugins.unshift(translatePlugin)
  observePluginRegistry(existing.Plugins)
  compatibilityLocale = locale
  dynamicLocale.language = locale.language
  dynamicLocale.direction = locale.direction
  existing.i18n = {
    gettext: (message, ...values) => locale.gettext(message, ...values),
    ngettext: (singular, plural, count, ...values) => locale.ngettext(singular, plural, count, ...values),
  }
  existing.Tab = {
    ...(existing.Tab ?? {}),
    create: createTab,
  }
  target.Sao = existing
  notifyPluginRegistryChanged()
  return existing
}

export function saoPluginRegistry(target?: SaoCompatibilityWindow): SaoPluginRegistry {
  const registry = target?.Sao?.Plugins
  return Array.isArray(registry) ? registry : fallbackRegistry
}
