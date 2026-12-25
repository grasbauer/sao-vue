// @vitest-environment jsdom

/* global HTMLDialogElement, HTMLMediaElement, Event */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Group, Model } from '../../data'
import type { DataSession, FieldDescription } from '../../data'
import type { RpcValue } from '../../protocol/codec'
import { ScreenController } from '../../screens/controller'
import { parseView } from '../../views/parser'
import FormView from '../../views/form/FormView.vue'
import { FormViewController } from '../../views/form/controller'
import type { FormView as FormDescriptor } from '../../views/schema'

async function settle(times = 5): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await flushPromises()
    await nextTick()
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true }
  HTMLDialogElement.prototype.close = function close() {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
  HTMLMediaElement.prototype.play = function play() { return Promise.resolve() }
})

describe('form barcode scanner integration', () => {
  it('opens from the scan button, sends scan dependencies and loops while scans modify the record', async () => {
    const calls: { values: RpcValue; code: RpcValue }[] = []
    const session: DataSession = {
      context: { language: 'en' },
      async call(request) {
        if (request.method === 'model.test.doc.on_scan_code') {
          const values = request.params?.[0] ?? {}
          const code = request.params?.[1] ?? null
          calls.push({ values, code })
          const result: RpcValue = calls.length === 1 ? { code } : {}
          return result
        }
        return null
      },
    }
    const model = new Model('test.doc', session)
    const fields: Record<string, FieldDescription> = {
      name: { name: 'name', type: 'char', string: 'Name' },
      code: { name: 'code', type: 'char', string: 'Code' },
    }
    model.addFields(fields)
    const group = new Group(model)
    const record = group.newRecord(false, 7)
    group.add(record)
    record.values.name = 'Before'
    record.values.code = ''
    record.loaded.name = true
    record.loaded.code = true
    const screen = new ScreenController(group, { mode: ['form'] })
    await screen.selectRecord(record)

    const view = parseView({
      type: 'form',
      view_id: 10,
      arch: '<form scan_code="loop" scan_code_depends=\'["name"]\'><field name="name"/><field name="code"/></form>',
      fields,
    }) as FormDescriptor
    const controller = new FormViewController(view, screen)
    const wrapper = mount(FormView, {
      props: { view, screen, controller },
      attachTo: document.body,
    })
    await controller.display()
    await settle()

    const scanButton = wrapper.find('.btn-code-scanner button')
    expect(scanButton.exists()).toBe(true)
    expect(scanButton.attributes('disabled')).toBeUndefined()
    await scanButton.trigger('click')
    await settle()

    const input = document.body.querySelector<HTMLInputElement>('input.sao-scanner-input')
    expect(input).not.toBeNull()
    input!.value = 'ABC-1'
    input!.dispatchEvent(new Event('input', { bubbles: true }))
    const scannerForm = document.body.querySelector<HTMLFormElement>('.sao-scanner-dialog form')
    scannerForm!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()

    expect(calls).toHaveLength(1)
    expect(calls[0].code).toBe('ABC-1')
    expect(calls[0].values).toMatchObject({ id: 7, name: 'Before' })
    expect(record.fieldGet('code')).toBe('ABC-1')
    expect(document.body.querySelector('.sao-scanner-dialog')).not.toBeNull()

    const secondInput = document.body.querySelector<HTMLInputElement>('input.sao-scanner-input')!
    secondInput.value = 'ABC-2'
    secondInput.dispatchEvent(new Event('input', { bubbles: true }))
    document.body.querySelector<HTMLFormElement>('.sao-scanner-dialog form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()

    expect(calls).toHaveLength(2)
    expect(calls[1].code).toBe('ABC-2')
    expect(document.body.querySelector('.sao-scanner-dialog')).toBeNull()
    wrapper.unmount()
  })

  it('uses the scan sound and error ports wired into the scanner dialog', async () => {
    const warning = vi.fn()
    const error = vi.fn()
    const session: DataSession = {
      context: {},
      async call(request) {
        if (request.method === 'model.test.doc.on_scan_code') {
          throw ['UserError', ['Invalid code', 'Unknown scan']]
        }
        return null
      },
    }
    const model = new Model('test.doc', session)
    const fields: Record<string, FieldDescription> = {
      name: { name: 'name', type: 'char', string: 'Name' },
    }
    model.addFields(fields)
    const group = new Group(model)
    const record = group.newRecord(false, 7)
    group.add(record)
    record.values.name = 'Before'
    record.loaded.name = true
    const screen = new ScreenController(group, { mode: ['form'] })
    await screen.selectRecord(record)
    const view = parseView({
      type: 'form',
      view_id: 10,
      arch: '<form scan_code="submit"><field name="name"/></form>',
      fields,
    }) as FormDescriptor
    const controller = new FormViewController(view, screen, { warning, error })
    const wrapper = mount(FormView, {
      props: { view, screen, controller },
      attachTo: document.body,
    })
    await controller.display()
    await settle()

    await wrapper.find('.btn-code-scanner button').trigger('click')
    await settle()
    const input = document.body.querySelector<HTMLInputElement>('input.sao-scanner-input')!
    input.value = 'BAD'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    document.body.querySelector<HTMLFormElement>('.sao-scanner-dialog form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()

    expect(warning).toHaveBeenCalledExactlyOnceWith('Unknown scan', 'Invalid code')
    expect(error).not.toHaveBeenCalled()
    expect(document.body.querySelector('.sao-scanner-dialog')).toBeNull()
    wrapper.unmount()
  })
})
