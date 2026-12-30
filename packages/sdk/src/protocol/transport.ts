import { encodeValue, parseRpc } from './codec'
import type { RpcObject, RpcValue } from './codec'
import type { RpcCache } from './cache'
import { RpcError, serverError } from './errors'
import type { RpcFailure } from './errors'

export const rpcRequestHeaders = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'XMLHttpRequest',
} as const

export interface RpcRequest {
  readonly method: string
  readonly params?: readonly RpcValue[]
  readonly context?: RpcObject
  readonly processException?: boolean
}

export interface RpcTransport {
  call(request: RpcRequest): Promise<RpcValue>
}

export interface RpcTransportOptions {
  readonly database?: string
  readonly baseUrl?: string
  readonly context?: () => RpcObject
  readonly cache?: RpcCache
  readonly fetch?: typeof fetch
  readonly wait?: (milliseconds: number) => Promise<void>
  readonly processing?: () => () => void
  readonly mutations?: RpcMutationHandlers
}

export interface RpcMutationHandlers {
  warning?(failure: Extract<RpcFailure, { kind: 'user-warning' }>): 'ok' | 'always' | 'cancel'
    | Promise<'ok' | 'always' | 'cancel'>
  concurrency?(model: string, id: number, context: RpcObject): boolean | Promise<boolean>
}

export function readRpcResponse(json: string, id: number): RpcValue {
  let response: RpcValue
  try {
    response = parseRpc(json)
  } catch (cause) {
    throw new RpcError({ kind: 'invalid-response', cause })
  }
  if (response === null) throw new RpcError({ kind: 'unreachable' })
  if (typeof response !== 'object' || Array.isArray(response)) {
    throw new RpcError({ kind: 'invalid-response' })
  }
  const envelope = response as RpcObject
  const received = envelope.id
  if (!Object.hasOwn(envelope, 'id') || (received !== id && received !== String(id))) {
    throw new RpcError({ kind: 'response-id', expected: id, received })
  }
  if (Object.hasOwn(envelope, 'error') && envelope.error !== null) throw serverError(envelope.error)
  if (!Object.hasOwn(envelope, 'result')) throw new RpcError({ kind: 'invalid-response' })
  return envelope.result
}

export function createRpcTransport(options: RpcTransportOptions = {}): RpcTransport {
  const { baseUrl = '.', database, cache } = options
  const path = baseUrl.replace(/\/$/, '') + (database ? `/${encodeURIComponent(database)}` : '')
  const send = options.fetch ?? globalThis.fetch.bind(globalThis)
  const wait = options.wait ?? (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)))
  let nextId = 0

  async function sendRpc(method: string, params: readonly RpcValue[], context: RpcObject): Promise<RpcValue> {
    const wireParams = encodeValue([...params, context])
    const key = JSON.stringify(wireParams)
    const cached = cache?.get(method, key)
    if (cached !== undefined) return cached

    const id = nextId++
    const body = JSON.stringify({ id, method, params: wireParams })
    const stop = options.processing?.()
    try {
      for (let attempt = 1; ; attempt++) {
        let response: Response
        try {
          response = await send(`${path}/rpc/#${method}`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: rpcRequestHeaders,
            body,
          })
        } catch (cause) {
          throw new RpcError({ kind: 'network', cause })
        }
        if (response.status === 503 && attempt < 5) {
          const delay = Number.parseInt(response.headers.get('Retry-After') ?? '', 10)
          await response.body?.cancel()
          await wait(1000 * Math.min(Number.isNaN(delay) ? attempt : delay, 10))
          continue
        }
        const { status, statusText } = response
        if (!response.ok) {
          await response.body?.cancel()
          const kind = status === 401 ? 'unauthorized' : status === 503 ? 'unavailable' : 'http'
          throw new RpcError({ kind, status, statusText })
        }
        let json: string
        try {
          json = await response.text()
        } catch (cause) {
          throw new RpcError({ kind: 'network', cause })
        }
        const result = readRpcResponse(json, id)
        const ttl = Number.parseInt(response.headers.get('X-Tryton-Cache') ?? '', 10)
        if (Number.isFinite(ttl)) cache?.set(method, key, ttl, result)
        return result
      }
    } finally {
      stop?.()
    }
  }

  return {
    async call({ method, params = [], context, processException = true }) {
      const effectiveContext = { ...options.context?.(), ...context }
      const skipped = new Set<string>()
      let overwritten = false
      for (;;) {
        try {
          return await sendRpc(method, params, effectiveContext)
        } catch (error) {
          if (!processException || !(error instanceof RpcError)) throw error
          const failure = error.failure
          if (failure.kind === 'user-warning' && options.mutations?.warning && !skipped.has(failure.name)) {
            const decision = await options.mutations.warning(failure)
            if (decision !== 'always' && decision !== 'ok') throw error
            await sendRpc('model.res.user.warning.skip', [failure.name, decision === 'always'], options.context?.() ?? {})
            skipped.add(failure.name)
          } else if (failure.kind === 'concurrency' && options.mutations?.concurrency && !overwritten) {
            const model = /^model\.(.+)\.(?:write|delete)$/.exec(method)?.[1]
            const ids = params[0]
            if (!model || !Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'number'
              || !await options.mutations.concurrency(model, ids[0], { ...effectiveContext })) throw error
            delete effectiveContext._timestamp
            overwritten = true
          } else {
            throw error
          }
        }
      }
    },
  }
}
