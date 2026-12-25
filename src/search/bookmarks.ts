/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/common.js (Sao.common.ViewSearch).
import { compareArrays } from '../domain'
import type { Domain, DomainParser } from '../domain'
import { Encoder } from '../domain/pyson'
import type { RpcTransport } from '../protocol/transport'

export type Bookmark = readonly [id: number, name: string, domain: Domain, removable: boolean]
type BookmarksByModel = Readonly<Record<string, readonly Bookmark[]>>

export class SearchBookmarks {
  #models: BookmarksByModel = {}
  #loading?: Promise<void>
  readonly #encoder = new Encoder()

  constructor(private readonly transport: RpcTransport) {}

  load(): Promise<void> {
    return this.#loading ??= this.transport.call({ method: 'model.ir.ui.view_search.get' })
      .then(searches => { this.#models = searches as BookmarksByModel })
      .catch((error: unknown) => {
        this.#loading = undefined
        throw error
      })
  }

  get(model: string, parser: DomainParser): readonly Bookmark[] {
    const entries = Object.hasOwn(this.#models, model) ? this.#models[model] : []
    return entries.filter(([, , domain]) => parser.stringable(domain))
  }

  match(model: string, parser: DomainParser, text: string): Bookmark | undefined {
    if (!text) return
    const parsed = parser.parse(text)
    return this.get(model, parser).find(([, , domain]) =>
      parser.string(domain) === text || compareArrays(domain, parsed))
  }

  async add(model: string, name: string, domain: Domain): Promise<void> {
    await this.load()
    const id = await this.transport.call({
      method: 'model.ir.ui.view_search.set',
      params: [name, model, this.#encoder.encode(domain)],
    }) as number
    const previous = Object.hasOwn(this.#models, model) ? this.#models[model] : []
    this.#models = { ...this.#models, [model]: [...previous, [id, name, domain, true]] }
  }

  async remove(model: string, id: number): Promise<void> {
    await this.load()
    const previous = Object.hasOwn(this.#models, model) ? this.#models[model] : []
    if (!previous.some(([key, , , access]) => key === id && access)) return
    await this.transport.call({ method: 'model.ir.ui.view_search.unset', params: [id] })
    this.#models = { ...this.#models, [model]: this.#models[model].filter(([key]) => key !== id) }
  }
}
