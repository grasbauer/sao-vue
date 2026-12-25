/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { rpcRequestHeaders } from '../protocol/transport'
import { showNotification } from './notifications'

const busTimeout = 10 * 60 * 1000
const retryDelay = 1000

export interface BusMessage {
  readonly message_id: string
  readonly type?: string
  readonly [key: string]: unknown
}

type Callback = (message: BusMessage) => void

interface BusSession {
  readonly database: string
  readonly busUrlHost: string | null
}

interface Polling {
  lastMessage?: string
  request?: AbortController
  retry?: ReturnType<typeof setTimeout>
}

interface PollResponse {
  readonly channel?: string | null
  readonly message?: BusMessage | null
}

interface BusOptions {
  readonly fetch?: typeof fetch
  readonly timeout?: number
  readonly notify?: typeof showNotification
}

export function createBusId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export class BusService {
  private readonly subscriptions = new Map<string, Callback[]>()
  private readonly clientChannel: string
  private readonly send: typeof fetch
  private readonly timeout: number
  private readonly notify: typeof showNotification
  private polling?: Polling
  private session?: BusSession
  private active = false
  private disposed = false

  constructor(id: string, options: BusOptions = {}) {
    this.clientChannel = `client:${id}`
    this.send = options.fetch ?? globalThis.fetch.bind(globalThis)
    this.timeout = options.timeout ?? busTimeout
    this.notify = options.notify ?? showNotification
  }

  get listening(): boolean { return this.active }

  connect(session: BusSession): void {
    if (this.session) this.disconnect()
    this.renew(session)
  }

  renew(session: BusSession): void {
    if (this.disposed) return
    this.cancel()
    this.session = session
    if (session.busUrlHost) {
      const polling = this.polling ??= {}
      void this.poll(session, polling, retryDelay)
    }
  }

  disconnect(): void {
    this.cancel()
    this.session = undefined
    this.polling = undefined
    this.subscriptions.clear()
  }

  dispose(): void {
    this.disposed = true
    this.disconnect()
  }

  register(channel: string, callback: Callback): void {
    const callbacks = this.subscriptions.get(channel)
    if (callbacks) callbacks.push(callback)
    else this.subscriptions.set(channel, [callback])
    this.polling?.request?.abort()
  }

  unregister(channel: string, callback: Callback): void {
    const callbacks = this.subscriptions.get(channel)
    if (!callbacks) return
    const index = callbacks.indexOf(callback)
    if (index !== -1) callbacks.splice(index, 1)
    if (!callbacks.length) this.subscriptions.delete(channel)
  }

  private cancel(): void {
    if (this.polling) {
      clearTimeout(this.polling.retry)
      this.polling.retry = undefined
      this.polling.request?.abort()
      this.polling.request = undefined
    }
    this.active = false
  }

  private async poll(session: BusSession, polling: Polling, delay: number): Promise<void> {
    if (this.session !== session || !session.busUrlHost) return
    const request = new AbortController()
    polling.request = request
    this.active = true
    const timer = setTimeout(() => request.abort(), this.timeout)
    request.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    let response: PollResponse | undefined
    let failed = false
    let unsupported = false
    try {
      const url = new URL(`${encodeURIComponent(session.database)}/bus`, session.busUrlHost)
      const crossOrigin = globalThis.location && url.origin !== globalThis.location.origin
      const result = await this.send(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: crossOrigin ? { 'Content-Type': 'application/json' } : rpcRequestHeaders,
        body: JSON.stringify({
          last_message: polling.lastMessage,
          channels: [...new Set([this.clientChannel, ...this.subscriptions.keys()])],
        }),
        signal: request.signal,
      })
      if (result.status === 204 || result.status === 304) response = undefined
      else if (result.ok) response = await result.json() as PollResponse
      else {
        unsupported = result.status === 501
        await result.body?.cancel()
        failed = true
      }
    } catch {
      failed = true
    } finally {
      clearTimeout(timer)
    }
    if (this.session !== session || polling.request !== request || this.polling !== polling) return
    polling.request = undefined
    if (request.signal.aborted) {
      void this.poll(session, polling, retryDelay)
    } else if (failed) {
      this.active = false
      if (!unsupported) {
        polling.retry = setTimeout(() => void this.poll(session, polling, delay * 2),
          Math.min(delay, this.timeout))
      }
    } else {
      const message = response?.message
      if (message) {
        polling.lastMessage = message.message_id
        const channel = response?.channel
        if (channel) this.dispatch(channel, message, session, polling)
      }
      if (this.polling === polling && !polling.request) void this.poll(session, polling, retryDelay)
    }
  }

  private dispatch(channel: string, message: BusMessage, session: BusSession, polling: Polling): void {
    if (channel === this.clientChannel && message.type === 'notification' && typeof message.title === 'string') {
      this.notify(message.title, typeof message.body === 'string' ? message.body : '')
    }
    for (const callback of this.subscriptions.get(channel) ?? []) {
      if (this.session !== session || this.polling !== polling) break
      try {
        callback(message)
      } catch (error) {
        console.error(error)
      }
    }
  }
}
