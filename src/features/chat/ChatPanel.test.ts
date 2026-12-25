// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DateTime } from '../../core/values/temporal'
import type { RpcValue } from '../../protocol/codec'
import type { RpcRequest, RpcTransport } from '../../protocol/transport'
import ChatPanel from './ChatPanel.vue'
import { ChatChannelClient, RecordChatController } from './controller'
import type { ChatBus } from './controller'

const timestamp = DateTime.fromUTC({ year: 2026, month: 11, day: 17, hour: 10, minute: 30 })

function chatFixture(handler?: (request: RpcRequest) => RpcValue | Promise<RpcValue>, listening = false) {
  const calls: RpcRequest[] = []
  const transport: RpcTransport = {
    async call(request) {
      calls.push(request)
      if (handler) return handler(request)
      switch (request.method) {
        case 'model.ir.chat.channel.get':
          return [
            {
              id: 1, timestamp, user: 4, author: 'Alice', avatar_url: '/alice.png',
              content: 'Public hello', audience: 'public',
            },
            {
              id: 2, timestamp, user: 4, author: 'Alice', avatar_url: null,
              content: 'Internal note', audience: 'internal',
            },
            {
              id: 3, timestamp, user: null, author: '', avatar_url: null,
              content: 'Alice joined', audience: 'public',
            },
          ]
        case 'model.ir.chat.channel.get_followers':
          return [
            { type: 'user', key: 'alice', name: 'Alice', avatar_url: null },
            { type: 'email', key: 'list@example.org', name: 'list@example.org', avatar_url: null },
          ]
        case 'model.ir.chat.channel.search_followers':
          return [{ type: 'email', key: 'new@example.org', name: 'new@example.org', avatar_url: null }]
        default:
          return null
      }
    },
  }
  const bus: ChatBus = {
    listening,
    register: vi.fn(),
    unregister: vi.fn(),
  }
  const client = new ChatChannelClient(transport, () => 'alice')
  const controller = new RecordChatController('party.party,1', client, bus)
  return { bus, calls, controller }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('chat panel', () => {
  it('renders user, internal and system messages with upstream content classes', async () => {
    const { controller } = chatFixture()
    const wrapper = mount(ChatPanel, { props: { controller } })
    await flushPromises()

    const messages = wrapper.findAll('.chat-message')
    expect(messages).toHaveLength(3)
    expect(messages[0].text()).toContain('Alice')
    expect(messages[0].text()).toContain('Public hello')
    expect(messages[0].find('.chat-content-public').exists()).toBe(true)
    expect(messages[1].find('.chat-content-internal').exists()).toBe(true)
    expect(messages[2].classes()).toContain('system-message')
    expect(messages[2].text()).toContain('Alice joined')
    expect(wrapper.get('input[placeholder="Add a follower"]').attributes('title'))
      .toBe('Subscribe a follower to this channel')
  })

  it('uses the session date format for message timestamps', async () => {
    const { controller } = chatFixture()
    const wrapper = mount(ChatPanel, { props: { controller, localeDateFormat: '%d/%m/%Y' } })
    await flushPromises()

    expect(wrapper.text()).toContain('17/12/2026')
  })

  it('posts a draft as internal, clears it and refreshes without a listening bus', async () => {
    const { calls, controller } = chatFixture()
    const wrapper = mount(ChatPanel, { props: { controller } })
    await flushPromises()
    calls.length = 0

    await wrapper.get('textarea').setValue('A message')
    await wrapper.get('input[type="checkbox"]').setValue(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(calls.map(call => [call.method, call.params])).toEqual([
      ['model.ir.chat.channel.post', ['party.party,1', 'A message', 'internal']],
      ['model.ir.chat.channel.get', ['party.party,1']],
    ])
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('')
    expect((wrapper.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false)
  })

  it('submits with ctrl+enter without posting while a send is already running', async () => {
    let releasePost!: () => void
    const post = new Promise<null>(resolve => { releasePost = () => resolve(null) })
    const { calls, controller } = chatFixture(request => {
      if (request.method === 'model.ir.chat.channel.post') return post
      if (request.method === 'model.ir.chat.channel.get') return []
      if (request.method === 'model.ir.chat.channel.get_followers') return []
      return null
    })
    const wrapper = mount(ChatPanel, { props: { controller } })
    await flushPromises()
    calls.length = 0

    await wrapper.get('textarea').setValue('Keyboard')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(calls.filter(call => call.method === 'model.ir.chat.channel.post')).toHaveLength(1)
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
    releasePost()
    await flushPromises()
  })

  it('debounces follower completion and subscribes an email follower with the email RPC', async () => {
    const { calls, controller } = chatFixture()
    const wrapper = mount(ChatPanel, { props: { controller } })
    await flushPromises()
    calls.length = 0

    await wrapper.get('input[placeholder="Add a follower"]').setValue('new@example.org')
    await vi.advanceTimersByTimeAsync(299)
    expect(calls.some(call => call.method === 'model.ir.chat.channel.search_followers')).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await flushPromises()
    expect(calls[0]).toMatchObject({
      method: 'model.ir.chat.channel.search_followers',
      params: ['party.party,1', 'new@example.org'],
    })

    await wrapper.get('.completion a').trigger('click')
    await flushPromises()
    expect(calls[1]).toMatchObject({
      method: 'model.ir.chat.channel.subscribe_email',
      params: ['party.party,1', 'new@example.org'],
    })
    expect((wrapper.get('input[placeholder="Add a follower"]').element as HTMLInputElement).value).toBe('')
  })

  it('shows followers, toggles the current subscription and removes email followers after confirmation', async () => {
    const { calls, controller } = chatFixture()
    const confirm = vi.fn(() => true)
    const wrapper = mount(ChatPanel, { props: { controller, confirm } })
    await flushPromises()
    calls.length = 0

    await wrapper.get('button[title="Show followers"]').trigger('click')
    await flushPromises()
    expect(calls[0].method).toBe('model.ir.chat.channel.get_followers')
    expect(wrapper.text()).toContain('Unsubscribe')
    expect(wrapper.text()).toContain('list@example.org')
    expect(wrapper.text()).not.toContain('>Alice<')

    await wrapper.get('.chat-subscribe-action').trigger('click')
    await flushPromises()
    expect(calls[1]).toMatchObject({
      method: 'model.ir.chat.channel.unsubscribe', params: ['party.party,1'],
    })

    await wrapper.get('.chat-follower button').trigger('click')
    await flushPromises()
    expect(confirm).toHaveBeenCalledWith('Are you sure to unsubscribe "list@example.org" from this channel?')
    expect(calls[2]).toMatchObject({
      method: 'model.ir.chat.channel.unsubscribe_email',
      params: ['party.party,1', 'list@example.org'],
    })
    expect(calls[3].method).toBe('model.ir.chat.channel.get_followers')
  })
})
