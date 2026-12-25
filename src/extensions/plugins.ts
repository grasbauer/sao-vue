/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Plugin registry and Translate View behavior ported from Tryton's sao/src/plugins.js.
import type { Domain } from '../domain'
import type { Locale } from '../i18n/locale'
import { english } from '../i18n/locale'
import type { RpcValue } from '../protocol/codec'
import type { ModelAccessProvider } from '../services/metadata'
import { toolbarActionData } from '../actions/tab'
import type { ToolbarScreenLike } from '../actions/tab'
import type { WorkspaceTabAttributes } from '../workspace/route'

export type SaoPluginKeyword = 'action' | 'relate' | 'print'

export interface SaoPluginData {
  readonly model: string
  readonly model_context: string | null
  readonly id: number | null
  readonly ids: readonly number[]
  readonly paths: RpcValue
}

export type SaoPluginHandler = (data: SaoPluginData) => unknown
export type SaoPluginSpec = readonly [
  name: string,
  handler: SaoPluginHandler,
  keyword?: SaoPluginKeyword,
]

export interface SaoPlugin {
  get_plugins(model: string): readonly SaoPluginSpec[]
}

export type SaoPluginRegistry = SaoPlugin[]

export interface SaoPluginMenuEntry {
  readonly name: string
  readonly handler: SaoPluginHandler
  readonly keyword: SaoPluginKeyword
}

function pluginSpecs(plugin: SaoPlugin, model: string): readonly SaoPluginSpec[] {
  const legacy = plugin as SaoPlugin & {
    getPlugins?: (model: string) => readonly SaoPluginSpec[]
  }
  const getPlugins = plugin.get_plugins ?? legacy.getPlugins
  return getPlugins?.call(plugin, model) ?? []
}

export function collectPluginEntries(
  registry: readonly SaoPlugin[],
  model: string,
): readonly SaoPluginMenuEntry[] {
  const entries: SaoPluginMenuEntry[] = []
  for (const plugin of registry) {
    for (const spec of pluginSpecs(plugin, model)) {
      const [name, handler, keyword = 'action'] = spec
      if (typeof name === 'string' && typeof handler === 'function') {
        entries.push({ name, handler, keyword })
      }
    }
  }
  const rank = (keyword: SaoPluginKeyword) => ({ action: 0, relate: 1, print: 2 })[keyword] ?? 0
  return entries.sort((left, right) => rank(left.keyword) - rank(right.keyword))
}

export function pluginActionData(screen: ToolbarScreenLike): SaoPluginData {
  const data = toolbarActionData(screen, {})
  return {
    model: String(data.model),
    model_context: typeof data.model_context === 'string' ? data.model_context : null,
    id: typeof data.id === 'number' ? data.id : null,
    ids: Array.isArray(data.ids)
      ? data.ids.filter((id): id is number => typeof id === 'number')
      : [],
    paths: data.paths ?? [],
  }
}

export interface LazyModelAccessProvider extends ModelAccessProvider {
  load?(model: string): Promise<unknown>
}

export interface TranslatePluginOptions {
  readonly modelAccess: LazyModelAccessProvider
  readonly locale?: Locale
  readonly openTab: (attributes: WorkspaceTabAttributes) => unknown
  readonly onAccessChange?: () => void
}

export function createTranslatePlugin(options: TranslatePluginOptions): SaoPlugin {
  const locale = options.locale ?? english
  let loadingAccess = false
  const translationAccess = () => {
    const access = options.modelAccess.get('ir.translation')
    if (access === undefined && !loadingAccess && options.modelAccess.load) {
      loadingAccess = true
      void Promise.resolve(options.modelAccess.load('ir.translation'))
        .then(
          () => {
            loadingAccess = false
            if (options.modelAccess.get('ir.translation') !== undefined) options.onAccessChange?.()
          },
          () => { loadingAccess = false },
        )
    }
    return access
  }
  const translateView: SaoPluginHandler = data => {
    const domain = [['model', '=', data.model]] as Domain
    void options.openTab({
      model: 'ir.translation',
      domain,
      mode: ['tree', 'form'],
      name: locale.gettext('Translate view'),
    })
  }
  return {
    translate_view: translateView,
    get_plugins() {
      const access = translationAccess()
      if (access?.read && access.write) {
        return [[locale.gettext('Translate view'), translateView]]
      }
      return []
    },
  } as SaoPlugin & { translate_view: SaoPluginHandler }
}
