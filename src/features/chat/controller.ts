/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/chat.js channel RPC and subscription behavior.
import type { DateTime } from '../../core/values/temporal'
import type { RpcValue } from '../../protocol/codec'
import type { RpcTransport } from '../../protocol/transport'

export type ChatFollowerType = 'user' | 'email' | string

export interface ChatFollower {
  readonly type: ChatFollowerType
  readonly key: string
  readonly name: string
  readonly avatarUrl: string | null
}

export interface ChatMessage {
  readonly id: number | null
  readonly timestamp: DateTime | null
  readonly user: number | null
  readonly author: string
  readonly avatarUrl: string | null
  readonly content: string
  readonly audience: string
}

export interface ChatBus {
  readonly listening: boolean
  register(channel: string, callback: (message: unknown) => void): void
  unregister(channel: string, callback: (message: unknown) => void): void
}

function objectValue(value: RpcValue | unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function follower(value: unknown): ChatFollower | null {
  const entry = objectValue(value)
  if (!entry || typeof entry.type !== 'string' || typeof entry.key !== 'string') return null
  return {
    type: entry.type,
    key: entry.key,
    name: text(entry.name) || entry.key,
    avatarUrl: nullableText(entry.avatar_url),
  }
}

function message(value: unknown): ChatMessage | null {
  const entry = objectValue(value)
  if (!entry) return null
  const timestamp = entry.timestamp
  return {
    id: typeof entry.id === 'number' ? entry.id : null,
    timestamp: timestamp !== null && typeof timestamp === 'object' && 'kind' in timestamp
      && timestamp.kind === 'datetime' ? timestamp as DateTime : null,
    user: typeof entry.user === 'number' ? entry.user : null,
    author: text(entry.author),
    avatarUrl: nullableText(entry.avatar_url),
    content: text(entry.content),
    audience: text(entry.audience) || 'public',
  }
}

export class ChatChannelClient {
  constructor(
    private readonly transport: RpcTransport,
    private readonly currentLogin: () => string | undefined = () => undefined,
  ) {}

  get login(): string | undefined {
    return this.currentLogin()
  }

  async post(resource: string, content: string, internal: boolean): Promise<void> {
    await this.transport.call({
      method: 'model.ir.chat.channel.post',
      params: [resource, content, internal ? 'internal' : 'public'],
      context: {},
    })
  }

  async getMessages(resource: string): Promise<ChatMessage[]> {
    const result = await this.transport.call({
      method: 'model.ir.chat.channel.get',
      params: [resource],
      context: {},
    })
    return Array.isArray(result) ? result.map(message).filter(entry => entry !== null) : []
  }

  async getFollowers(resource: string): Promise<ChatFollower[]> {
    const result = await this.transport.call({
      method: 'model.ir.chat.channel.get_followers',
      params: [resource],
      context: {},
    })
    return Array.isArray(result) ? result.map(follower).filter(entry => entry !== null) : []
  }

  async searchFollowers(resource: string, search: string): Promise<ChatFollower[]> {
    if (!search) return []
    const result = await this.transport.call({
      method: 'model.ir.chat.channel.search_followers',
      params: [resource, search],
      context: {},
    })
    const login = this.currentLogin()
    const followers = Array.isArray(result) ? result.map(follower).filter(entry => entry !== null) : []
    return followers.filter(entry => !(entry.type === 'user' && entry.key === login))
  }

  async addFollower(resource: string, follower: ChatFollower): Promise<void> {
    const method = follower.type === 'email' ? 'subscribe_email' : 'subscribe'
    await this.transport.call({
      method: `model.ir.chat.channel.${method}`,
      params: [resource, follower.key],
      context: {},
    })
  }

  async removeFollower(resource: string, follower: ChatFollower): Promise<void> {
    const method = follower.type === 'email' ? 'unsubscribe_email' : 'unsubscribe'
    await this.transport.call({
      method: `model.ir.chat.channel.${method}`,
      params: [resource, follower.key],
      context: {},
    })
  }

  async subscribe(resource: string): Promise<void> {
    await this.transport.call({
      method: 'model.ir.chat.channel.subscribe',
      params: [resource],
      context: {},
    })
  }

  async unsubscribe(resource: string): Promise<void> {
    await this.transport.call({
      method: 'model.ir.chat.channel.unsubscribe',
      params: [resource],
      context: {},
    })
  }
}

export class RecordChatController {
  messages: ChatMessage[] = []
  followers: ChatFollower[] = []
  subscribed = false
  sending = false
  readonly channel: string
  readonly #listeners = new Set<() => void>()
  #messageEpoch = 0
  #followerEpoch = 0
  #disposed = false

  constructor(
    readonly resource: string,
    private readonly client: ChatChannelClient,
    private readonly bus?: ChatBus,
  ) {
    this.channel = `chat:${resource}`
    this.bus?.register(this.channel, this.notify)
  }

  readonly notify = (): void => {
    void this.refresh().catch(error => console.error(error))
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  protected changed(): void {
    for (const listener of this.#listeners) listener()
  }

  async open(): Promise<void> {
    await Promise.all([this.refresh(), this.refreshFollowers()])
  }

  async refresh(): Promise<void> {
    const epoch = ++this.#messageEpoch
    const messages = await this.client.getMessages(this.resource)
    if (this.#disposed || epoch !== this.#messageEpoch) return
    this.messages = messages
    this.changed()
  }

  async refreshFollowers(): Promise<void> {
    const epoch = ++this.#followerEpoch
    const followers = await this.client.getFollowers(this.resource)
    if (this.#disposed || epoch !== this.#followerEpoch) return
    this.followers = followers
    this.subscribed = followers.some(follower => follower.type === 'user' && follower.key === this.clientLogin)
    this.changed()
  }

  get currentLogin(): string | undefined {
    return this.client.login
  }

  private get clientLogin(): string | undefined {
    return this.client.login
  }

  async sendMessage(content: string, internal: boolean): Promise<void> {
    if (this.sending) return
    this.sending = true
    this.changed()
    try {
      await this.client.post(this.resource, content, internal)
      if (!this.bus?.listening) {
        void this.refresh().catch(error => console.error(error))
      }
    } finally {
      this.sending = false
      this.changed()
    }
  }

  async searchFollowers(search: string): Promise<ChatFollower[]> {
    return this.client.searchFollowers(this.resource, search)
  }

  async addFollower(follower: ChatFollower): Promise<void> {
    await this.client.addFollower(this.resource, follower)
  }

  async removeFollower(follower: ChatFollower): Promise<void> {
    await this.client.removeFollower(this.resource, follower)
  }

  async setSubscribed(subscribed: boolean): Promise<void> {
    if (subscribed) await this.client.subscribe(this.resource)
    else await this.client.unsubscribe(this.resource)
    this.subscribed = subscribed
    this.changed()
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.bus?.unregister(this.channel, this.notify)
    this.#listeners.clear()
  }
}
