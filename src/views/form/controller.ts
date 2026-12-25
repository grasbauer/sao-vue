/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form).
import { nextTick, ref, toRaw } from 'vue'
import type { DataRecord } from '../../data'
import type { DataRecordLike } from '../../data/types'
import type { ScreenButton, ScreenView } from '../../screens/view'
import { viewFields } from '../../screens/view'
import type { ViewScreen } from '../registry'
import type { FormNode } from '../schema'
import { findFirstFocusWidget, findFocusableChild, focusElement, isElementVisible } from './focus'
import {
  collectFormButtons,
  computeFormVisibility,
  evaluateStates,
  evaluateStateWidgetInvisible,
} from './state'
import type { FormActionPorts, FormDescriptor } from './state'

export interface FormWidgetHandle {
  readonly name: string
  readonly element?: () => Element | null
  commit?(): void | Promise<void>
  modified?(): boolean
}

export interface NotebookHandle {
  readonly node: Extract<FormNode, { type: 'notebook' }>
  getActiveIndex(): number
  setActiveIndex(index: number | null): void
  getPageElement(index: number): Element | null
  getPageCount(): number
}

export interface ExpanderHandle {
  readonly node: Extract<FormNode, { type: 'group' }>
  isExpanded(): boolean
  setExpanded(expanded: boolean): void
  getElement(): Element | null
}

let formInstanceCounter = 0

export class FormViewController implements ScreenView {
  readonly view: FormDescriptor
  readonly idPrefix: string
  readonly fields: readonly string[]
  readonly buttons: readonly ScreenButton[]
  readonly #widgets = new Set<FormWidgetHandle>()
  readonly #widgetRevision = ref(0)
  readonly #notebooks = new Map<Extract<FormNode, { type: 'notebook' }>, NotebookHandle>()
  readonly #expanders = new Map<Extract<FormNode, { type: 'group' }>, ExpanderHandle>()
  readonly #linkVisibility = new Map<FormNode, boolean>()
  readonly #revision = ref(0)
  readonly #displayVersion = ref(0)
  #visibility = new Map<FormNode, boolean>()
  readonly #activePages = new Map<Extract<FormNode, { type: 'notebook' }>, number>()
  readonly #expandedGroups = new Map<Extract<FormNode, { type: 'group' }>, boolean>()
  #rootElement: Element | null = null

  constructor(
    view: FormDescriptor,
    readonly screen: ViewScreen,
    readonly ports: FormActionPorts = {},
  ) {
    this.view = toRaw(view)
    formInstanceCounter += 1
    this.idPrefix = `sao-form-${formInstanceCounter}`
    this.fields = [...new Set(viewFields(this.view))]
    this.buttons = collectFormButtons(this.view, this.screenReadonly)
    this.#initContainerStates(this.view.children)
    this.recomputeVisibility()
  }

  get screenReadonly(): boolean {
    return Boolean(this.screen.screenReadonly || this.screen.readonly)
  }

  get record(): DataRecordLike | null {
    return this.screen.currentRecord
  }

  get revision(): number {
    return this.#revision.value
  }

  get displayVersion(): number {
    return this.#displayVersion.value
  }

  isNodeVisible(node: FormNode): boolean {
    void this.#revision.value
    return this.#visibility.get(toRaw(node)) ?? true
  }

  get visibility(): ReadonlyMap<FormNode, boolean> {
    void this.#revision.value
    return this.#visibility
  }

  get selectedRecords(): readonly DataRecord[] {
    const record = this.screen.currentRecord
    return record ? [record as DataRecord] : []
  }

  get modified(): boolean {
    void this.#widgetRevision.value
    for (const handle of this.#widgets) {
      if (handle.modified?.()) return true
    }
    return false
  }

  #initContainerStates(nodes: readonly FormNode[]): void {
    for (const node of nodes) {
      if (node.type === 'group') {
        if (node.attributes.expandable !== undefined) {
          const initial = node.attributes.expandable === '1'
            || node.attributes.expandable === 1
            || node.attributes.expandable === true
          this.#expandedGroups.set(node, initial)
        }
        this.#initContainerStates(node.children)
      } else if (node.type === 'notebook') {
        this.#activePages.set(node, 0)
        for (const page of node.children) {
          this.#initContainerStates(page.children)
        }
      } else if (node.type === 'hpaned' || node.type === 'vpaned') {
        for (const child of node.children) {
          this.#initContainerStates(child.children)
        }
      }
    }
  }

  setRootElement(element: Element | null): void {
    this.#rootElement = element
  }

  registerWidget(handle: FormWidgetHandle): () => void {
    this.#widgets.add(handle)
    this.#widgetRevision.value += 1
    return () => {
      this.#widgets.delete(handle)
      this.#widgetRevision.value += 1
    }
  }

  #invalidFields(): Record<string, unknown> {
    void this.revision
    const record = this.record as DataRecord | null
    return typeof record?.invalidFields === 'function' ? record.invalidFields() : {}
  }

  #reachableFieldNames(): Set<string> {
    const names = new Set<string>()
    const record = this.record
    const collect = (nodes: readonly FormNode[]) => {
      for (const node of nodes) {
        if (!this.isNodeVisible(node)) continue
        if (node.type === 'field') names.add(node.name)
        if (node.type === 'group') collect(node.children)
        if (node.type === 'notebook') {
          for (const page of node.children) {
            if (!evaluateStateWidgetInvisible(page.attributes, record)) collect(page.children)
          }
        }
        if (node.type === 'hpaned' || node.type === 'vpaned') {
          for (const child of node.children) collect(child.children)
        }
      }
    }
    collect(this.view.children)
    return names
  }

  invalidFieldEntries(): { name: string; label: string; reason: string; jumpable: boolean }[] {
    const invalid = Object.entries(this.#invalidFields())
    if (!invalid.length) return []
    const reachable = this.#reachableFieldNames()
    const record = this.record
    return invalid.map(([name, value]) => {
      const label = record?.model.fields[name]?.description.string
      return {
        name,
        label: typeof label === 'string' && label ? label : name,
        reason: value === 'required' || value === 'children'
          ? value
          : value === 'domain' || Array.isArray(value) ? 'domain' : 'invalid',
        jumpable: reachable.has(name),
      }
    })
  }

  getPageInvalidCount(notebook: Extract<FormNode, { type: 'notebook' }>, pageIndex: number): number {
    const invalid = new Set(Object.keys(this.#invalidFields()))
    const fields = new Set<string>()
    function collect(nodes: readonly FormNode[]): void {
      for (const node of nodes) {
        if (node.type === 'field' && invalid.has(node.name)) fields.add(node.name)
        if (node.type === 'group') collect(node.children)
        if (node.type === 'notebook' || node.type === 'hpaned' || node.type === 'vpaned') {
          for (const child of node.children) collect(child.children)
        }
      }
    }
    collect(notebook.children[pageIndex]?.children ?? [])
    return fields.size
  }

  async focusField(fieldName: string): Promise<void> {
    const widgets = this.#findFieldWidgetElements(fieldName)
    const visible = widgets.find(isElementVisible)
    for (const widget of visible ? [visible, ...widgets.filter(el => el !== visible)] : widgets) {
      if (this.#revealElement(widget)) await nextTick()
      if (!isElementVisible(widget)) continue
      const editor = widget.querySelector<HTMLElement>('.form-richtext__editor[contenteditable="true"]')
      if (editor?.closest('.form-field') === widget && isElementVisible(editor)) {
        editor.focus()
        return
      }
      const control = findFocusableChild(widget) ?? Array.from(widget.querySelectorAll(
        'button:enabled, a[href], [contenteditable="true"], [tabindex="0"]',
      )).find(isElementVisible)
      if (control) {
        focusElement(control)
        return
      }
    }
  }

  registerNotebook(handle: NotebookHandle): () => void {
    const raw = toRaw(handle.node)
    this.#notebooks.set(raw, handle)
    return () => {
      this.#notebooks.delete(raw)
    }
  }

  registerExpander(handle: ExpanderHandle): () => void {
    const raw = toRaw(handle.node)
    this.#expanders.set(raw, handle)
    return () => {
      this.#expanders.delete(raw)
    }
  }

  getActivePage(notebook: Extract<FormNode, { type: 'notebook' }>): number {
    void this.#revision.value
    return this.#activePages.get(toRaw(notebook)) ?? 0
  }

  setActivePage(notebook: Extract<FormNode, { type: 'notebook' }>, index: number | null): void {
    const raw = toRaw(notebook)
    const pages = raw.children
    if (!pages.length) return
    const record = this.record
    const isPageVisible = (i: number) =>
      i >= 0 && i < pages.length && !evaluateStateWidgetInvisible(pages[i].attributes, record)

    if (index === null) {
      const firstVisible = pages.findIndex((_, i) => isPageVisible(i))
      if (firstVisible >= 0 && this.#activePages.get(raw) !== firstVisible) {
        this.#activePages.set(raw, firstVisible)
        this.#revision.value += 1
      }
      return
    }
    if (isPageVisible(index) && this.#activePages.get(raw) !== index) {
      this.#activePages.set(raw, index)
      this.#revision.value += 1
    }
  }

  isExpanded(group: Extract<FormNode, { type: 'group' }>): boolean {
    void this.#revision.value
    return this.#expandedGroups.get(toRaw(group)) ?? false
  }

  setExpanded(group: Extract<FormNode, { type: 'group' }>, expanded: boolean): void {
    const raw = toRaw(group)
    if (this.#expandedGroups.get(raw) === expanded) return
    this.#expandedGroups.set(raw, expanded)
    this.#revision.value += 1
  }

  setLinkVisibility(node: FormNode, isVisible: boolean): void {
    const raw = toRaw(node)
    if (this.#linkVisibility.get(raw) === isVisible) return
    this.#linkVisibility.set(raw, isVisible)
    this.recomputeVisibility()
  }

  recomputeVisibility(): void {
    const record = this.record
    this.#visibility = computeFormVisibility(
      this.view,
      record,
      this.screenReadonly,
      this.#linkVisibility,
    )
    this.#ensureVisibleNotebookPages(record)
    this.#revision.value += 1
  }

  #ensureVisibleNotebookPages(record: DataRecordLike | null): void {
    for (const [notebook, activeIndex] of this.#activePages.entries()) {
      const pages = notebook.children
      if (!pages.length) continue
      const currentVisible = activeIndex >= 0
        && activeIndex < pages.length
        && !evaluateStateWidgetInvisible(pages[activeIndex].attributes, record)
      if (!currentVisible) {
        const firstVisible = pages.findIndex(
          page => !evaluateStateWidgetInvisible(page.attributes, record),
        )
        if (firstVisible >= 0) {
          this.#activePages.set(notebook, firstVisible)
        }
      }
    }
  }

  get scanCodeMode(): string | undefined {
    const mode = this.view.attributes.scan_code
    return typeof mode === 'string' && mode ? mode : undefined
  }

  get scanCodeDepends(): string | readonly string[] {
    const depends = this.view.attributes.scan_code_depends
    if (typeof depends === 'string') return depends
    if (!Array.isArray(depends)) return []
    return (depends as readonly unknown[]).filter((name): name is string => typeof name === 'string')
  }

  scanButtonState(): { readonly invisible: boolean; readonly disabled: boolean; readonly icon: string } {
    void this.#revision.value
    const record = this.record
    if (!this.scanCodeMode || !record) {
      return { invisible: true, disabled: true, icon: 'tryton-barcode-scanner' }
    }
    const states = evaluateStates(record, this.view.attributes.scan_code_states)
    let parentModified = false
    let parent = record.group.parent
    while (parent) {
      if (parent.modified) {
        parentModified = true
        break
      }
      parent = parent.group.parent
    }
    return {
      invisible: Boolean(states.invisible),
      disabled: Boolean(states.readonly) || parentModified,
      icon: states.icon || 'tryton-barcode-scanner',
    }
  }

  async scanCode(code: string): Promise<boolean> {
    const record = this.record as (DataRecordLike & {
      onScanCode?(code: string, depends: string | readonly string[]): Promise<boolean>
    }) | null
    if (!record?.onScanCode) return false
    const modified = await record.onScanCode(code, this.scanCodeDepends)
    if (this.scanCodeMode === 'submit') {
      this.#rootElement?.closest('form')?.requestSubmit()
    }
    return modified
  }

  async display(): Promise<void> {
    const record = this.record as DataRecord | null
    if (record && typeof record.isLoaded === 'function' && typeof record.load === 'function') {
      const fieldNames = new Set(this.fields)
      if (this.view.id !== null) {
        for (const [name, field] of Object.entries(record.model.fields)) {
          if (field.views.has(this.view.id)) fieldNames.add(name)
        }
      }
      const ordered = [...fieldNames]
        .filter(name => Object.hasOwn(record.model.fields, name))
        .map(name => {
          const field = record.model.fields[name]
          return {
            name,
            eager: (field.description.loading || 'eager') === 'eager',
            viewsSize: field.views.size,
          }
        })
        .sort((a, b) => {
          if (!a.eager && b.eager) return -1
          if (a.eager && !b.eager) return 1
          return a.viewsSize - b.viewsSize
        })
      const loads: Promise<void>[] = []
      for (const item of ordered) {
        if (!record.isLoaded(item.name)) {
          loads.push(record.load(item.name))
        }
      }
      if (loads.length) await Promise.all(loads)
    }

    const current = this.record
    if (current) {
      for (const name of this.fields) {
        if (Object.hasOwn(current.model.fields, name)) {
          current.model.fields[name].setState(current)
        }
      }
    }
    this.#linkVisibility.clear()
    this.recomputeVisibility()
    this.#displayVersion.value += 1
  }

  async commit(): Promise<void> {
    for (const handle of this.#widgets) {
      await handle.commit?.()
    }
  }

  reset(): void {
    this.#initContainerStates(this.view.children)
    this.#linkVisibility.clear()
    this.recomputeVisibility()
    this.#displayVersion.value += 1
  }

  async focus(newRecord = false, resetView = false): Promise<void> {
    void newRecord
    const root = this.#rootElement
    if (!root) return

    const active = typeof document !== 'undefined' ? document.activeElement : null
    const hasFocus = Boolean(active && root.contains(active))
    let focusEl: Element | null = null
    let layoutChanged = false

    if (resetView || !hasFocus) {
      if (resetView) {
        for (const notebook of this.#activePages.keys()) {
          this.setActivePage(notebook, null)
        }
        layoutChanged = true
      }
      const cursor = this.view.attributes.cursor
      if (cursor) {
        const widgetEl = this.#findFieldWidgetElement(cursor)
        if (widgetEl) {
          focusEl = findFocusableChild(widgetEl) ?? widgetEl
        }
      } else {
        if (layoutChanged) await nextTick()
        const child = findFocusableChild(root)
        if (child) child.focus()
      }
    }

    const record = this.record as DataRecord | null
    if (record && typeof record.invalidFields === 'function') {
      const invalidFields = record.invalidFields()
      const invalidNames = Object.keys(invalidFields)
      if (invalidNames.length > 0) {
        const invalidWidgets: Element[] = []
        const errorEls = Array.from(root.querySelectorAll('.has-error'))
        for (const name of invalidNames) {
          const widgetEls = this.#findFieldWidgetElements(name)
          for (const errorEl of errorEls) {
            if (widgetEls.some(widgetEl => widgetEl.contains(errorEl) || errorEl === widgetEl)) {
              invalidWidgets.push(errorEl)
            }
          }
        }
        if (invalidWidgets.length > 0) {
          focusEl = findFirstFocusWidget(root, invalidWidgets)
        }
      }
    }

    if (focusEl) {
      if (this.#revealElement(focusEl)) layoutChanged = true
      if (layoutChanged) await nextTick()
      focusElement(focusEl)
    }
  }

  #revealElement(target: Element): boolean {
    let changed = false
    for (const notebook of this.#notebooks.values()) {
      for (let i = 0; i < notebook.getPageCount(); i++) {
        if (!notebook.getPageElement(i)?.contains(target)) continue
        if (notebook.getActiveIndex() !== i) {
          notebook.setActiveIndex(i)
          changed = true
        }
        break
      }
    }
    for (const expander of this.#expanders.values()) {
      if (expander.getElement()?.contains(target) && !expander.isExpanded()) {
        expander.setExpanded(true)
        changed = true
      }
    }
    return changed
  }

  #findFieldWidgetElement(name: string): Element | null {
    for (const handle of this.#widgets) {
      if (handle.name === name) {
        const el = handle.element?.() ?? null
        if (el) return el
      }
    }
    return this.#rootElement?.querySelector(`[data-field-name="${CSS.escape(name)}"]`) ?? null
  }

  #findFieldWidgetElements(name: string): Element[] {
    const result: Element[] = []
    for (const handle of this.#widgets) {
      if (handle.name === name) {
        const el = handle.element?.() ?? null
        if (el) result.push(el)
      }
    }
    if (!result.length && this.#rootElement) {
      result.push(...this.#rootElement.querySelectorAll(`[data-field-name="${CSS.escape(name)}"]`))
    }
    return result
  }
}
