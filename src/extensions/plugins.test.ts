// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import type { ToolbarScreenLike } from '../actions/tab'
import type { ModelAccessRights } from '../services/metadata'
import {
  installSaoCompatibility,
  installSaoModelAccessProvider,
  registerSaoTabOpener,
  saoPluginRegistry,
} from './compatibility'
import {
  collectPluginEntries,
  createTranslatePlugin,
  pluginActionData,
} from './plugins'
import type { SaoPlugin } from './plugins'

function access(rights?: Partial<ModelAccessRights>) {
  return {
    get: (model: string) => model === 'ir.translation' && rights
      ? { read: false, write: false, create: false, delete: false, ...rights }
      : undefined,
  }
}

describe('Translate view plugin ported from upstream plugins.js', () => {
  it('offers Translate view for read/write authorized translation access and opens its tab contract', () => {
    const openTab = vi.fn()
    const plugin = createTranslatePlugin({
      modelAccess: access({ read: true, write: true }),
      openTab,
    })

    const specs = plugin.get_plugins('party.party')
    expect(specs).toHaveLength(1)
    expect(specs[0][0]).toBe('Translate view')
    expect(specs[0][2]).toBeUndefined()

    specs[0][1]({
      model: 'party.party',
      model_context: null,
      id: 7,
      ids: [7],
      paths: [[7]],
    })
    expect(openTab).toHaveBeenCalledExactlyOnceWith({
      model: 'ir.translation',
      domain: [['model', '=', 'party.party']],
      mode: ['tree', 'form'],
      name: 'Translate view',
    })
  })

  it.each([
    ['read-only', { read: true, write: false }],
    ['write without read', { read: false, write: true }],
    ['fully denied', { read: false, write: false }],
  ])('denies Translate view for %s access', (_name, rights) => {
    const plugin = createTranslatePlugin({
      modelAccess: access(rights),
      openTab: vi.fn(),
    })
    expect(plugin.get_plugins('party.party')).toEqual([])
  })

  it('denies Translate view when access metadata is missing', () => {
    const plugin = createTranslatePlugin({
      modelAccess: access(),
      openTab: vi.fn(),
    })
    expect(plugin.get_plugins('party.party')).toEqual([])
  })

  it('lazily loads missing translation access once and announces availability', async () => {
    let rights: ModelAccessRights | undefined
    let finishLoad!: () => void
    const loading = new Promise<void>(resolve => { finishLoad = resolve })
    const provider = {
      get: (model: string) => model === 'ir.translation' ? rights : undefined,
      load: vi.fn(async (model: string) => {
        expect(model).toBe('ir.translation')
        await loading
        rights = { read: true, write: true, create: false, delete: false }
      }),
    }
    const accessChange = vi.fn()
    const plugin = createTranslatePlugin({
      modelAccess: provider,
      openTab: vi.fn(),
      onAccessChange: accessChange,
    })

    expect(plugin.get_plugins('party.party')).toEqual([])
    expect(plugin.get_plugins('party.party')).toEqual([])
    expect(provider.load).toHaveBeenCalledOnce()

    finishLoad()
    await vi.waitFor(() => expect(accessChange).toHaveBeenCalledOnce())
    expect(plugin.get_plugins('party.party').map(([name]) => name)).toEqual(['Translate view'])
  })
})

describe('plugin registry', () => {
  it('collects legacy get_plugins tuples and orders keywords as action, relate, print', () => {
    const handler = vi.fn()
    const plugin: SaoPlugin = {
      get_plugins: () => [
        ['Print plugin', handler, 'print'],
        ['Action plugin', handler],
        ['Relate plugin', handler, 'relate'],
      ],
    }
    expect(collectPluginEntries([plugin], 'party.party').map(entry => entry.name)).toEqual([
      'Action plugin',
      'Relate plugin',
      'Print plugin',
    ])
  })

  it('uses the upstream toolbar payload for plugin invocation', () => {
    const screen = {
      model: { name: 'party.party' },
      currentRecord: { id: 7 },
      selectedRecords: [{ id: 7 }, { id: 9 }],
      selectedPaths: [[7], [9]],
      localContext: { context_model: 'company.company' },
      context: {},
    } as ToolbarScreenLike
    expect(pluginActionData(screen)).toEqual({
      model: 'party.party',
      model_context: 'company.company',
      id: 7,
      ids: [7, 9],
      paths: [[7], [9]],
    })
  })
})

describe('legacy Sao compatibility object', () => {
  it('keeps plugins pushed before startup and dispatches Sao.Tab.create to the active workspace', async () => {
    const target: { Sao?: ReturnType<typeof installSaoCompatibility> } = {}
    const plugins: SaoPlugin[] = [{ get_plugins: () => [] }]
    target.Sao = { Plugins: plugins } as ReturnType<typeof installSaoCompatibility>
    const sao = installSaoCompatibility(target)
    expect(sao.Plugins).toBe(plugins)
    expect(sao.Plugins[0]).not.toBe(plugins[1])
    expect(sao.Plugins[0].get_plugins('party.party')).toEqual([])
    expect(saoPluginRegistry(target)).toBe(plugins)
    expect(sao.__version__).toBe('8.3.0')
    expect(sao.i18n.gettext('Translate view')).toBe('Translate view')

    installSaoModelAccessProvider(access({ read: true, write: true }))
    const translate = sao.Plugins[0].get_plugins('party.party')
    expect(translate.map(([name]) => name)).toEqual(['Translate view'])

    const openTab = vi.fn(() => Promise.resolve('tab'))
    const unregister = registerSaoTabOpener(openTab)
    translate[0][1]({
      model: 'party.party',
      model_context: null,
      id: 7,
      ids: [7],
      paths: [],
    })
    expect(openTab).toHaveBeenCalledExactlyOnceWith({
      model: 'ir.translation',
      domain: [['model', '=', 'party.party']],
      mode: ['tree', 'form'],
      name: 'Translate view',
    })
    await expect(sao.Tab.create({ model: 'custom.plugin' })).resolves.toBe('tab')
    expect(openTab).toHaveBeenLastCalledWith({ model: 'custom.plugin' })
    unregister()
  })
})
