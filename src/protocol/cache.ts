import { systemClock } from '../core/values/clock'
import type { Clock } from '../core/values/clock'
import { parseRpc, stringifyRpc } from './codec'
import type { RpcValue } from './codec'

export interface RpcCache {
  get(method: string, key: string): RpcValue | undefined
  set(method: string, key: string, ttlSeconds: number, value: RpcValue): void
}

export class MemoryRpcCache implements RpcCache {
  readonly #methods = new Map<string, Map<string, { expires: number; json: string }>>()

  constructor(private readonly clock: Clock = systemClock) {}

  get(method: string, key: string): RpcValue | undefined {
    const entries = this.#methods.get(method)
    const entry = entries?.get(key)
    if (!entry) return undefined
    if (entry.expires < this.clock.now()) {
      entries?.delete(key)
      return undefined
    }
    return parseRpc(entry.json)
  }

  set(method: string, key: string, ttlSeconds: number, value: RpcValue): void {
    if (!Number.isFinite(ttlSeconds)) return
    const entries = this.#methods.get(method) ?? new Map()
    entries.set(key, { expires: this.clock.now() + ttlSeconds * 1000, json: stringifyRpc(value) })
    this.#methods.set(method, entries)
  }

  clear(method?: string): void {
    if (method === undefined) this.#methods.clear()
    else this.#methods.delete(method)
  }
}
