import {
  createRpcTransport,
  readRpcResponse,
  rpcRequestHeaders,
  stringifyRpc,
  RpcError,
} from '@sao-vue/sdk'
import type { RpcTransport } from '@sao-vue/sdk'

export function inventoryDatabase(): string {
  return import.meta.env.VITE_TRYTON_DATABASE || `demo${import.meta.env.VITE_TRYTON_SERIES || '8.2'}`
}

function baseUrl(): string {
  return import.meta.env.VITE_TRYTON_BASE_URL || '.'
}

export function createInventoryTransport(): RpcTransport {
  return createRpcTransport({
    baseUrl: baseUrl(),
    database: inventoryDatabase(),
  })
}

export async function loginTryton(login: string, password: string, language = 'de'): Promise<void> {
  const base = baseUrl().replace(/\/$/, '')
  const response = await fetch(`${base}/${encodeURIComponent(inventoryDatabase())}/session/login`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: rpcRequestHeaders,
    body: stringifyRpc({
      id: 0,
      method: 'common.db.login',
      params: [login, { password }, language],
    }),
  })
  if (!response.ok) {
    const { status, statusText } = response
    await response.body?.cancel()
    throw new RpcError({ kind: status === 401 ? 'unauthorized' : 'http', status, statusText })
  }
  readRpcResponse(await response.text(), 0)
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof RpcError && error.failure.kind === 'unauthorized'
}
