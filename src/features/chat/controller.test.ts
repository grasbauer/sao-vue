/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { DateTime } from '../../core/values/temporal'
import type { RpcValue } from '../../protocol/codec'
import type { RpcRequest, RpcTransport } from '../../protocol/transport'
import { ChatChannelClient, RecordChatController } from './controller'
import type { ChatBus, ChatFollower } from './controller'

const timestamp = DateTime.fromUTC({ year: 2026, month: 11, day: 17, hour: 10, minute: 30 })

function rpc(handler: (request: RpcRequest) => RpcValue | Promise<RpcValue>) {
  const calls: RpcRequest[] = []
  const transport: RpcTransport = {
    async call(request) {
      calls.push(request)
      return handler(request)
    },
  }
  return { calls, transport }
}

describe('chat channel client', () => {
  it('posts public and internal messages and reads channel messages', async () => {
    const { calls, transport } = rpc(request => {
      if (request.method === 'model.ir.chat.channel.get') {
        return [{
          id: 9, timestamp, user: 4, author: 'Alice', avatar_url: '/avatar',
          content: 'Hello', audience: 'public',
        }]
      }
      return null
    })
    const client = new ChatChannelClient(transport, () => 'alice')

    await client.post('party.party,1', 'Hello', false)
    await client.post('party.party,1', 'Secret', true)
    expect(calls[0]).toEqual({
      method: 'model.ir.chat.channel.post',
      params: ['party.party,1', 'Hello', 'public'], context: {},
    })
    expect(calls[1]).toEqual({
      method: 'model.ir.chat.channel.post',
      params: ['party.party,1', 'Secret', 'internal'], context: {},
    })

    await expect(client.getMessages('party.party,1')).resolves.toEqual([{
      id: 9, timestamp, user: 4, author: 'Alice', avatarUrl: '/avatar',
      content: 'Hello', audience: 'public',
    }])
    expect(calls[2]).toEqual({
      method: 'model.ir.chat.channel.get',
      params: ['party.party,1'], context: {},
    })
  })

  it('searches followers and excludes the current user like upstream', async () => {
    const { calls, transport } = rpc(() => [
      { type: 'user', key: 'alice', name: 'Alice', avatar_url: null },
      { type: 'user', key: 'bob', name: 'Bob', avatar_url: '/bob' },
      { type: 'email', key: 'list@example.org', name: 'list@example.org', avatar_url: null },
    ])
    const client = new ChatChannelClient(transport, () => 'alice')

    await expect(client.searchFollowers('party.party,1', 'bo')).resolves.toEqual([
      { type: 'user', key: 'bob', name: 'Bob', avatarUrl: '/bob' },
      { type: 'email', key: 'list@example.org', name: 'list@example.org', avatarUrl: null },
    ])
    expect(calls[0]).toEqual({
      method: 'model.ir.chat.channel.search_followers',
      params: ['party.party,1', 'bo'], context: {},
    })
    expect(await client.searchFollowers('party.party,1', '')).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('uses the user and email subscribe and unsubscribe RPC variants', async () => {
    const { calls, transport } = rpc(() => null)
    const client = new ChatChannelClient(transport, () => 'alice')
    const user: ChatFollower = { type: 'user', key: 'bob', name: 'Bob', avatarUrl: null }
    const email: ChatFollower = { type: 'email', key: 'list@example.org', name: 'List', avatarUrl: null }

    await client.addFollower('party.party,1', user)
    await client.addFollower('party.party,1', email)
    await client.removeFollower('party.party,1', user)
    await client.removeFollower('party.party,1', email)
    await client.subscribe('party.party,1')
    await client.unsubscribe('party.party,1')

    expect(calls.map(call => [call.method, call.params])).toEqual([
      ['model.ir.chat.channel.subscribe', ['party.party,1', 'bob']],
      ['model.ir.chat.channel.subscribe_email', ['party.party,1', 'list@example.org']],
      ['model.ir.chat.channel.unsubscribe', ['party.party,1', 'bob']],
      ['model.ir.chat.channel.unsubscribe_email', ['party.party,1', 'list@example.org']],
      ['model.ir.chat.channel.subscribe', ['party.party,1']],
      ['model.ir.chat.channel.unsubscribe', ['party.party,1']],
    ])
    expect(calls.every(call => call.context && Object.keys(call.context).length === 0)).toBe(true)
  })
})

describe('record chat controller', () => {
  function bus(listening = true) {
    const callbacks = new Map<string, (message: unknown) => void>()
    const mock: ChatBus & {
      callbacks: Map<string, (message: unknown) => void>
      register: ReturnType<typeof vi.fn>
      unregister: ReturnType<typeof vi.fn>
    } = {
      listening,
      callbacks,
      register: vi.fn((channel: string, callback: (message: unknown) => void) => {
        callbacks.set(channel, callback)
      }),
      unregister: vi.fn((channel: string) => {
        callbacks.delete(channel)
      }),
    }
    return mock
  }

  function controllerFixture(listening = true) {
    const { calls, transport } = rpc(request => {
      switch (request.method) {
        case 'model.ir.chat.channel.get':
          return [{ id: 1, timestamp, user: null, author: '', content: 'Alice joined', audience: 'public' }]
        case 'model.ir.chat.channel.get_followers':
          return [
            { type: 'user', key: 'alice', name: 'Alice', avatar_url: null },
            { type: 'email', key: 'list@example.org', name: 'List', avatar_url: null },
          ]
        default:
          return null
      }
    })
    const client = new ChatChannelClient(transport, () => 'alice')
    const chatBus = bus(listening)
    const controller = new RecordChatController('party.party,1', client, chatBus)
    return { calls, controller, chatBus }
  }

  it('registers its bus channel, refreshes messages and followers, and unregisters on dispose', async () => {
    const { calls, controller, chatBus } = controllerFixture()
    expect(chatBus.register).toHaveBeenCalledWith('chat:party.party,1', controller.notify)

    await controller.open()
    expect(controller.messages).toHaveLength(1)
    expect(controller.followers).toHaveLength(2)
    expect(controller.subscribed).toBe(true)

    controller.messages = []
    chatBus.callbacks.get('chat:party.party,1')?.({ type: 'message' })
    await vi.waitFor(() => expect(controller.messages).toHaveLength(1))
    expect(calls.filter(call => call.method === 'model.ir.chat.channel.get')).toHaveLength(2)

    controller.dispose()
    expect(chatBus.unregister).toHaveBeenCalledWith('chat:party.party,1', controller.notify)
  })

  it('refreshes after posting only when the bus is not listening', async () => {
    const offline = controllerFixture(false)
    await offline.controller.sendMessage('Offline', true)
    expect(offline.calls.map(call => call.method)).toEqual([
      'model.ir.chat.channel.post',
      'model.ir.chat.channel.get',
    ])
    await vi.waitFor(() => expect(offline.controller.messages).toHaveLength(1))

    const online = controllerFixture(true)
    await online.controller.sendMessage('Online', false)
    expect(online.calls.map(call => call.method)).toEqual(['model.ir.chat.channel.post'])
    expect(online.controller.sending).toBe(false)
  })

  it('does not report a post as failed when only the offline refresh fails', async () => {
    const refreshError = new Error('history unavailable')
    const { transport } = rpc(request => {
      if (request.method === 'model.ir.chat.channel.get') throw refreshError
      return null
    })
    const client = new ChatChannelClient(transport, () => 'alice')
    const chatBus = bus(false)
    const controller = new RecordChatController('party.party,1', client, chatBus)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      await expect(controller.sendMessage('Posted once', false)).resolves.toBeUndefined()
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith(refreshError))
    } finally {
      consoleError.mockRestore()
    }
  })

  it('updates the current user subscription state through self subscribe RPCs', async () => {
    const { calls, controller } = controllerFixture()
    await controller.setSubscribed(true)
    expect(controller.subscribed).toBe(true)
    await controller.setSubscribed(false)
    expect(controller.subscribed).toBe(false)
    expect(calls.map(call => [call.method, call.params])).toEqual([
      ['model.ir.chat.channel.subscribe', ['party.party,1']],
      ['model.ir.chat.channel.unsubscribe', ['party.party,1']],
    ])
  })
})
