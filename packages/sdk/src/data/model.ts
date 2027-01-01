/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/model.js (Sao.Model); see COPYRIGHT and LICENSE.
import type { Domain } from '../domain'
import type { RpcObject, RpcValue } from '../protocol/codec'
import { createDefaultField } from './field'
import { Group } from './group'
import type { GroupInitOptions } from './group'
import type {
  DataRecordLike,
  DataSession,
  FieldAdapter,
  FieldDescription,
  FieldFactory,
  ModelLike,
  RecordReadRow,
  SearchOptions,
} from './types'

export class Model implements ModelLike {
  readonly name: string
  readonly session: DataSession
  fields: Record<string, FieldAdapter> = {}
  readonly #fieldFactory: FieldFactory

  constructor(
    name: string,
    session: DataSession,
    fieldFactory: FieldFactory = createDefaultField,
  ) {
    this.name = name
    this.session = session
    this.#fieldFactory = fieldFactory
  }

  addFields(descriptions: Readonly<Record<string, FieldDescription>>): string[] {
    const added: string[] = []
    for (const [name, desc] of Object.entries(descriptions)) {
      if (!Object.hasOwn(this.fields, name)) {
        this.fields[name] = this.#fieldFactory({ ...desc, name: desc.name || name })
        added.push(name)
      } else {
        Object.assign(this.fields[name].description, desc)
      }
    }
    return added
  }

  async fieldsGet(names?: readonly string[]): Promise<string[]> {
    if (!names && Object.keys(this.fields).length) return []
    const descriptions = await this.execute<Record<string, FieldDescription>>(
      'fields_get', names ? [names as unknown as RpcValue] : [],
    )
    if (descriptions === null || typeof descriptions !== 'object' || Array.isArray(descriptions)) {
      return []
    }
    return this.addFields(descriptions)
  }

  group(options: GroupInitOptions = {}): Group {
    return new Group(this, options)
  }

  async searchGroup(
    domain: Domain,
    options: SearchOptions & { fields?: readonly string[] } = {},
    groupOptions: GroupInitOptions = {},
  ): Promise<Group> {
    const { fields = ['*'] } = options
    const group = this.group(groupOptions)
    const records = group.load(await this.search(domain, options))
    await Promise.all(records.map(record => record.load(fields)))
    return group
  }

  async execute<T = RpcValue>(
    method: string,
    params: readonly RpcValue[] = [],
    context?: RpcObject,
    processException = true,
  ): Promise<T> {
    const result = await this.session.call({
      method: `model.${this.name}.${method}`,
      params,
      context,
      ...(processException ? {} : { processException }),
    })
    return result as T
  }

  async read(
    ids: readonly number[],
    fields: readonly string[],
    context?: RpcObject,
  ): Promise<RecordReadRow[]> {
    if (ids.length === 0) return []
    const result = await this.execute<RecordReadRow[]>('read', [ids, fields], context)
    return Array.isArray(result) ? result : []
  }

  async search(domain: Domain, options: SearchOptions = {}, processException = true): Promise<number[]> {
    const { offset = null, limit = null, order = null, context } = options
    const result = await this.execute<number[]>(
      'search',
      [domain as unknown as RpcValue, offset, limit, order as unknown as RpcValue],
      context,
      processException,
    )
    return Array.isArray(result) ? result : []
  }

  async searchCount(domain: Domain, context?: RpcObject): Promise<number> {
    return this.execute<number>('search_count', [domain as unknown as RpcValue], context)
  }

  async searchRead(
    domain: Domain,
    fields: readonly string[],
    options: SearchOptions = {},
  ): Promise<RecordReadRow[]> {
    const { offset = null, limit = null, order = null, context } = options
    const result = await this.execute<RecordReadRow[]>(
      'search_read',
      [domain as unknown as RpcValue, offset, limit, order as unknown as RpcValue, fields],
      context,
    )
    return Array.isArray(result) ? result : []
  }

  async copy(
    records: readonly Pick<DataRecordLike, 'id'>[],
    context?: RpcObject,
  ): Promise<number[]> {
    if (records.length === 0) return []
    const recordIds = records.map(record => record.id)
    const result = await this.execute<number[]>('copy', [recordIds, {}], context)
    return Array.isArray(result) ? result : []
  }

  async create(values: readonly RpcObject[], context?: RpcObject): Promise<number[]> {
    if (values.length === 0) return []
    const result = await this.execute<number[]>('create', [values], context)
    return Array.isArray(result) ? result : []
  }

  async write(
    ids: readonly number[],
    values: RpcObject,
    context?: RpcObject,
  ): Promise<void> {
    if (ids.length === 0) return
    await this.execute('write', [ids, values], context)
  }

  async delete(ids: readonly number[], context?: RpcObject): Promise<void> {
    if (ids.length === 0) return
    await this.execute('delete', [ids], context)
  }

  async defaultGet(
    fields: readonly string[],
    context?: RpcObject,
  ): Promise<Record<string, unknown>> {
    const result = await this.execute<Record<string, unknown>>(
      'default_get', [fields as unknown as RpcValue], context)
    return result !== null && typeof result === 'object' && !Array.isArray(result)
      ? result : {}
  }
}
