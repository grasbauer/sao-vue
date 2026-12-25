// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Group, Model } from '../data'
import type { RpcValue } from '../protocol/codec'
import type { RpcRequest } from '../protocol/transport'
import { ScreenController } from '../screens/controller'
import { CommonDialogs } from './common'
import CommonDialogHost from './CommonDialogHost.vue'
import { invalidMessage, FormWindowController } from './form'
import FormDialog from './FormDialog.vue'
import { InfoBar } from './InfoBar'
import { recordChoice, SearchWindowController } from './search'
import SearchDialog from './SearchDialog.vue'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true }
  HTMLDialogElement.prototype.close = function close() {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

const form = {
  type: 'form',
  view_id: 29,
  arch: '<form><field name="name"/></form>',
  fields: {
    name: { name: 'name', type: 'char', string: 'Name', required: true },
  },
} as const

function setup() {
  const calls: RpcRequest[] = []
  const call = vi.fn<(request: RpcRequest) => Promise<RpcValue>>(async request => {
    calls.push(request)
    if (request.method.endsWith('.write')) return null
    if (request.method.endsWith('.read')) {
      return ((request.params?.[0] ?? []) as number[]).map(id => ({ id, name: 'Stored', rec_name: 'Stored' }))
    }
    if (request.method.endsWith('.default_get')) return { name: '' }
    if (request.method.endsWith('.search')) return [1, 2]
    throw new Error(`Unexpected RPC: ${request.method}`)
  })
  const model = new Model('test.record', { context: { language: 'en' }, call })
  const group = new Group(model)
  const screen = new ScreenController(group, {
    mode: ['form'],
    viewIds: [29],
    viewsPreload: { 29: form },
  })
  return { call, calls, group, model, screen }
}

async function existingRecord(screen: ScreenController, group: Group) {
  await screen.switchView({ type: 'form', display: false })
  const [record] = group.load([42])
  await record.set({ name: 'Before', rec_name: 'Before' }, false, false)
  await screen.selectRecord(record)
  return record
}

describe('InfoBar', () => {
  it('deduplicates messages, remembers dismissal, refreshes by kind and clears state', () => {
    const bar = new InfoBar()
    bar.add('Broken', 'danger', 'validation')
    bar.add('Broken', 'danger', 'validation')
    expect(bar.messages).toHaveLength(1)
    const [message] = bar.messages
    bar.dismiss(message)
    bar.add('Broken', 'danger', 'validation')
    expect(bar.messages).toHaveLength(0)
    bar.add('Other', 'warning', 'validation')
    bar.add('Info', 'info', 'rpc')
    bar.refresh('validation')
    expect(bar.messages.map(entry => entry.message)).toEqual(['Info'])
    bar.clear()
    expect(bar.messages).toHaveLength(0)
    bar.add('Broken', 'danger')
    expect(bar.messages).toHaveLength(1)
  })
})

describe('FormWindowController', () => {
  it('validates and saves the current record before reporting success', async () => {
    const { screen, group, calls } = setup()
    const record = await existingRecord(screen, group)
    const result = vi.fn()
    const confirming = new FormWindowController(screen, result, { saveCurrent: true })
    await confirming.open()
    await record.fieldSetClient('name', 'Changed')
    expect(await confirming.response('RESPONSE_OK', { fields: ['name'] })).toBe(true)
    expect(result).toHaveBeenCalledExactlyOnceWith(true)
    expect(confirming.destroyed).toBe(true)
    expect(calls.map(({ method }) => method)).toContain('model.test.record.write')
    expect(calls.find(({ method }) => method.endsWith('.write'))?.params?.[1]).toEqual({ name: 'Changed' })
  })

  it('can save before closing without enabling save-current cancellation semantics', async () => {
    const { screen, group, calls } = setup()
    const record = await existingRecord(screen, group)
    const result = vi.fn()
    const controller = new FormWindowController(screen, result, { saveBeforeClose: true })
    await controller.open()
    await record.fieldSetClient('name', 'Changed')
    expect(controller.saveCurrent).toBe(false)
    expect(await controller.response('RESPONSE_OK', { fields: ['name'] })).toBe(true)
    expect(calls.some(({ method }) => method.endsWith('.write'))).toBe(true)
    expect(result).toHaveBeenCalledExactlyOnceWith(true)
    expect(controller.destroyed).toBe(true)
  })

  it('keeps the dialog open, reports invalid fields and refocuses after validation failure', async () => {
    const { screen, group, calls } = setup()
    const record = await existingRecord(screen, group)
    const result = vi.fn()
    const controller = new FormWindowController(screen, result, {
      saveCurrent: true, title: 'Edit Line', breadcrumb: ['SO-2026-0418', 'Lines'],
    })
    await controller.open()
    await record.fieldSetClient('name', '')
    const display = vi.fn()
    const focus = vi.fn()
    expect(await controller.response('RESPONSE_OK', { fields: ['name'], display, focus })).toBe(false)
    expect(result).not.toHaveBeenCalled()
    expect(controller.destroyed).toBe(false)
    expect(controller.infoBar.messages.map(entry => entry.message)).toEqual(['"Name" is required.'])
    expect(display).toHaveBeenCalled()
    expect(focus).toHaveBeenCalled()
    expect(calls.some(({ method }) => method.endsWith('.write'))).toBe(false)
    expect(invalidMessage(record)).toBe('"Name" is required.')
    const dialog = mount(FormDialog, { props: { controller } })
    expect(dialog.get('.sao-dialog-header h2').text()).toBe('Edit Line')
    expect(dialog.get('.sao-dialog-breadcrumb').text()).toBe('SO-2026-0418 › Lines')
    expect(dialog.get('.sao-dialog-esc-hint').text()).toBe('Esc')
    expect(dialog.get('.sao-dialog-esc-hint').attributes('aria-hidden')).toBe('true')
    await flushPromises()
    dialog.unmount()
  })

  it('discards a new record without saving and reports cancellation', async () => {
    const { screen } = setup()
    const result = vi.fn()
    const controller = new FormWindowController(screen, result, { new: true, saveCurrent: true })
    await controller.open()
    expect(screen.currentRecord?.id).toBeLessThan(0)
    expect(await controller.response('RESPONSE_CANCEL', { fields: ['name'] })).toBe(true)
    expect(result).toHaveBeenCalledExactlyOnceWith(false)
    expect(screen.records).toHaveLength(0)
    expect(controller.destroyed).toBe(true)
  })

  it('keeps the dialog open and surfaces a save error', async () => {
    const { screen, group, call } = setup()
    const record = await existingRecord(screen, group)
    call.mockImplementation(async request => {
      if (request.method.endsWith('.write')) throw new Error('database unavailable')
      if (request.method.endsWith('.read')) return [{ id: 42, name: 'Stored', rec_name: 'Stored' }]
      throw new Error(`Unexpected RPC: ${request.method}`)
    })
    const result = vi.fn()
    const controller = new FormWindowController(screen, result, { saveCurrent: true })
    await controller.open()
    await record.fieldSetClient('name', 'Changed')
    const focus = vi.fn()
    expect(await controller.response('RESPONSE_OK', { fields: ['name'], focus })).toBe(false)
    expect(result).not.toHaveBeenCalled()
    expect(controller.destroyed).toBe(false)
    expect(controller.infoBar.messages.map(entry => [entry.message, entry.kind])).toEqual([
      ['database unavailable', 'error'],
    ])
    expect(focus).toHaveBeenCalled()

    const dialogs = new CommonDialogs()
    const host = mount(CommonDialogHost, { props: { dialogs } })
    const notice = dialogs.error(new Error('database unavailable'))
    await flushPromises()
    const heading = host.get('.sao-dialog-header--danger h2')
    expect(heading.text()).toBe('Application Error')
    expect(host.get('dialog').attributes('aria-labelledby')).toBe(heading.attributes('id'))
    expect(host.get('.sao-dialog-esc-hint').text()).toBe('Esc')
    expect(host.find('.sao-dialog-breadcrumb').exists()).toBe(false)
    await host.get('form').trigger('submit')
    await notice
    const warning = dialogs.warning('Check quantities', 'Stock warning')
    await flushPromises()
    expect(host.get('.sao-dialog-header--warning h2').text()).toBe('Stock warning')
    await host.get('form').trigger('submit')
    await warning
    host.unmount()
  })
})

describe('SearchWindowController', () => {
  it('returns selected record identifiers and display names', async () => {
    const { screen, group } = setup()
    const [first] = group.load([1])
    await first.set({ rec_name: 'Alpha' }, false, false)
    const callback = vi.fn()
    const controller = new SearchWindowController(screen, callback)
    await controller.response('RESPONSE_OK', [first])
    expect(recordChoice(first)).toEqual([1, 'Alpha'])
    expect(callback).toHaveBeenCalledExactlyOnceWith([[1, 'Alpha']])
    expect(controller.destroyed).toBe(true)
  })

  it('uses the form port for New and reports null when it is cancelled', async () => {
    const { screen } = setup()
    const callback = vi.fn()
    const controller = new SearchWindowController(screen, callback, {
      allowNew: true,
      breadcrumb: ['SO-2026-0418', 'Party'],
      title: 'Party',
      openForm: async () => null,
    })
    vi.spyOn(controller, 'open').mockResolvedValue()
    const dialog = mount(SearchDialog, { props: { controller } })
    expect(dialog.get('.sao-dialog-header h2').text()).toBe('Search Party')
    expect(dialog.get('.sao-dialog-breadcrumb').text()).toBe('SO-2026-0418 › Party')
    expect(dialog.get('.sao-dialog-esc-hint').text()).toBe('Esc')
    expect(dialog.get('input[type=search]').attributes('placeholder')).toBe('Search records…')
    await flushPromises()
    await controller.response('RESPONSE_ACCEPT')
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
    expect(controller.destroyed).toBe(true)
    await flushPromises()
    dialog.unmount()
  })
})
