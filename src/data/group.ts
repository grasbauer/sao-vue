/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/model.js (Sao.Group); see COPYRIGHT and LICENSE.
import { isLeaf } from '../domain'
import type { Domain, DomainGroup } from '../domain'
import { stringifyRpc } from '../protocol/codec'
import type { RpcObject, RpcValue } from '../protocol/codec'
import type { ModelAccessProvider } from '../services/metadata'
import type { Model } from './model'
import { DataRecord } from './record'
import { DEFAULT_DATA_CONFIG } from './types'
import type {
  DataConfig,
  FieldDescription,
  GroupLike,
  GroupScreenObserver,
  RecordPathSegment,
  RecordReadRow,
} from './types'

export interface GroupInitOptions {
  readonly context?: RpcObject
  readonly records?: readonly DataRecord[]
  readonly modelAccess?: ModelAccessProvider
  readonly config?: Partial<DataConfig>
}

export class Group implements GroupLike, Iterable<DataRecord> {
  readonly model: Model
  readonly config: DataConfig
  readonly modelAccess?: ModelAccessProvider
  _context: RpcObject
  onWrite: string[] = []
  parent: DataRecord | null = null
  screens: GroupScreenObserver[] = []
  parentName = ''
  children: Group[] = []
  childName = ''
  parentDatetimeField: string | undefined = undefined
  recordRemoved: DataRecord[] = []
  recordDeleted: DataRecord[] = []
  excludeField: string | null = null
  skipModelAccess = false

  readonly #records: DataRecord[] = []
  #readonly = false
  #pendingLoad: Promise<void> | null = null
  #pendingSave: Promise<void> | null = null
  #domain4InversionCache: { key: string; cleaned: Domain } | null = null

  constructor(model: Model, options: GroupInitOptions = {}) {
    this.model = model
    this._context = options.context ? { ...options.context } : {}
    this.modelAccess = options.modelAccess
    this.config = { ...DEFAULT_DATA_CONFIG, ...options.config }
    if (options.records) {
      for (const record of options.records) {
        record.group = this
        this.#records.push(record)
      }
    }
  }

  get records(): readonly DataRecord[] {
    return this.#records
  }

  get length(): number {
    return this.#records.length
  }

  at(index: number): DataRecord | undefined {
    return this.#records.at(index)
  }

  indexOf(record: DataRecord): number {
    return this.#records.indexOf(record)
  }

  sort(compare: (left: DataRecord, right: DataRecord) => number): void {
    this.#records.sort(compare)
  }

  includes(record: DataRecord): boolean {
    return this.#records.includes(record)
  }

  [Symbol.iterator](): IterableIterator<DataRecord> {
    return this.#records[Symbol.iterator]()
  }

  get hasPendingLoad(): boolean {
    return this.#pendingLoad !== null
  }

  get pendingLoad(): Promise<void> {
    return this.#pendingLoad ?? Promise.resolve()
  }

  trackLoad(promise: Promise<void>): Promise<void> {
    const tracked = promise.finally(() => {
      if (this.#pendingLoad === tracked) {
        this.#pendingLoad = null
      }
    })
    this.#pendingLoad = tracked
    return tracked
  }

  get readonly(): boolean {
    if (this.context._datetime) {
      return true
    }
    const access = this.modelAccess?.get(this.model.name)
    if (access && !(access.write || access.create) && !this.skipModelAccess) {
      return true
    }
    return this.#readonly
  }

  set readonly(value: boolean) {
    this.#readonly = value
  }

  get rootGroup(): Group {
    let parent = this.parent
    if (!parent) return this
    let root = parent.group
    while (parent) {
      root = parent.group
      parent = parent.group.parent
    }
    return root
  }

  get(id: number): DataRecord | undefined {
    for (const record of this.#records) {
      if (record.id === id) return record
    }
    return undefined
  }

  load(
    ids: readonly number[],
    modified = false,
    position = -1,
    preloaded: Readonly<Record<number, RecordReadRow>> | null = null,
  ): DataRecord[] {
    let insertAt = position === -1 ? this.#records.length : Math.min(position, this.#records.length)
    const newRecords: DataRecord[] = []
    for (const id of ids) {
      let record = this.get(id)
      if (!record) {
        record = new DataRecord(this.model, id, this)
        this.#records.splice(insertAt, 0, record)
        insertAt += 1
      }
      if (preloaded) void this.applyPreloaded(record, preloaded)
      newRecords.push(record)
    }

    const idSet = new Set(ids)
    this.recordRemoved = this.recordRemoved.filter(record => !idSet.has(record.id))
    this.recordDeleted = this.recordDeleted.filter(record => !idSet.has(record.id))

    if (newRecords.length > 0 && modified) {
      for (const record of newRecords) {
        record.modifiedFields.id = true
      }
      this.recordModified()
    }
    return newRecords
  }

  applyPreloaded(record: DataRecord, preloaded: Readonly<Record<number, RecordReadRow>>): void | Promise<void> {
    if (!Object.hasOwn(preloaded, record.id)) return
    const filtered: Record<string, unknown> = { ...preloaded[record.id] }
    for (const key of Object.keys(record.modifiedFields)) delete filtered[key]
    return record.set(filtered, false, false)
  }

  newRecord(
    withDefault = false,
    id: number | null = null,
    defaults: RpcObject | null = null,
  ): DataRecord {
    const record = new DataRecord(this.model, id, this)
    if (withDefault) {
      void record.defaultGet(defaults)
    }
    return record
  }

  add(record: DataRecord, position = -1, modified = true): DataRecord {
    const insertAt = position === -1
      ? this.#records.length
      : Math.min(position, this.#records.length)
    if (record.group !== this) {
      record.group = this
    }
    if (!this.#records.includes(record)) {
      this.#records.splice(insertAt, 0, record)
    }
    this.recordRemoved = this.recordRemoved.filter(item => item.id !== record.id)
    this.recordDeleted = this.recordDeleted.filter(item => item.id !== record.id)
    record.modifiedFields.id = true

    if (modified && this.parent && Object.hasOwn(this.model.fields, this.parentName)) {
      const field = this.model.fields[this.parentName]
      if (field.isMany2One || field.isReference) {
        const value = field.isReference
          ? [this.parent.model.name, [this.parent.id, '']]
          : [this.parent.id, '']
        record.fieldSetClient(this.parentName, value)
      }
    }
    return record
  }

  remove(
    record: DataRecord,
    remove: boolean,
    forceRemove = false,
    modified = true,
  ): void {
    if (record.id >= 0) {
      if (remove) {
        const delIdx = this.recordDeleted.indexOf(record)
        if (delIdx >= 0) this.recordDeleted.splice(delIdx, 1)
        if (!this.recordRemoved.includes(record)) this.recordRemoved.push(record)
      } else {
        const remIdx = this.recordRemoved.indexOf(record)
        if (remIdx >= 0) this.recordRemoved.splice(remIdx, 1)
        if (!this.recordDeleted.includes(record)) this.recordDeleted.push(record)
      }
    }
    record.modifiedFields.id = true
    if (record.id < 0 || (this.parent !== null && this.parent.id < 0) || forceRemove) {
      this._remove(record)
    }
    if (modified) {
      this.recordModified()
    }
  }

  _remove(record: DataRecord): void {
    const idx = this.#records.indexOf(record)
    if (idx >= 0) {
      this.#records.splice(idx, 1)
    }
    record.destroy()
  }

  unremove(record: DataRecord): void {
    const remIdx = this.recordRemoved.indexOf(record)
    if (remIdx >= 0) this.recordRemoved.splice(remIdx, 1)
    const delIdx = this.recordDeleted.indexOf(record)
    if (delIdx >= 0) this.recordDeleted.splice(delIdx, 1)
    record.group.recordModified()
  }

  clear(): void {
    this.#records.splice(0, this.#records.length)
    this.recordRemoved = []
    this.recordDeleted = []
  }

  recordModified(): void | Promise<void> {
    if (!this.parent) {
      for (const screen of this.screens) {
        screen.recordModified?.()
      }
    } else {
      const parent = this.parent
      parent.modifiedFields[this.childName] = true
      const finish = () => {
        parent.validate(null, true)
        return parent.group.recordModified()
      }
      const field = parent.model.fields[this.childName]
      return field ? field.changed(parent, finish) : finish()
    }
  }

  recordNotify(notifications: RpcValue): void {
    for (const screen of this.screens) {
      screen.recordNotify?.(notifications)
    }
  }

  async deleteRecords(records: readonly DataRecord[]): Promise<void> {
    if (records.length === 0) return
    const rootGroup = this.rootGroup
    if (!records.every(r => r.model.name === this.model.name)) {
      throw new Error('records not from the same model')
    }
    if (!records.every(r => r.group.rootGroup === rootGroup)) {
      throw new Error('records not from the same root group')
    }
    const persisted = records.filter(record => record.id >= 0)
    if (persisted.length === 0) return

    const timestamps: Record<string, RpcValue> = {}
    for (const record of persisted) {
      Object.assign(timestamps, record.getTimestamp())
    }
    const context: RpcObject = { ...this.context, _timestamp: timestamps }
    const recordIds = persisted.map(record => record.id)

    const reloadIds = (await rootGroup.onWriteIds(recordIds)).filter(
      id => !recordIds.includes(id),
    )
    await this.model.execute('delete', [recordIds], context)
    for (const record of persisted) {
      record.destroy()
    }
    if (reloadIds.length > 0) {
      rootGroup.reload(reloadIds)
    }
  }

  async save(): Promise<void> {
    if (this.#pendingSave) {
      await this.#pendingSave
      return this.save()
    }
    const run = async () => {
      const toDelete = this.recordDeleted.slice()
      const tasks = this.#records.filter(record => !toDelete.includes(record)).map(record => record.save(false))
      if (toDelete.length) {
        tasks.push(this.deleteRecords(toDelete).then(() => {
          for (const record of toDelete) this._remove(record)
          this.recordDeleted = this.recordDeleted.filter(record => !toDelete.includes(record))
        }))
      }
      const results = await Promise.allSettled(tasks)
      for (const result of results) {
        if (result.status === 'rejected') throw result.reason
      }
    }
    const pending = run().finally(() => { this.#pendingSave = null })
    this.#pendingSave = pending
    return pending
  }

  async written(ids: number | readonly number[]): Promise<void> {
    const idList = typeof ids === 'number' ? [ids] : ids
    const toReload = (await this.onWriteIds(idList)).filter(id => !idList.includes(id))
    this.rootGroup.reload(toReload)
  }

  reload(ids: readonly number[]): void {
    for (const child of this.children) {
      child.reload(ids)
    }
    for (const id of ids) {
      const record = this.get(id)
      if (record && !record.modified) {
        record.cancel()
      }
    }
  }

  async onWriteIds(ids: readonly number[]): Promise<number[]> {
    const results = await Promise.all(
      this.onWrite.map(fnct => this.model.execute<number[]>(fnct, [ids], this._context)),
    )
    const unique = new Set<number>()
    for (const list of results) {
      if (Array.isArray(list)) {
        for (const id of list) unique.add(id)
      }
    }
    return [...unique]
  }

  setParent(parent: DataRecord | null): void {
    this.parent = parent
    if (parent && parent.model.name === this.model.name) {
      if (!parent.group.children.includes(this)) {
        parent.group.children.push(this)
      }
    }
  }

  async addFields(fields: Readonly<Record<string, FieldDescription>>, notify = true): Promise<void> {
    const added = this.model.addFields(fields)
    if (this.#records.length === 0 || added.length === 0) return
    const newRecords = this.#records.filter(record => record.id < 0)
    if (newRecords.length === 0) return

    const values = await this.model.execute<Record<string, unknown>>(
      'default_get',
      [added],
      this.context,
    )
    if (values && Object.keys(values).length > 0) {
      for (const record of newRecords) {
        await record.setDefault(values, true, false)
      }
      if (notify) await this.recordModified()
    }
  }

  destroy(): void {
    if (this.parent) {
      const idx = this.parent.group.children.indexOf(this)
      if (idx >= 0) {
        this.parent.group.children.splice(idx, 1)
      }
    }
    this.parent = null
  }

  get domain(): Domain {
    const domain: DomainGroup = []
    for (const screen of this.screens) {
      if (screen.attributes?.domain) {
        domain.push(screen.attributes.domain)
      }
    }
    if (this.parent && this.childName && Object.hasOwn(this.parent.model.fields, this.childName)) {
      const field = this.parent.model.fields[this.childName]
      return [domain, field.getDomain(this.parent)]
    }
    return domain
  }

  get context(): RpcObject {
    return this.getContext(false)
  }

  set context(value: RpcObject) {
    this._context = { ...value }
  }

  get localContext(): RpcObject {
    return this.getContext(true)
  }

  getContext(local = false): RpcObject {
    const context: Record<string, RpcValue> = local ? {} : { ...this.model.session.context }
    if (this.parent) {
      const parentContext = this.parent.getContext(local)
      Object.assign(context, parentContext)
      if (this.childName && Object.hasOwn(this.parent.model.fields, this.childName)) {
        const field = this.parent.model.fields[this.childName]
        Object.assign(context, field.getContext(this.parent, parentContext, local))
      }
    }
    Object.assign(context, this._context)
    if (this.parentDatetimeField && this.parent) {
      context._datetime = this.parent.getEval()[this.parentDatetimeField] as RpcValue
    }
    return context
  }

  clean4Inversion(domain: Domain): Domain {
    if (!Array.isArray(domain) || domain.length === 0) {
      return []
    }
    let head: Domain | 'AND' | 'OR' = domain[0] as Domain | 'AND' | 'OR'
    const tail = domain.slice(1) as Domain
    if (head === 'AND' || head === 'OR') {
      // keep boolean operator
    } else if (isLeaf(head)) {
      const fieldName = head[0]
      if (
        Object.hasOwn(this.model.fields, fieldName)
        && this.model.fields[fieldName].description.readonly
      ) {
        head = []
      }
    } else {
      head = this.clean4Inversion(head)
    }
    return [head, ...(this.clean4Inversion(tail) as DomainGroup)]
  }

  domain4Inversion(): Domain {
    const current = this.domain
    const readonlyFields = Object.entries(this.model.fields)
      .filter(([, field]) => Boolean(field.description.readonly))
      .map(([name]) => name)
      .sort()
    const key = `${stringifyRpc(current as unknown as RpcValue)}|${JSON.stringify(readonlyFields)}`
    if (!this.#domain4InversionCache || this.#domain4InversionCache.key !== key) {
      this.#domain4InversionCache = { key, cleaned: this.clean4Inversion(current) }
    }
    return this.#domain4InversionCache.cleaned
  }

  async getByPath(path: readonly RecordPathSegment[]): Promise<DataRecord | null> {
    let record: DataRecord | null = null
    let group: Group | undefined
    for (const [childName, id] of path) {
      const currentGroup = group ?? this
      record = currentGroup.get(id) ?? null
      if (!record) return null
      if (!childName) continue
      await record.load(childName)
      const next: unknown = record.values[childName]
      if (!(next instanceof Group)) return null
      group = next
    }
    return record
  }

  moveRecord(record: DataRecord, targetGroup: Group, position: number): boolean {
    const sourceGroup = record.group
    const sourceIndex = sourceGroup.#records.indexOf(record)
    if (sourceIndex < 0) return false
    if (sourceGroup === targetGroup) {
      let destination = position
      if (sourceIndex < destination) destination -= 1
      destination = Math.max(0, destination)
      sourceGroup.#records.splice(sourceIndex, 1)
      destination = Math.min(destination, sourceGroup.#records.length)
      sourceGroup.#records.splice(destination, 0, record)
      void sourceGroup.recordModified()
      return true
    }

    sourceGroup.#records.splice(sourceIndex, 1)
    const parentName = sourceGroup.parentName
    targetGroup.add(record, position, true)
    record.group = targetGroup
    if (parentName) {
      record.modifiedFields[parentName] = true
      if (!targetGroup.parent) record.values[parentName] = null
    }
    void sourceGroup.recordModified()
    void targetGroup.recordModified()
    return true
  }

  async setSequence(field: string, position: number): Promise<void> {
    let changed: DataRecord | false = false
    let prev: DataRecord | null = null
    const cmp = position === 0
      ? (a: number, b: number) => a > b
      : (a: number, b: number) => a < b
    let maxId = Math.max(0, ...this.#records.map(r => r.id))

    for (const record of this.#records) {
      if (record.getLoaded([field]) || changed || record.id < 0) {
        let index: number | null = null
        let prevId = 0
        if (prev) {
          await prev.load(field)
          index = prev.fieldGet(field) as number | null
          prevId = prev.id >= 0 ? prev.id : maxId++
        }
        let update = false
        const value = record.fieldGet(field) as number | null
        if (value === null) {
          if (index) {
            update = true
          } else if (prev) {
            if (record.id >= 0) {
              update = cmp(record.id, prevId)
            } else if (position === 0) {
              update = true
            }
          }
        } else if (value === index) {
          if (prev) {
            if (record.id >= 0) {
              update = cmp(record.id, prevId)
            } else if (position === 0) {
              update = true
            }
          }
        } else if (value <= (index || 0)) {
          update = true
        }
        if (update) {
          const nextIndex = (index === null ? 0 : index) + 1
          await record.fieldSetClient(field, nextIndex)
          changed = record
        }
      }
      prev = record
    }
  }
}
