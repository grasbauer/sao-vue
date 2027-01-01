/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/model.js (Sao.Record); see COPYRIGHT and LICENSE.
import type { Domain } from '../domain'
import { Decoder } from '../domain/pyson'
import { stringifyRpc } from '../protocol/codec'
import type { RpcObject, RpcValue } from '../protocol/codec'
import { createEvalEnvironment } from './eval-environment'
import { Group } from './group'
import type { Model } from './model'
import type {
  DataRecordLike,
  FieldAdapter,
  FieldDescription,
  RecordPathSegment,
  RecordReadRow,
} from './types'

const REC_NAMED_TYPES = new Set(['many2one', 'one2one', 'reference'])
const SELECTION_TYPES = new Set(['selection', 'multiselection'])
const X2M_TYPES = new Set(['one2many', 'many2many'])

function isSubsetOf<T>(subset: ReadonlySet<T>, superset: ReadonlySet<T>): boolean {
  for (const item of subset) {
    if (!superset.has(item)) return false
  }
  return true
}

function hasIntersection<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  for (const item of a) {
    if (b.has(item)) return true
  }
  return false
}

export function getX2mSubFields(description: FieldDescription, prefix: string): string[] {
  if (!description.visible || !description.views) return []
  const viewEntries = Object.entries(description.views)
  if (viewEntries.length === 0) return []

  const [[, view]] = viewEntries
  const subFields = view.fields ?? {}
  const result: string[] = []

  for (const [subName, subDef] of Object.entries(subFields)) {
    const path = `${prefix}.${subName}`
    result.push(path)
    if (REC_NAMED_TYPES.has(subDef.type)) {
      result.push(`${path}.rec_name`)
    } else if (SELECTION_TYPES.has(subDef.type)) {
      result.push(`${path}:string`)
    } else if (X2M_TYPES.has(subDef.type)) {
      result.push(...getX2mSubFields(subDef, path))
    }
  }

  result.push(`${prefix}._timestamp`, `${prefix}._write`, `${prefix}._delete`)
  return result
}

export class DataRecord implements DataRecordLike {
  static idCounter = -1

  readonly model: Model
  group: Group
  id: number
  readonly values: Record<string, unknown> = {}
  readonly modifiedFields: Record<string, boolean> = {}
  readonly loaded: Record<string, boolean> = {}
  readonly stateAttrs: Record<string, Record<string, unknown>> = {}
  readonly autocompletion: Record<string, unknown[]> = {}
  buttonClicks: Record<string, RpcValue> = {}
  linksCounts: Record<number, (number | string)[]> = {}
  resources: RpcValue | null = null
  _timestamp: string | null = null
  _write = true
  _delete = true
  exception = false
  destroyed = false

  #savePending: Promise<void> | null = null
  #writing = false
  #changePending: Promise<void> | null = null
  #clientEditPending: Promise<void> | null = null
  #changeEpoch = 0
  readonly #edits = new Set<Promise<unknown>>()

  constructor(model: Model, id: number | null = null, group?: Group) {
    this.model = model
    this.group = group ?? new Group(model)
    this.id = id === null ? DataRecord.idCounter : id
    if (this.id < 0) {
      DataRecord.idCounter -= 1
    }
  }

  get modified(): boolean {
    return Object.keys(this.modifiedFields).length > 0
  }

  isLoaded(name: string): boolean {
    return this.id < 0 || Object.hasOwn(this.loaded, name)
  }

  getLoaded(fields?: readonly string[]): boolean {
    if (this.id < 0) return true
    const targets = fields ?? Object.keys(this.model.fields)
    for (const fname of targets) {
      if (!Object.hasOwn(this.loaded, fname) && !Object.hasOwn(this.modifiedFields, fname)) {
        return false
      }
    }
    return true
  }

  async reload(fields?: readonly string[]): Promise<void> {
    if (this.id < 0) return
    if (!fields) {
      await this.load('*')
      return
    }
    await Promise.all(fields.map(field => this.load(field)))
  }

  async load(name: string | readonly string[]): Promise<void> {
    if (Array.isArray(name) && name.includes('*')) name = '*'
    if (this.destroyed) return
    const requested = Array.isArray(name)
      ? name.filter(fname => Object.hasOwn(this.model.fields, fname))
      : null
    if (requested) {
      if (!requested.length || requested.every(fname => this.isLoaded(fname))) return
    } else if (this.isLoaded(name as string)) return
    if (this.group.hasPendingLoad) {
      await this.group.pendingLoad
      return this.load(name)
    }

    const id2record = new Map<number, DataRecord>([[this.id, this]])
    let loading: 'eager' | 'lazy'
    let views: Set<unknown>

    if (name === '*') {
      loading = 'eager'
      views = new Set()
      for (const field of Object.values(this.model.fields)) {
        if ((field.description.loading ?? 'eager') === 'lazy') {
          loading = 'lazy'
        }
        for (const view of field.views) {
          views.add(view)
        }
      }
    } else if (requested) {
      const targets = requested.map(fname => this.model.fields[fname])
      loading = targets.some(field => (field.description.loading ?? 'eager') === 'lazy')
        ? 'lazy' : 'eager'
      views = new Set(targets.flatMap(field => [...field.views]))
    } else {
      const target = this.model.fields[name as string]
      if (!target) return
      loading = target.description.loading ?? 'eager'
      views = target.views
    }

    let candidateFields: Record<string, FieldAdapter>
    let viewsMatch: (fieldViews: ReadonlySet<unknown>) => boolean
    if (loading === 'eager') {
      candidateFields = {}
      for (const [fname, field] of Object.entries(this.model.fields)) {
        if ((field.description.loading ?? 'eager') === 'eager') {
          candidateFields[fname] = field
        }
      }
      viewsMatch = fieldViews => isSubsetOf(views, fieldViews)
    } else {
      candidateFields = this.model.fields
      viewsMatch = fieldViews => hasIntersection(views, fieldViews)
    }

    const fnames: string[] = []
    for (const [fname, field] of Object.entries(candidateFields)) {
      if (requested && !requested.includes(fname)) continue
      if (!Object.hasOwn(this.loaded, fname) && (views.size === 0 || viewsMatch(field.views))) {
        fnames.push(fname)
      }
    }
    if (!fnames.length && requested) return

    let relatedReadLimit: number | null = null
    const fnamesToFetch: string[] = fnames.slice()
    for (const fname of fnames) {
      const desc = this.model.fields[fname].description
      if (REC_NAMED_TYPES.has(desc.type)) {
        fnamesToFetch.push(`${fname}.rec_name`)
      } else if (SELECTION_TYPES.has(desc.type) && (desc.loading ?? 'lazy') === 'eager') {
        fnamesToFetch.push(`${fname}:string`)
      } else if (X2M_TYPES.has(desc.type) && loading === 'lazy') {
        const subFields = getX2mSubFields(desc, fname)
        fnamesToFetch.push(...subFields)
        if (subFields.length > 0) {
          relatedReadLimit = this.group.config.displaySize
        }
      }
    }

    if (!fnames.includes('rec_name')) {
      fnamesToFetch.push('rec_name')
    }
    fnamesToFetch.push('_timestamp', '_write', '_delete')

    const context: Record<string, RpcValue> = { ...this.getContext() }
    if (relatedReadLimit !== null) {
      context.related_read_limit = relatedReadLimit
    }

    if (loading === 'eager') {
      const limit = Math.max(
        1,
        Math.trunc(this.group.config.limit / Math.min(fnamesToFetch.length, 10)),
      )
      const contextJson = stringifyRpc(context)
      const filterGroup = (record: DataRecord) =>
        !record.destroyed && record.id >= 0 && (requested
          ? requested.some(fname => !Object.hasOwn(record.loaded, fname))
          : !Object.hasOwn(record.loaded, name as string))
      const filterParentGroup = (record: DataRecord) =>
        filterGroup(record)
        && !id2record.has(record.id)
        && (record.group === this.group || stringifyRpc(record.getContext()) === contextJson)

      let scanRecords: readonly DataRecord[]
      let filter: (record: DataRecord) => boolean
      if (this.group.parent && this.group.parent.model.name === this.model.name) {
        scanRecords = this.group.parent.group.children.flatMap(child => [...child.records])
        filter = filterParentGroup
      } else {
        scanRecords = this.group.records
        filter = filterGroup
      }

      const idx = scanRecords.indexOf(this)
      if (idx >= 0) {
        const length = scanRecords.length
        let n = 1
        while (
          id2record.size < limit
          && (idx - n >= 0 || idx + n < length)
          && n < 2 * limit
        ) {
          if (idx - n >= 0) {
            const candidate = scanRecords[idx - n]
            if (filter(candidate)) id2record.set(candidate.id, candidate)
          }
          if (idx + n < length && id2record.size < limit) {
            const candidate = scanRecords[idx + n]
            if (filter(candidate)) id2record.set(candidate.id, candidate)
          }
          n += 1
        }
      }
    }

    for (const [fname, field] of Object.entries(this.model.fields)) {
      if (field.description.type === 'binary' && fnamesToFetch.includes(fname)) {
        context[`${this.model.name}.${fname}`] = 'size'
      }
    }

    const epochs = new Map([...id2record.values()].map(record => [record, record.#changeEpoch]))
    const succeed = async (rows: readonly RecordReadRow[], isException = false) => {
      const id2value = new Map<number, RecordReadRow>()
      const pending: Promise<void>[] = []
      for (const row of rows) {
        id2value.set(Number(row.id), row)
      }
      for (const [id, record] of id2record) {
        if (!record.#isCurrent(epochs.get(record)!)) continue
        if (!record.exception) {
          record.exception = isException
        }
        const row = id2value.get(id)
        if (row) {
          const filtered: Record<string, unknown> = { ...row }
          for (const key of Object.keys(record.modifiedFields)) {
            delete filtered[key]
            delete filtered[`${key}.`]
            delete filtered[`${key}:string`]
          }
          const applied = record.set(filtered, false)
          if (applied) pending.push(applied)
        }
      }
      await Promise.all(pending)
    }

    const failed = () => {
      const defaultValues: Record<string, unknown> = {}
      for (const fname of fnamesToFetch) {
        if (fname !== 'id') defaultValues[fname] = null
      }
      const fallbackRows: RecordReadRow[] = []
      for (const id of id2record.keys()) {
        fallbackRows.push({ id, ...defaultValues })
      }
      return succeed(fallbackRows, true)
    }

    const idsToRead = [...id2record.keys()]
    const loadPromise = this.model.read(idsToRead, fnamesToFetch, context).then(
      rows => succeed(rows, false),
      () => failed(),
    )
    return this.group.trackLoad(loadPromise)
  }

  set(values: Readonly<Record<string, unknown>>, modified = true, validate = true): void | Promise<void> {
    const later: Record<string, unknown> = {}
    const fieldnames: string[] = []
    const pending: Promise<void>[] = []

    for (const [name, value] of Object.entries(values)) {
      if (name === '_timestamp') {
        if (!this._timestamp) {
          this._timestamp = value as string | null
        }
        continue
      }
      if (name === '_write') {
        this._write = Boolean(value)
        continue
      }
      if (name === '_delete') {
        this._delete = Boolean(value)
        continue
      }
      if (!Object.hasOwn(this.model.fields, name)) {
        if (name === 'rec_name') {
          this.values[name] = value
        }
        continue
      }
      const field = this.model.fields[name]
      if (field.isOne2Many) {
        later[name] = value
        continue
      }
      if (field.isMany2One || field.isReference) {
        const related = `${name}.`
        this.values[related] = values[related] ?? {}
      } else if (field.isSelection) {
        const related = `${name}:string`
        if (Object.hasOwn(values, related)) {
          this.values[related] = values[related]
        } else {
          delete this.values[related]
        }
      }
      const applied = field.set(this, value)
      if (applied) pending.push(applied)
      this.loaded[name] = true
      fieldnames.push(name)
    }

    for (const [name, value] of Object.entries(later)) {
      const applied = this.model.fields[name].set(this, value, false, values[`${name}.`])
      if (applied) pending.push(applied)
      this.loaded[name] = true
      fieldnames.push(name)
    }

    const finish = () => {
      if (this.destroyed) return
      if (validate) this.validate(fieldnames, true)
      if (modified) return this.setModified()
    }
    if (pending.length) return Promise.all(pending).then(finish)
    return finish()
  }

  get(): Record<string, unknown> {
    const result: Record<string, unknown> = {}
    for (const [name, field] of Object.entries(this.model.fields)) {
      if (field.description.readonly && !(field.isOne2Many && !field.isMany2Many)) {
        continue
      }
      if (this.modifiedFields[name] === undefined && this.id >= 0) {
        continue
      }
      const value = field.get(this)
      if (field.isOne2Many && Array.isArray(value) && value.length === 0) {
        continue
      }
      result[name] = value
    }
    return result
  }

  invalidFields(): Record<string, unknown> {
    const invalid: Record<string, unknown> = {}
    for (const [fname, field] of Object.entries(this.model.fields)) {
      const flag = field.getStateAttrs(this).invalid
      if (flag) invalid[fname] = flag
    }
    return invalid
  }

  getContext(local = false): RpcObject {
    return local ? this.group.localContext : this.group.context
  }

  fieldGet(name: string): unknown {
    return this.model.fields[name].get(this)
  }

  fieldSet(name: string, value: unknown): void | Promise<void> {
    return this.model.fields[name].set(this, value)
  }

  fieldGetClient(name: string): unknown {
    return this.model.fields[name].getClient(this)
  }

  fieldSetClient(name: string, value: unknown, forceChange = false): void | Promise<void> {
    if (this.#writing && this.#savePending) {
      const apply = () => {
        if (!this.destroyed) return this.fieldSetClient(name, value, forceChange)
      }
      return this.#savePending.then(apply, apply)
    }
    const previous = this.#clientEditPending ?? this.#changePending
    if (previous) {
      const epoch = this.#changeEpoch
      const apply = () => {
        if (this.#isCurrent(epoch)) return this.fieldSetClient(name, value, forceChange)
      }
      return this.#trackEdit(previous.then(apply, apply))
    }
    const applied = this.model.fields[name].setClient(this, value, forceChange)
    if (applied) {
      const pending = applied.finally(() => {
        if (this.#clientEditPending === pending) this.#clientEditPending = null
      })
      this.#clientEditPending = pending
      return this.#trackEdit(pending)
    }
  }

  defaultGet(defaults: RpcObject | null = null): Promise<Record<string, unknown> | undefined> {
    return this.#trackEdit(this.#defaultGet(defaults))
  }

  async #defaultGet(defaults: RpcObject | null): Promise<Record<string, unknown> | undefined> {
    const fieldNames = Object.keys(this.model.fields)
    if (fieldNames.length === 0) return undefined
    const context: Record<string, RpcValue> = { ...this.getContext() }
    if (defaults) {
      for (const [name, value] of Object.entries(defaults)) {
        if (!Object.hasOwn(context, `default_${name}`)) {
          context[`default_${name}`] = value
        }
      }
    }
    const epoch = this.#changeEpoch
    const values = {
      ...(await this.model.execute<Record<string, unknown>>('default_get', [fieldNames], context)),
    }
    if (!this.#isCurrent(epoch)) return undefined
    if (this.group.parent && Object.hasOwn(this.group.model.fields, this.group.parentName)) {
      const parentField = this.group.model.fields[this.group.parentName]
      if (parentField.isReference) {
        values[this.group.parentName] = [this.group.parent.model.name, this.group.parent.id]
      } else if (parentField.description.relation === this.group.parent.model.name) {
        values[this.group.parentName] = this.group.parent.id
      }
    }
    await this.setDefault(values)
    return values
  }

  setDefault(
    values: Readonly<Record<string, unknown>>,
    validate = true,
    modified = true,
  ): Promise<void> {
    return this.#trackEdit(this.#setDefault(values, validate, modified))
  }

  async #setDefault(
    values: Readonly<Record<string, unknown>>,
    validate = true,
    modified = true,
  ): Promise<void> {
    const pending: Array<void | Promise<void>> = []
    const fieldNames: string[] = []
    const epoch = this.#changeEpoch
    for (const [fname, value] of Object.entries(values)) {
      if (fname === '_write') {
        this._write = Boolean(value)
        continue
      }
      if (fname === '_delete') {
        this._delete = Boolean(value)
        continue
      }
      if (fname === '_timestamp') {
        this._timestamp = value as string | null
        continue
      }
      if (!Object.hasOwn(this.model.fields, fname)) continue
      if (fname === this.group.excludeField) continue
      const field = this.model.fields[fname]
      if (field.isMany2One || field.isReference) {
        const related = `${fname}.`
        this.values[related] = values[related] ?? {}
      }
      pending.push(field.setDefault(this, value))
      this.loaded[fname] = true
      fieldNames.push(fname)
    }
    await Promise.all(pending)
    if (!this.#isCurrent(epoch)) return
    await this.#runChanges(fieldNames)
    if (!this.#isCurrent(epoch)) return
    if (validate) {
      this.validate(null, true)
    }
    if (modified) {
      await this.setModified()
      await Promise.all(this.group.rootGroup.screens.map(screen => screen.display?.()))
    }
  }

  async save(forceReload = true): Promise<void> {
    if (this.#savePending) {
      await this.#savePending
      return this.save(forceReload)
    }
    const run = async () => {
      const edits = this.#collectEdits()
      if (edits.length) await this.#settleEdits(edits)
      if (this.destroyed) return
      const context: Record<string, RpcValue> = { ...this.getContext() }
      if (this.id < 0 || this.modified) {
        this.#writing = true
        const values = this.get() as RpcObject
        if (this.id < 0) {
          const ids = await this.model.execute<number[]>('create', [[values]], context)
          this.id = ids[0]
        } else if (Object.keys(values).length > 0) {
          context._timestamp = this.getTimestamp()
          await this.model.execute('write', [[this.id], values], context)
        }
        this.cancel()
        if (forceReload) {
          await this.reload()
        }
        await this.group.written(this.id)
      }
      if (this.group.parent) {
        delete this.group.parent.modifiedFields[this.group.childName]
        await this.group.parent.save(forceReload)
      }
    }
    const tracked = run().finally(() => {
      this.#writing = false
      if (this.#savePending === tracked) this.#savePending = null
    })
    this.#savePending = tracked
    return tracked
  }

  #collectEdits(): Promise<unknown>[] {
    const edits = [...this.#edits]
    for (const value of Object.values(this.values)) {
      if (!(value instanceof Group)) continue
      for (const record of value) {
        if (!record.destroyed && !record.removed && !record.deleted) edits.push(...record.#collectEdits())
      }
    }
    return edits
  }

  settleEdits(): Promise<void> {
    return this.#settleEdits()
  }

  async #settleEdits(edits = this.#collectEdits()): Promise<void> {
    while (edits.length) {
      await Promise.all(edits)
      edits = this.#collectEdits()
    }
  }

  getTimestamp(): Record<string, string | null> {
    const timestamps: Record<string, string | null> = {
      [`${this.model.name},${this.id}`]: this._timestamp,
    }
    for (const [fname, field] of Object.entries(this.model.fields)) {
      if (!Object.hasOwn(this.loaded, fname)) continue
      Object.assign(timestamps, field.getTimestamp(this))
    }
    return timestamps
  }

  getEval(): Record<string, unknown> {
    const value: Record<string, unknown> = {}
    for (const [key, field] of Object.entries(this.model.fields)) {
      if (!Object.hasOwn(this.loaded, key) && this.id >= 0) continue
      value[key] = field.getEval(this)
    }
    value.id = this.id
    return value
  }

  getOnChangeValue(skip?: readonly string[]): Record<string, unknown> {
    const value: Record<string, unknown> = {}
    for (const [key, field] of Object.entries(this.model.fields)) {
      if (skip?.includes(key)) continue
      if (this.id >= 0 && (!this.loaded[key] || !this.modifiedFields[key])) continue
      value[key] = field.getOnChangeValue(this)
    }
    value.id = this.id
    return value
  }

  getOnChangeArgs(args: readonly string[]): RpcObject {
    const environment = createEvalEnvironment(this, 'on_change')
    return Object.fromEntries(args.flatMap(arg => {
      let value: unknown = environment
      for (const part of arg.split('.')) {
        value = value == null ? undefined : (value as Record<string, unknown>)[part]
      }
      return value === undefined ? [] : [[arg, value as RpcValue]]
    }))
  }

  async setOnChange(values: Readonly<Record<string, unknown>>, load = true): Promise<void> {
    const epoch = this.#changeEpoch
    for (const [name, value] of Object.entries(values)) {
      if (!this.#isCurrent(epoch)) return
      if (!Object.hasOwn(this.model.fields, name)) continue
      const field = this.model.fields[name]
      if (load && !this.getLoaded([name])) await this.load(name)
      if (!this.#isCurrent(epoch)) return
      if (field.isMany2One || field.isReference) this.values[`${name}.`] = values[`${name}.`] ?? {}
      await field.setOnChange(this, value)
      if (this.#isCurrent(epoch)) this.loaded[name] = true
    }
  }

  async #notifyChanged(fieldNames: readonly string[], fields: readonly string[], epoch: number): Promise<void> {
    if (!this.#isCurrent(epoch) || !fields.some(name => fieldNames.includes(name))) return
    const notifications = await this.model.execute('on_change_notify', [this.getOnChangeArgs(fields)], this.getContext())
      .catch(() => undefined)
    if (notifications !== undefined && this.#isCurrent(epoch)) this.group.recordNotify(notifications)
  }

  async #onChange(fieldNames: readonly string[], notifications: readonly string[], epoch: number): Promise<void> {
    const args = fieldNames.flatMap(name => this.model.fields[name].description.on_change ?? [])
    const changed = [...fieldNames]
    if (args.length) {
      const values = { ...this.getOnChangeArgs(args), id: this.id }
      const single = fieldNames.length === 1
      const result = await this.model.execute<RpcObject>(
        single ? `on_change_${fieldNames[0]}` : 'on_change',
        single ? [values] : [values, fieldNames],
        this.getContext(), false,
      ).catch(() => null)
      if (!result || !this.#isCurrent(epoch)) return
      await this.setOnChange(result)
      changed.push(...Object.keys(result))
    }
    await this.#notifyChanged(changed, notifications, epoch)
  }

  async #onChangeWith(fieldNames: readonly string[], notifications: readonly string[], epoch: number): Promise<void> {
    const first: string[] = []
    const later: string[] = []
    for (const [name, field] of Object.entries(this.model.fields)) {
      const depends = field.description.on_change_with ?? []
      if (!depends.some(dep => fieldNames.includes(dep))) continue
      if (depends.some(dep => first.includes(dep))) later.push(name)
      else first.push(name)
    }
    for (const [index, names] of [first, later].entries()) {
      if (!names.length) continue
      const args = names.flatMap(name => [...(this.model.fields[name].description.on_change_with ?? []), name])
      const values = this.getOnChangeArgs(args)
      if (index === 0) {
        for (const name of names) {
          const field = this.model.fields[name]
          if (field.isMany2One || field.isReference) delete this.values[`${name}.`]
        }
      }
      let result: RpcObject | null
      try {
        if (names.length === 1 || values.id === undefined) {
          result = {}
          for (const name of names) {
            if (!this.#isCurrent(epoch)) return
            Object.assign(result, await this.model.execute<RpcObject>(
              `on_change_with_${name}`, [values], this.getContext(), false,
            ))
          }
        } else {
          result = await this.model.execute<RpcObject>(
            'on_change_with', [{ ...values, id: this.id }, names], this.getContext(), false,
          )
        }
      } catch {
        return
      }
      if (!result || !this.#isCurrent(epoch)) return
      await this.setOnChange(result)
    }
    await this.#notifyChanged(fieldNames, notifications, epoch)
  }

  async #autocompleteWith(name: string, epoch: number): Promise<void> {
    for (const [fieldName, field] of Object.entries(this.model.fields)) {
      if (!this.#isCurrent(epoch)) return
      const depends = field.description.autocomplete ?? []
      if (!depends.includes(name)) continue
      this.autocompletion[fieldName] = []
      const result = await this.model.execute<unknown[]>(
        `autocomplete_${fieldName}`, [this.getOnChangeArgs(depends)], this.getContext(), false,
      ).catch(() => [])
      if (this.#isCurrent(epoch)) this.autocompletion[fieldName] = result
    }
  }

  #isCurrent(epoch: number): boolean {
    return !this.destroyed && this.#changeEpoch === epoch
  }

  #trackEdit<T>(edit: Promise<T>): Promise<T> {
    this.#edits.add(edit)
    const finish = () => { this.#edits.delete(edit) }
    void edit.then(finish, finish)
    return edit
  }

  fieldChanged(name: string, after?: () => void | Promise<void>): void | Promise<void> {
    return this.#runChanges([name], name, after)
  }

  #runChanges(
    fieldNames: readonly string[], autocomplete?: string, after?: () => void | Promise<void>,
  ): void | Promise<void> {
    if (!fieldNames.length) return
    const relevant = (names?: readonly string[]) => names?.some(name => fieldNames.includes(name))
    const hasRules = this.model.session.notificationFields ||
      fieldNames.some(name => this.model.fields[name].description.on_change?.length) ||
      Object.values(this.model.fields).some(({ description }) => relevant(description.on_change_with) ||
        (autocomplete !== undefined && description.autocomplete?.includes(autocomplete)))
    if (!hasRules && !this.#changePending) {
      if (autocomplete !== undefined) this.setFieldContext()
      return after?.()
    }
    const epoch = this.#changeEpoch
    const run = async () => {
      if (!this.#isCurrent(epoch)) return
      const notifications = await Promise.resolve(this.model.session.notificationFields?.(this.model.name))
        .catch(() => []) ?? []
      if (!this.#isCurrent(epoch)) return
      await this.#onChange(fieldNames, notifications, epoch)
      if (!this.#isCurrent(epoch)) return
      await this.#onChangeWith(fieldNames, notifications, epoch)
      if (autocomplete !== undefined && this.#isCurrent(epoch)) {
        await this.#autocompleteWith(autocomplete, epoch)
        if (this.#isCurrent(epoch)) this.setFieldContext()
      }
    }
    const pending = this.#changePending ? this.#changePending.then(run, run) : run()
    this.#changePending = pending
    const finish = () => { if (this.#changePending === pending) this.#changePending = null }
    void pending.then(finish, finish)
    return this.#trackEdit(after
      ? pending.then(() => { if (this.#isCurrent(epoch)) return after() })
      : pending)
  }

  exprEval(expr: unknown): unknown {
    if (typeof expr !== 'string') return expr
    if (!expr) return undefined
    if (expr === '[]') return []
    if (expr === '{}') return {}

    const ctx: Record<string, unknown> = this.getEval()
    ctx.context = this.getContext()
    ctx.active_model = this.model.name
    ctx.active_id = this.id
    if (this.group.parent && this.group.parentName) {
      ctx[`_parent_${this.group.parentName}`] = createEvalEnvironment(this.group.parent)
    }
    return new Decoder(ctx).decode(expr)
  }

  async recName(): Promise<string> {
    const rows = await this.model.read([this.id], ['rec_name'], this.getContext())
    return typeof rows[0]?.rec_name === 'string' ? rows[0].rec_name : ''
  }

  validate(
    fieldNames: readonly string[] | null = null,
    softvalidation = false,
    preValidate?: Domain,
  ): boolean {
    let valid = true
    for (const [fname, field] of Object.entries(this.model.fields)) {
      if (fieldNames && !fieldNames.includes(fname)) continue
      if (!this.getLoaded([fname])) continue
      if (field.description.readonly && !field.isOne2Many) continue
      if (fname === this.group.excludeField || fname === this.group.parentName) continue
      if (!field.validate(this, softvalidation, preValidate)) {
        valid = false
      }
    }
    return valid
  }

  async preValidate(): Promise<boolean> {
    await this.#settleEdits()
    if (!this.modified) return true
    return this.model.execute<boolean>(
      'pre_validate', [this.getOnChangeArgs([...Object.keys(this.modifiedFields), 'id'])], this.getContext(),
    )
  }

  async onScanCode(code: string, depends: string | readonly string[]): Promise<boolean> {
    const epoch = this.#changeEpoch
    const args = this.exprEval(depends) as readonly string[]
    const values = { ...this.getOnChangeArgs(args), id: this.id }
    const changes = await this.model.execute<RpcObject>('on_scan_code', [values, code], this.getContext(), false)
    if (!this.#isCurrent(epoch)) return false
    await this.setOnChange(changes)
    if (!this.#isCurrent(epoch)) return false
    await this.setModified()
    return Object.keys(changes).length > 0
  }

  reset(values: Readonly<Record<string, unknown>>): void | Promise<void> {
    this.cancel()
    const pending = this.set(values)
    const parent = this.group.parent
    if (!parent || !Object.hasOwn(parent.model.fields, this.group.childName)) return pending
    const update = () => parent.#runChanges([this.group.childName])
    return pending ? pending.then(update) : update()
  }

  cancel(): void {
    this.#changeEpoch++
    this.#changePending = null
    this.#clientEditPending = null
    this.#edits.clear()
    for (const key of Object.keys(this.loaded)) delete this.loaded[key]
    for (const key of Object.keys(this.values)) {
      const value = this.values[key]
      if (value instanceof Group) value.destroy()
      delete this.values[key]
    }
    for (const key of Object.keys(this.modifiedFields)) delete this.modifiedFields[key]
    this._timestamp = null
    this.buttonClicks = {}
    this.linksCounts = {}
    this.exception = false
  }

  get rootParent(): DataRecord {
    let parent = this.group.parent
    if (!parent) return this
    while (parent.group.parent) {
      parent = parent.group.parent
    }
    return parent
  }

  getPath(group?: Group): RecordPathSegment[] {
    const path: RecordPathSegment[] = [['', this.id]]
    if (this.group === group) return path
    let childName = this.group.childName
    let current = this.group.parent
    while (current) {
      path.push([childName, current.id])
      if (current.group === group) break
      childName = current.group.childName
      current = current.group.parent
    }
    path.reverse()
    return path
  }

  getIndexPath(group?: Group): number[] {
    const path: number[] = [this.group.indexOf(this)]
    if (this.group === group) return path
    let current = this.group.parent
    while (current) {
      path.push(current.group.indexOf(current))
      if (current.group === group) break
      current = current.group.parent
    }
    path.reverse()
    return path
  }

  async childrenGroup(fieldName: string): Promise<Group | undefined> {
    if (!fieldName) return undefined
    if (!this.getLoaded([fieldName])) {
      await this.load(fieldName)
    }
    const group = this.values[fieldName]
    if (!(group instanceof Group)) return undefined

    if (group.model.name === this.group.model.name && group.model.fields !== this.group.model.fields) {
      Object.assign(this.group.model.fields, group.model.fields)
      group.model.fields = this.group.model.fields
    }
    group.onWrite = this.group.onWrite
    group.readonly = this.group.readonly
    Object.assign(group._context, this.group._context)
    return group
  }

  get deleted(): boolean {
    return this.group.recordDeleted.includes(this)
  }

  get removed(): boolean {
    return this.group.recordRemoved.includes(this)
  }

  get readonly(): boolean {
    return (
      this.deleted
      || this.removed
      || this.exception
      || this.group.readonly
      || !this._write
    )
  }

  get deletable(): boolean {
    return this._delete
  }

  get identity(): string {
    const values: Record<string, unknown> = {}
    for (const name of Object.keys(this.values)) {
      const field = this.model.fields[name]
      if (!field) continue
      values[name] = field.isBinary && field.getSize ? field.getSize(this) : field.get(this)
    }
    return JSON.stringify(values)
  }

  setFieldContext(): void {
    for (const [name, field] of Object.entries(this.model.fields)) {
      const value = this.values[name]
      if (!(value instanceof Group)) continue
      const contextExpr = field.description.context
      if (contextExpr) {
        const evaluated = this.exprEval(contextExpr)
        if (evaluated !== null && typeof evaluated === 'object' && !Array.isArray(evaluated)) {
          value.context = evaluated as RpcObject
        }
      }
    }
  }

  async getResources(reload = false): Promise<RpcValue | null> {
    if (this.id >= 0 && (!this.resources || reload)) {
      this.resources = await this.model.execute('resources', [this.id], this.getContext())
    }
    return this.resources
  }

  async getButtonClicks(name: string): Promise<RpcValue | undefined> {
    if (this.id < 0) return undefined
    if (Object.hasOwn(this.buttonClicks, name)) {
      return this.buttonClicks[name]
    }
    const clicks = await this.model.session.call({
      method: 'model.ir.model.button.click.get_click',
      params: [this.model.name, name, this.id],
    })
    this.buttonClicks[name] = clicks
    return clicks
  }

  setModified(field?: string): void | Promise<void> {
    if (field) {
      this.modifiedFields[field] = true
    }
    return this.group.recordModified()
  }

  destroy(): void {
    this.#changeEpoch++
    for (const val of Object.values(this.values)) {
      if (val && typeof val === 'object' && 'destroy' in val && typeof (val as { destroy: unknown }).destroy === 'function') {
        (val as { destroy(): void }).destroy()
      }
    }
    this.destroyed = true
  }
}
