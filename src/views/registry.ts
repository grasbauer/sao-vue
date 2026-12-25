/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import type { Component } from 'vue'
import type { DataRecordLike } from '../data/types'
import type { FormField, TreeField, ViewOf, ViewType } from './schema'

export interface ViewScreen {
  readonly currentRecord: DataRecordLike | null
  readonly records: readonly DataRecordLike[]
  readonly readonly: boolean
  readonly screenReadonly?: boolean
  subscribe?(listener: () => void): () => void
  executeButton?(button: {
    readonly name: string
    readonly type?: string
    readonly states?: unknown
    readonly change?: unknown
    readonly confirm?: string
  }): void | Promise<void>
}

export interface ViewRendererProps<T extends ViewType> {
  readonly view: ViewOf<T>
  readonly screen: ViewScreen
}

export type ViewRendererRegistry = {
  readonly [T in ViewType]?: Component<ViewRendererProps<T>>
}

interface WidgetNodes {
  form: FormField
  tree: TreeField
}

export interface WidgetRendererProps<T extends keyof WidgetNodes> {
  readonly field: WidgetNodes[T]
  readonly record: DataRecordLike
}

export type WidgetRenderers<T extends keyof WidgetNodes> =
  Readonly<Partial<Record<string, Component<WidgetRendererProps<T>>>>>

export type WidgetRendererRegistry = {
  readonly [T in keyof WidgetNodes]?: WidgetRenderers<T>
}

const widgetAliases: Record<keyof WidgetNodes, Readonly<Partial<Record<string, string>>>> = {
  form: { numeric: 'float', timestamp: 'datetime' },
  tree: { numeric: 'float', callto: 'url', email: 'url', sip: 'url' },
}

export function resolveWidget<T extends keyof WidgetNodes>(
  registry: WidgetRendererRegistry,
  type: T,
  widget: string | undefined,
): Component<WidgetRendererProps<T>> | undefined {
  const renderers = registry[type]
  if (!widget || !renderers) return
  if (Object.hasOwn(renderers, widget)) return renderers[widget]
  const aliases = widgetAliases[type]
  const alias = Object.hasOwn(aliases, widget) ? aliases[widget] : undefined
  return alias && Object.hasOwn(renderers, alias) ? renderers[alias] : undefined
}
