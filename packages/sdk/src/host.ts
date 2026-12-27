import type { Locale } from './i18n/locale'
import type { RpcObject } from './protocol/codec'
import type { RpcTransport } from './protocol/transport'

export interface SaoHostJump {
  readonly model: string
  readonly resId?: number
  readonly name?: string
}

/**
 * Host capabilities exposed to standalone apps embedded in a Sao client.
 *
 * The transport is the client's live authenticated session, so apps neither
 * import the client nor manage a second login. Metadata accessors may be backed
 * by getters and therefore reflect the current session when it is renewed.
 */
export interface SaoHostContext {
  readonly transport: RpcTransport
  readonly database?: string
  readonly userId?: number
  readonly login?: string
  readonly context: RpcObject
  readonly locale: Locale
  jump(target: SaoHostJump): void | Promise<void>
}
