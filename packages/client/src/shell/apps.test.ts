/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { createSidebarAppAccessLoader, filterPermittedSidebarApps, SidebarAppRegistry } from './apps'
import type { SidebarAppEntry } from './apps'
import type { RpcRequest, RpcTransport } from '@sao-vue/sdk'

function entry(id: string, permissions?: SidebarAppEntry['permissions']): SidebarAppEntry {
  return { id, name: id, permissions, open: vi.fn() }
}

describe('sidebar app registry', () => {
  it('registers entries once and unregisters them through the returned disposer', () => {
    const registry = new SidebarAppRegistry()
    const listener = vi.fn()
    const disposeListener = registry.subscribe(listener)
    const inventory = entry('inventory')
    const unregister = registry.register(inventory)

    expect(registry.entries).toEqual([inventory])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(() => registry.register(inventory)).toThrow('already registered')

    unregister()
    unregister()
    expect(registry.entries).toEqual([])
    expect(listener).toHaveBeenCalledTimes(2)
    disposeListener()
  })

  it('filters entries by required Tryton group ids from the session context', async () => {
    const access = { load: vi.fn() }
    const entries = [
      entry('open'),
      entry('stock-user', { groups: [10] }),
      entry('stock-admin', { groups: [10, 11] }),
    ]

    await expect(filterPermittedSidebarApps(entries, { groups: [10], access }))
      .resolves.toEqual([entries[0], entries[1]])
    await expect(filterPermittedSidebarApps(entries, { groups: [10, 11], access }))
      .resolves.toEqual(entries)
    expect(access.load).not.toHaveBeenCalled()
  })

  it('passes group gates for Tryton administrators', async () => {
    const access = { load: vi.fn() }
    const entries = [entry('stock-admin', { groups: [10, 11] })]

    await expect(filterPermittedSidebarApps(entries, { groups: [], administrator: true, access }))
      .resolves.toEqual(entries)
  })

  it('checks model access strictly against installed models', async () => {
    const calls: string[] = []
    const transport: RpcTransport = {
      call: vi.fn(async (request: RpcRequest) => {
        calls.push(request.method)
        if (request.method === 'model.ir.model.list_models') return ['stock.location']
        if (request.method === 'model.ir.model.access.get_access') {
          return {
            'stock.location': { read: true, write: true, create: false, delete: false },
          }
        }
        return null
      }),
    }
    const access = createSidebarAppAccessLoader(transport)

    await expect(access.load('stock.missing')).resolves.toBeUndefined()
    expect(calls).toEqual(['model.ir.model.list_models'])

    const expected = { read: true, write: true, create: false, delete: false }
    await expect(access.load('stock.location')).resolves.toEqual(expected)
    await expect(access.load('stock.location')).resolves.toEqual(expected)
    expect(calls).toEqual([
      'model.ir.model.list_models',
      'model.ir.model.access.get_access',
    ])
  })

  it('filters entries by required model access operations', async () => {
    const rights = {
      'stock.inventory': { read: true, write: false, create: false, delete: false },
      'stock.location': { read: true, write: true, create: true, delete: false },
    }
    const access = {
      load: vi.fn(async (model: string) => rights[model as keyof typeof rights]),
    }
    const entries = [
      entry('read-inventory', { models: [{ model: 'stock.inventory', read: true }] }),
      entry('write-inventory', { models: [{ model: 'stock.inventory', read: true, write: true }] }),
      entry('write-location', { models: [{ model: 'stock.location', write: true }] }),
      entry('missing-model', { models: [{ model: 'stock.missing', read: true }] }),
    ]

    await expect(filterPermittedSidebarApps(entries, { groups: [], access }))
      .resolves.toEqual([entries[0], entries[2]])
    expect(access.load).toHaveBeenCalledWith('stock.inventory')
    expect(access.load).toHaveBeenCalledWith('stock.location')
  })
})
