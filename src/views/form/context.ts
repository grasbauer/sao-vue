/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { inject } from 'vue'
import type { InjectionKey, Slot } from 'vue'
import type { WidgetRendererRegistry } from '../registry'
import type { FormViewController } from './controller'
import type { FormActionPorts, FormMnemonics } from './state'

export interface NotebookTab {
  readonly id: string
  readonly title: string
}

export interface FormContext {
  readonly controller: FormViewController
  readonly mnemonics: FormMnemonics
  readonly widgets: WidgetRendererRegistry
  readonly ports: FormActionPorts
  readonly fieldSlot?: Slot
  readonly notebookTab?: NotebookTab
}

export const FORM_CONTEXT_KEY: InjectionKey<FormContext> = Symbol('sao-form-context')

export function useFormContext(): FormContext {
  const ctx = inject(FORM_CONTEXT_KEY)
  if (!ctx) throw new Error('Form component must be rendered inside <FormView>')
  return ctx
}
