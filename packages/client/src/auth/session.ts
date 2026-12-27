/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { MemoryRpcCache } from '@sao-vue/sdk'
import type { RpcObject } from '@sao-vue/sdk'
import { RpcError } from '@sao-vue/sdk'
import type { RpcRequest, RpcTransport } from '@sao-vue/sdk'
import type { BusService } from '@sao-vue/sdk'
import { ModelNotification } from '@sao-vue/sdk'
import { AuthCancelled, authStatus } from './api'
import type { AskChallenge, AuthApi } from './api'
import type { SessionIdentity, SessionRepository } from './repository'

type OpenService = (database: string, service: string, renew?: SessionIdentity) => Promise<SessionIdentity | null>

interface ActiveSession {
  identity: SessionIdentity
  context: RpcObject
  locale?: RpcObject
  cache: MemoryRpcCache
  transport: RpcTransport
  renewal?: Promise<void>
  notifications?: Promise<ModelNotification>
  ready?: true
}

export class SessionController implements RpcTransport {
  private active: ActiveSession | undefined
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly api: AuthApi,
    private readonly repository: SessionRepository,
    private readonly clientId: string,
    private readonly language: string,
    private readonly ask: AskChallenge,
    private readonly openService: OpenService,
    private readonly bus?: BusService,
  ) {}

  get current(): SessionIdentity | undefined { return this.active?.identity }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  get context(): RpcObject { return this.active?.context ?? {} }
  get locale(): RpcObject | undefined { return this.active?.locale }
  get database(): string | undefined { return this.active?.identity.database }

  clearCache(method?: string): void {
    this.active?.cache.clear(method)
  }

  async notificationFields(model: string): Promise<readonly string[]> {
    const active = this.active
    if (!active) return []
    if (!active.notifications) {
      const notifications = new ModelNotification(this)
      active.notifications = notifications.loadNames().then(() => notifications, error => {
        active.notifications = undefined
        throw error
      })
    }
    const notifications = await active.notifications
    return this.active === active ? notifications.get(model) : []
  }

  async login(database: string, login: string): Promise<void> {
    const saved = this.repository.restore(database, login)
    if (saved) {
      await this.start(saved, this.repository.context(database))
      return
    }
    const identity = await this.passwordLogin(database, login)
    await this.start(identity)
    if (this.active?.identity === identity) await this.renewDevice(this.active)
  }

  async loginService(database: string, service: string): Promise<void> {
    const identity = await this.openService(database, service)
    if (!identity) throw new AuthCancelled()
    await this.start(identity)
  }

  async restore(database: string): Promise<void> {
    const identity = this.repository.restore(database)
    if (identity) await this.start(identity, this.repository.context(database))
  }

  private async start(identity: SessionIdentity, restoredContext: RpcObject = {}): Promise<void> {
    this.bus?.disconnect()
    const { database } = identity
    const context = { ...restoredContext, client: this.clientId }
    const cache = new MemoryRpcCache()
    const active: ActiveSession = {
      identity, context, cache, transport: this.api.transport(database, () => active.context, cache),
    }
    this.active = active
    try {
      await this.reloadContext()
      if (this.active === active) {
        this.repository.save(active.identity)
        active.ready = true
        this.bus?.connect(active.identity)
      }
    } catch (error) {
      if (this.active === active) {
        this.active = undefined
        active.cache.clear()
      }
      throw error
    }
  }

  async reloadContext(): Promise<void> {
    const active = this.active
    if (!active) return
    const contextBeforeReload = active.context
    active.context = { client: this.clientId }
    const result = await this.call({
      method: 'model.res.user.get_preferences', params: [true], context: contextBeforeReload,
    })
    if (result === null || typeof result !== 'object'
      || Object.getPrototypeOf(result) !== Object.prototype) {
      throw new RpcError({ kind: 'invalid-response' })
    }
    if (this.active !== active) return
    const locale = (result as RpcObject).locale
    active.locale = locale !== null && typeof locale === 'object' && !Array.isArray(locale)
      ? locale as RpcObject
      : undefined
    const context = Object.fromEntries(Object.entries(result)
      .filter(([key]) => key !== 'locale' && key !== 'client' && !key.endsWith('.rec_name')))
    if (typeof context.language !== 'string' || !context.language) context.language = this.language
    active.context = { ...context, client: this.clientId }
    this.repository.saveContext(active.identity.database, context)
  }

  async call(request: RpcRequest) {
    const active = this.active
    if (!active) throw new AuthCancelled()
    if (active.renewal) await active.renewal
    if (this.active !== active) throw new AuthCancelled()
    const identity = active.identity
    try {
      return await active.transport.call(request)
    } catch (error) {
      if (!authStatus(error, 401) || this.active !== active) throw error
      if (active.renewal) await active.renewal
      else if (active.identity === identity) {
        active.renewal ??= this.renew(active).finally(() => { active.renewal = undefined })
        await active.renewal
      }
      if (this.active !== active) throw new AuthCancelled()
      try {
        return await active.transport.call(request)
      } catch (retryError) {
        if (authStatus(retryError, 401) && this.active === active) {
          await this.logout().catch(() => {})
        }
        throw retryError
      }
    }
  }

  private async passwordLogin(database: string, login: string): Promise<SessionIdentity> {
    const device = this.repository.device(database, login)
    const result = await this.api.login(database, login, device, this.language, this.ask)
    return { ...result, database, login, loginService: null }
  }

  private async renew(active: ActiveSession): Promise<void> {
    const { database, login, loginService, userId } = active.identity
    try {
      const identity = loginService ? await this.openService(database, loginService, active.identity)
        : await this.passwordLogin(database, login)
      if (!identity || identity.userId !== userId || identity.login !== login) throw new AuthCancelled()
      if (this.active !== active) throw new AuthCancelled()
      active.identity = identity
      active.cache.clear()
      this.repository.save(identity)
      if (!loginService) await this.renewDevice(active)
      if (this.active === active && active.ready) this.bus?.renew(identity)
    } catch (error) {
      if (this.active === active) await this.logout().catch(() => {})
      throw error
    }
  }

  private async renewDevice(active: ActiveSession): Promise<void> {
    const { database, login } = active.identity
    const device = this.repository.device(database, login)
    const cookie = await active.transport.call({ method: 'model.res.user.device.renew', params: [device] })
      .catch(() => null)
    if (this.active === active && typeof cookie === 'string') this.repository.saveDevice(database, login, cookie)
  }

  private clear(active: ActiveSession): void {
    this.active = undefined
    this.bus?.disconnect()
    active.cache.clear()
    this.repository.remove(active.identity.database)
    for (const listener of this.listeners) listener()
  }

  async logout(): Promise<void> {
    const active = this.active
    if (!active) return
    this.clear(active)
    await this.api.logout(active.identity.database)
  }
}
