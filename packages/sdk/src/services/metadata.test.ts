/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it } from 'vitest'
import type { RpcRequest, RpcTransport } from '../protocol/transport'
import type { RpcValue } from '../protocol/codec'
import {
  ModelAccess,
  ModelChat,
  ModelHistory,
  ModelName,
  ModelNotification,
} from './metadata'

function createMockTransport(
  handler: (request: RpcRequest) => RpcValue | Promise<RpcValue>,
): { transport: RpcTransport; calls: RpcRequest[] } {
  const calls: RpcRequest[] = []
  return {
    calls,
    transport: {
      async call(request: RpcRequest) {
        calls.push(request)
        return handler(request)
      },
    },
  }
}

describe('metadata caches (sao/src/common.js)', () => {
  it('batches ModelAccess lookups around the requested model and caches hits', async () => {
    const models = ['a.m0', 'a.m1', 'a.m2', 'a.m3', 'a.m4', 'a.m5']
    const { transport, calls } = createMockTransport(request => {
      if (request.method === 'model.ir.model.list_models') return models
      if (request.method === 'model.ir.model.access.get_access') {
        const batch = request.params?.[0] as string[]
        return Object.fromEntries(
          batch.map(name => [
            name,
            { read: true, write: name === 'a.m3', create: false, delete: false },
          ]),
        )
      }
      throw new Error(`Unexpected method: ${request.method}`)
    })

    const access = new ModelAccess(transport, 4)
    const rights = await access.load('a.m3')
    expect(rights).toEqual({ read: true, write: true, create: false, delete: false })
    expect(calls.map(c => c.method)).toEqual([
      'model.ir.model.list_models',
      'model.ir.model.access.get_access',
    ])
    // Batch window of size 4 around index 3: slice(1, 5) -> a.m1..a.m4
    expect(calls[1].params).toEqual([['a.m1', 'a.m2', 'a.m3', 'a.m4']])

    // Cached sibling hits without extra RPC
    expect(await access.load('a.m2')).toEqual({
      read: true,
      write: false,
      create: false,
      delete: false,
    })
    expect(calls).toHaveLength(2)

    await access.load('a.unknown')
    expect(access.get('a.m3')).toBeDefined()

    // refresh=true clears cached access; refreshing only the model list preserves it
    await access.loadModels(false)
    expect(access.get('a.m3')).toBeDefined()
    await access.loadModels(true)
    expect(access.get('a.m3')).toBeUndefined()

    let releaseModels!: (models: string[]) => void
    const pendingModels = new Promise<string[]>(resolve => { releaseModels = resolve })
    const { transport: concurrentTransport, calls: concurrentCalls } = createMockTransport(request => {
      if (request.method === 'model.ir.model.list_models') return pendingModels
      if (request.method === 'model.ir.model.access.get_access') {
        return { 'party.party': { read: true, write: true, create: true, delete: true } }
      }
      throw new Error(`Unexpected method: ${request.method}`)
    })
    const concurrentAccess = new ModelAccess(concurrentTransport)
    const preload = concurrentAccess.loadModels()
    const lookup = concurrentAccess.load('party.party')
    releaseModels(['party.party'])
    await preload
    await lookup
    expect(concurrentAccess.get('party.party')).toMatchObject({ create: true })
    expect(concurrentCalls.filter(call => call.method === 'model.ir.model.list_models')).toHaveLength(1)
  })

  it('falls back to read-only access when get_access fails', async () => {
    const { transport } = createMockTransport((request): RpcValue => {
      if (request.method === 'model.ir.model.list_models') return ['party.party']
      throw new Error('RPC down')
    })

    const access = new ModelAccess(transport)
    const rights = await access.load('party.party')
    expect(rights).toEqual({ read: true, write: false, create: false, delete: false })
    expect(access.get('party.party')).toEqual(rights)
  })

  it('loads ModelHistory, ModelName, ModelNotification, and ModelChat caches', async () => {
    const { transport, calls: transportCalls } = createMockTransport((request): RpcValue => {
      switch (request.method) {
        case 'model.ir.model.list_history':
          return ['sale.sale']
        case 'model.ir.model.get_names':
          return { 'party.party': 'Party' }
        case 'model.ir.model.get_notification':
          return { 'sale.sale': ['party', 'lines'] }
        case 'model.ir.chat.channel.get_models':
          return [['sale.sale', 'Sale'], ['party.party', 'Party']]
        default:
          throw new Error(`Unexpected method: ${request.method}`)
      }
    })

    const history = new ModelHistory(transport)
    await history.loadHistory()
    expect(history.includes('sale.sale')).toBe(true)
    expect(history.includes('party.party')).toBe(false)

    const names = new ModelName(transport)
    await names.loadNames()
    expect(names.get('party.party')).toBe('Party')
    expect(names.get('unknown.model')).toBe('')
    names.clear()
    expect(names.get('party.party')).toBe('')

    const notifications = new ModelNotification(transport)
    expect(notifications.loaded).toBe(false)
    await notifications.loadNames()
    expect(notifications.loaded).toBe(true)
    expect(notifications.get('sale.sale')).toEqual(['party', 'lines'])
    expect(notifications.get('other')).toEqual([])

    const chat = new ModelChat(transport)
    await chat.loadNames()
    expect(chat.hasOwn('sale.sale')).toBe(true)
    expect(chat.hasOwn('ir.ui.menu')).toBe(false)
    const chatCalls = transportCalls.filter(call => call.method === 'model.ir.chat.channel.get_models')
    await chat.loadNames()
    expect(transportCalls.filter(call => call.method === 'model.ir.chat.channel.get_models')).toEqual(chatCalls)
    chat.clear()
    expect(chat.hasOwn('sale.sale')).toBe(false)
  })
})
