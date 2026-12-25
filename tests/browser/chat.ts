/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { createApp, h } from 'vue'
import { DateTime } from '../../src/core/values/temporal'
import ChatPanel from '../../src/features/chat/ChatPanel.vue'
import { ChatChannelClient, RecordChatController } from '../../src/features/chat/controller'
import type { ChatFollower, ChatMessage } from '../../src/features/chat/controller'
import { english } from '../../src/i18n/locale'
import type { RpcValue } from '../../src/protocol/codec'
import type { RpcRequest, RpcTransport } from '../../src/protocol/transport'

const listening = new URLSearchParams(location.search).get('listening') === '1'
const timestamp = DateTime.fromUTC({ year: 2026, month: 11, day: 17, hour: 10, minute: 30 })
const messages: ChatMessage[] = [{
  id: 1,
  timestamp,
  user: 4,
  author: 'Alice',
  avatarUrl: null,
  content: 'Initial message',
  audience: 'public',
}]
const followers: ChatFollower[] = [
  { type: 'user', key: 'alice', name: 'Alice', avatarUrl: null },
]
let nextId = 2
const calls: string[] = []

const transport: RpcTransport = {
  async call(request: RpcRequest): Promise<RpcValue> {
    calls.push(request.method)
    const params = request.params ?? []
    switch (request.method) {
      case 'model.ir.chat.channel.get':
        return messages as unknown as RpcValue
      case 'model.ir.chat.channel.get_followers':
        return followers.map(follower => ({
          type: follower.type,
          key: follower.key,
          name: follower.name,
          avatar_url: follower.avatarUrl,
        })) as RpcValue
      case 'model.ir.chat.channel.search_followers':
        return [{
          type: 'email',
          key: String(params[1]),
          name: String(params[1]),
          avatar_url: null,
        }] as RpcValue
      case 'model.ir.chat.channel.post':
        messages.push({
          id: nextId++,
          timestamp,
          user: 4,
          author: 'Alice',
          avatarUrl: null,
          content: String(params[1]),
          audience: String(params[2]),
        })
        return null
      case 'model.ir.chat.channel.subscribe_email':
        if (!followers.some(follower => follower.type === 'email' && follower.key === params[1])) {
          followers.push({ type: 'email', key: String(params[1]), name: String(params[1]), avatarUrl: null })
        }
        return null
      case 'model.ir.chat.channel.unsubscribe_email': {
        const index = followers.findIndex(follower => follower.type === 'email' && follower.key === params[1])
        if (index >= 0) followers.splice(index, 1)
        return null
      }
      case 'model.ir.chat.channel.subscribe':
        if (!followers.some(follower => follower.type === 'user' && follower.key === 'alice')) {
          followers.push({ type: 'user', key: 'alice', name: 'Alice', avatarUrl: null })
        }
        return null
      case 'model.ir.chat.channel.unsubscribe': {
        const index = followers.findIndex(follower => follower.type === 'user' && follower.key === 'alice')
        if (index >= 0) followers.splice(index, 1)
        return null
      }
      default:
        return null
    }
  },
}

let notify: (message: unknown) => void = () => {}
const bus = {
  listening,
  register(_channel: string, callback: (message: unknown) => void) {
    notify = callback
  },
  unregister() {
    notify = () => {}
  },
}
const client = new ChatChannelClient(transport, () => 'alice')
const controller = new RecordChatController('party.party,1', client, bus)
;(window as unknown as { chatFixture: unknown }).chatFixture = {
  calls,
  notify: () => notify({ type: 'message' }),
}

createApp({
  render: () => h(ChatPanel, {
    controller,
    locale: english,
    confirm: () => true,
  }),
}).mount('#app')
