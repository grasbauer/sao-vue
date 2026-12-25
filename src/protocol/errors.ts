import type { RpcValue } from './codec'

export type RpcFailure =
  | { kind: 'network' | 'invalid-response' | 'unreachable'; cause?: unknown }
  | { kind: 'response-id'; expected: number; received: RpcValue | undefined }
  | { kind: 'unauthorized' | 'unavailable' | 'http'; status: number; statusText: string }
  | { kind: 'user-warning'; name: string; message: string; description: string }
  | { kind: 'user-error'; message: string; description: string; domain: RpcValue | undefined }
  | { kind: 'concurrency'; message: string }
  | { kind: 'server'; name: string; details: RpcValue }

export class RpcError extends Error {
  constructor(readonly failure: RpcFailure) {
    super('message' in failure ? failure.message : `Tryton RPC: ${failure.kind}`)
    this.name = 'RpcError'
  }
}

export function serverError(error: RpcValue): RpcError {
  if (!Array.isArray(error) || typeof error[0] !== 'string' || error.length !== 2) {
    return new RpcError({ kind: 'invalid-response', cause: error })
  }
  const [name, details] = error as [string, RpcValue]
  const args = Array.isArray(details) ? details as RpcValue[] : []
  const string = (index: number) => typeof args[index] === 'string' ? args[index] : ''
  switch (name) {
    case 'UserWarning':
      return new RpcError({ kind: 'user-warning', name: string(0), message: string(1), description: string(2) })
    case 'UserError':
      return new RpcError({ kind: 'user-error', message: string(0), description: string(1), domain: args[2] })
    case 'ConcurrencyException':
      return new RpcError({ kind: 'concurrency', message: typeof details === 'string' ? details : '' })
    default:
      return new RpcError({ kind: 'server', name, details })
  }
}
