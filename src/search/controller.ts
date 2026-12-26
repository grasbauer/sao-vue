/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/screen.js (Sao.Screen).
import type { Group, SearchOrder } from '../data'
import { canonicalizeDomain, DomainParser } from '../domain'
import type { Domain, DomainParserOptions, SearchFields } from '../domain'
import { Decoder } from '../domain/pyson'
import { stringifyRpc } from '../protocol/codec'
import type { RpcObject, RpcValue } from '../protocol/codec'

export interface SearchTab {
  readonly label: string
  readonly domain: Domain
  readonly count?: boolean
}

export function decodeSearchTabs(value: RpcValue | undefined): SearchTab[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(entry => {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') return []
    return [{ label: entry[0], domain: (entry[1] ?? []) as Domain, count: entry[2] !== false }]
  })
}

export interface SearchControllerOptions {
  readonly fields?: SearchFields | (() => SearchFields)
  readonly parserOptions?: DomainParserOptions
  readonly domain?: Domain
  readonly initialDomain?: Domain
  readonly contextModel?: string
  readonly contextDomain?: string
  readonly viewDomain?: () => Domain
  readonly tabs?: readonly SearchTab[]
  readonly limit?: number | null
  readonly order?: SearchOrder | null
  readonly canShowInactive?: boolean | (() => boolean)
}

export interface SearchPage {
  readonly text: string
  readonly ids: readonly number[]
  readonly offset: number
  readonly count: number
  readonly hasNext: boolean
  readonly hasPrevious: boolean
  readonly inactive: boolean
  readonly tab: number
  readonly tabCounts: readonly (number | null)[]
}

export interface SearchInput {
  readonly text?: string
  readonly inactive?: boolean
  readonly tab?: number
  readonly page?: 'next' | 'previous'
  readonly containingRecordId?: number
}

export class SearchController {
  readonly tabs: readonly SearchTab[]
  readonly limit: number | null
  #initialDomain?: Domain
  #domainKey?: string
  #request = 0
  #page: SearchPage

  constructor(public group: Group, private readonly options: SearchControllerOptions = {}) {
    this.tabs = options.tabs ?? []
    this.limit = options.limit === undefined ? group.config.limit : options.limit
    if (this.limit !== null && (!Number.isSafeInteger(this.limit) || this.limit <= 0)) {
      throw new RangeError('Search page limit must be a positive integer or null')
    }
    this.#initialDomain = options.initialDomain
    this.#page = {
      text: this.parser.string(this.#initialDomain ?? []),
      ids: [], offset: 0, count: 0, hasNext: false, hasPrevious: false,
      inactive: false, tab: this.tabs.length ? 0 : -1, tabCounts: this.tabs.map(() => null),
    }
  }

  get context() {
    return {
      ...this.group.context,
      ...(this.options.contextModel ? { context_model: this.options.contextModel } : {}),
    }
  }

  get canShowInactive(): boolean {
    const value = this.options.canShowInactive
    return typeof value === 'function' ? value() : value ?? false
  }

  get initialDomain(): Domain | undefined { return this.#initialDomain }

  get parser(): DomainParser {
    return this.#parser(this.context)
  }

  #parser(context: RpcObject): DomainParser {
    const fields = this.options.fields
    return new DomainParser(typeof fields === 'function' ? fields() : fields, context, this.options.parserOptions)
  }

  get page(): SearchPage {
    return this.#page
  }

  get order(): SearchOrder | null {
    return this.options.order ?? null
  }

  set order(value: SearchOrder | null) {
    (this.options as { order?: SearchOrder | null }).order = value ?? undefined
  }

  #screenDomain(userDomain: Domain, inactive: boolean, context: RpcObject): Domain {
    const base = this.options.domain ?? []
    let domain: Domain = userDomain.length && base.length ? ['AND', userDomain, base]
      : userDomain.length ? userDomain : base
    if (inactive) {
      domain = domain.length ? [domain, ['active', '=', false]] : [['active', '=', false]]
    }
    const view = this.options.viewDomain?.()
    if (view?.length) domain = domain.length ? ['AND', domain, view] : view
    if (this.options.contextDomain) {
      domain = ['AND', domain, new Decoder(context).decode(this.options.contextDomain) as Domain]
    }
    return domain
  }

  #query(input: SearchInput) {
    const context = this.context
    const parser = this.#parser(context)
    const inactive = this.canShowInactive && (input.inactive ?? this.page.inactive)
    const tab = input.tab ?? this.page.tab
    const userDomain: Domain = this.group.parent
      ? [['id', 'in', this.group.records.map(record => record.id)]]
      : input.text === undefined && this.#initialDomain
        ? this.#initialDomain
        : parser.parse(input.text ?? this.page.text)
    const screenDomain = this.#screenDomain(userDomain, inactive, context)
    const tabDomain = this.tabs[tab]?.domain
    const domain: Domain = tabDomain?.length ? ['AND', screenDomain, tabDomain] : screenDomain
    return {
      domain, screenDomain, tab, inactive, context,
      searchContext: inactive ? { ...context, active_test: false } : context,
      text: this.group.parent ? input.text ?? this.page.text : parser.string(userDomain),
    }
  }

  async #fetchIds(domain: Domain, offset: number, context: RpcObject) {
    const { limit, group, options } = this
    for (;;) {
      const ids = await group.model.search(domain, { offset, limit, order: options.order, context })
      if (ids.length || offset === 0 || limit === null) return { ids, offset }
      offset = Math.max(offset - limit, 0)
    }
  }

  async #findContainingPage(domain: Domain, id: number, context: RpcObject, request: number) {
    const { group, limit, order } = this
    for (let offset = 0; request === this.#request;) {
      const ids = await group.model.search(domain, { offset, limit, order, context }, false)
      if (ids.includes(id)) return { ids, offset }
      if (request !== this.#request || limit === null || ids.length < limit) return
      if (offset === 0) {
        const matches = await group.model.search(['AND', domain, ['id', '=', id]], { limit: 1, context }, false)
        if (!matches.includes(id)) return
      }
      offset += limit
    }
  }

  searchDomain(text = this.page.text, withTab = true): Domain {
    const query = this.#query({ text })
    return withTab ? query.domain : query.screenDomain
  }

  async findIds(text?: string): Promise<readonly number[]> {
    const query = this.#query({ text })
    const domainKey = stringifyRpc(canonicalizeDomain(query.domain) as unknown as RpcValue)
    const offset = domainKey === this.#domainKey ? this.page.offset : 0
    const { ids } = await this.#fetchIds(query.domain, offset, query.searchContext)
    return ids
  }

  async search(input: SearchInput = {}): Promise<SearchPage | undefined> {
    if (input.tab !== undefined && !this.tabs[input.tab]) throw new RangeError('Unknown search tab')
    const request = ++this.#request
    const query = this.#query(input)
    const domainKey = stringifyRpc(canonicalizeDomain(query.domain) as unknown as RpcValue)
    const { group, limit } = this
    const shift = input.page === 'next' ? 1 : input.page === 'previous' ? -1 : 0
    const start = domainKey === this.#domainKey ? Math.max(0, this.page.offset + shift * (limit ?? 0)) : 0
    const result = input.containingRecordId === undefined
      ? await this.#fetchIds(query.domain, start, query.searchContext)
      : await this.#findContainingPage(query.domain, input.containingRecordId, query.searchContext, request)
    if (!result || request !== this.#request) return
    const { ids, offset } = result
    const full = limit !== null && ids.length === limit
    const end = offset + ids.length
    const count = full
      ? Math.max(end, await group.model.execute<number>('search_count',
        [query.domain as unknown as RpcValue, 0, limit * 100 + offset], query.searchContext).catch(() => end))
      : end
    if (request !== this.#request) return
    const tabCounts = await Promise.all(this.tabs.map(({ count, domain }) => count
      ? group.model.execute<number>('search_count', [['AND', domain, query.screenDomain] as unknown as RpcValue, 0, 1000],
        query.context).catch(() => null)
      : null))
    if (request !== this.#request) return

    group.clear()
    group.load(ids)
    this.#domainKey = domainKey
    this.#initialDomain = undefined
    return this.#page = {
      text: query.text, tab: query.tab, inactive: query.inactive,
      ids, offset, count, tabCounts,
      hasPrevious: offset > 0,
      hasNext: full && count > offset + limit,
    }
  }
}
