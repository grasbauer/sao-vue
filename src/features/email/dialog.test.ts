/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// @vitest-environment jsdom
/* global HTMLDialogElement, Event, MouseEvent */

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EmailComposeController } from './controller'
import type { EmailComposeRecord, EmailControllerOptions } from './controller'
import EmailDialog from './EmailDialog.vue'
import EmailDialogHost from './EmailDialogHost.vue'
import { EmailDialogs } from './dialogs'
import type { DataSession } from '../../data'
import { english } from '../../i18n/locale'
import type { RpcValue } from '../../protocol/codec'
import type { RpcTransport } from '../../protocol/transport'


beforeEach(() => {
  document.body.innerHTML = ''
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true }
  HTMLDialogElement.prototype.close = function close() {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

async function settle(): Promise<void> {
  await flushPromises()
  await new Promise(resolve => setTimeout(resolve, 0))
  await flushPromises()
}

function fixture(handler: (method: string, params: readonly RpcValue[] | undefined) => RpcValue): {
  record: EmailComposeRecord
  calls: { method: string; params: readonly RpcValue[] | undefined }[]
} {
  const calls: { method: string; params: readonly RpcValue[] | undefined }[] = []
  const transport: RpcTransport = {
    async call(request) {
      calls.push({ method: request.method, params: request.params })
      return handler(request.method, request.params)
    },
  }
  const session: DataSession = {
    context: { language: 'en' },
    call: transport.call.bind(transport),
  }
  return {
    calls,
    record: {
      model: { name: 'res.group', session },
      id: 42,
      getContext: () => ({ company: 1 }),
    },
  }
}

function options(overrides: Partial<EmailControllerOptions> = {}): EmailControllerOptions {
  return {
    locale: english,
    rtl: false,
    readFile: async file => new Uint8Array(await file.arrayBuffer()),
    ...overrides,
  }
}

describe('EmailDialog', () => {
  it('formats the body through the email toolbar', async () => {
    const { record } = fixture(() => null)
    const controller = new EmailComposeController('Groups: Fixture', record, [], undefined, options({ rtl: true }))
    const locale = { ...english, gettext: (message: string) => `Translated ${message}` }
    const wrapper = mount(EmailDialog, {
      attachTo: document.body,
      props: { controller, locale },
    })
    const body = wrapper.get('.sao-email-body')
    const execCommand = vi.fn((command: string) => {
      if (command === 'bold') body.element.innerHTML = '<b>Formatted</b>'
      return true
    })
    const original = Object.getOwnPropertyDescriptor(document, 'execCommand')
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true })

    try {
      await settle()
      expect(wrapper.find('img[src$="/tryton-cancel.svg"]').exists()).toBe(true)
      expect(wrapper.find('img[src$="/tryton-send.svg"]').exists()).toBe(true)
      const toolbar = wrapper.get('.sao-email-toolbar[role="toolbar"]')
      expect(toolbar.attributes('aria-label')).toBe('Translated Formatting')
      const bold = toolbar.get('button[aria-label="Translated Bold"]')
      expect(bold.get('img').attributes()).toMatchObject({ class: 'sao-icon', alt: '', width: '24', height: '24' })
      const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      bold.element.dispatchEvent(mousedown)
      expect(mousedown.defaultPrevented).toBe(true)
      await bold.trigger('click')
      expect(controller.body).toBe('<b>Formatted</b>')

      const groups = toolbar.findAll('[role="group"]')
      await groups[1].get('button').trigger('click')
      const size = toolbar.findAll('details')[1]
      expect(size.get('summary').text()).toBe('Translated Size')
      expect(size.get('summary').attributes('aria-disabled')).toBeUndefined()
      size.element.setAttribute('open', '')
      await size.get('[role="menuitem"]').trigger('click')
      expect(size.attributes('open')).toBeUndefined()

      const color = toolbar.get<HTMLInputElement>('input[type="color"]')
      expect(color.attributes('aria-label')).toBe('Translated Text color')
      expect(color.attributes('disabled')).toBeUndefined()
      await color.trigger('focusin')
      color.element.value = '#123456'
      await color.trigger('change')
      expect(execCommand.mock.calls).toEqual([
        ['styleWithCSS', false, false], ['bold', false, undefined],
        ['styleWithCSS', false, false], ['justifyRight', false, undefined],
        ['styleWithCSS', false, false], ['fontsize', false, '1'],
        ['styleWithCSS', false, false], ['foreColor', false, '#000000'],
        ['styleWithCSS', false, false], ['foreColor', false, '#123456'],
      ])
    } finally {
      if (original) Object.defineProperty(document, 'execCommand', original)
      else Reflect.deleteProperty(document, 'execCommand')
      wrapper.unmount()
    }
  })

  it('binds template fields, completion, reports, attachments and body into send', async () => {
    const sendCalls: { method: string; params: readonly RpcValue[] | undefined }[] = []
    const opener = document.createElement('button')
    document.body.append(opener)
    const { record, calls } = fixture((method) => {
      if (method === 'model.ir.attachment.search_read') {
        return [{ id: 7, rec_name: 'seed-note.txt' }]
      }
      if (method === 'model.ir.email.template.get_default') {
        return {
          to: 'fixture-to@example.org',
          cc: '',
          bcc: '',
          subject: 'Fixture subject',
          body: '<p>Template body</p>',
          reports: [12],
        }
      }
      if (method === 'model.ir.email.complete') {
        return [[90, 'Fixture To <fixture-to@example.org>', 'fixture-to@example.org']]
      }
      if (method === 'model.ir.email.send') return 55
      return null
    })
    const controller = new EmailComposeController(
      'Groups: Fixture',
      record,
      [
        { id: 12, type: 'ir.action.report', name: 'First', report_name: 'first' },
        { id: 13, type: 'ir.action.report', name: 'Second', report_name: 'second' },
      ],
      undefined,
      options({ focusOnClose: () => opener }),
    )

    const wrapper = mount(EmailDialog, {
      attachTo: document.body,
      props: { controller, locale: english },
    })
    await settle()

    expect((wrapper.find('input[name="to"]').element as HTMLInputElement).value).toBe('fixture-to@example.org')
    expect((wrapper.find('input[name="subject"]').element as HTMLInputElement).value).toBe('Fixture subject')
    expect((wrapper.find('.sao-email-body').element as HTMLElement).innerHTML).toBe('<p>Template body</p>')
    expect((wrapper.find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true)

    const to = wrapper.find('input[name="to"]')
    await to.setValue('fixture')
    await settle()
    expect(calls.some(call => call.method === 'model.ir.email.complete' && call.params?.[0] === 'fixture')).toBe(true)
    expect(wrapper.find('datalist option').attributes('value')).toBe('fixture-to@example.org')

    const attachment = wrapper.find('.sao-email-attachments option')
    ;(attachment.element as HTMLOptionElement).selected = true
    await wrapper.find('.sao-email-attachments').trigger('change')
    const reportBoxes = wrapper.findAll('input[type="checkbox"]')
    await reportBoxes[1].setValue(true)
    const body = wrapper.find('.sao-email-body')
    body.element.innerHTML = '<p>Changed body</p>'
    await body.trigger('input')
    await wrapper.find('form').trigger('submit')
    await settle()

    const send = calls.find(call => call.method === 'model.ir.email.send')
    expect(send).toBeTruthy()
    sendCalls.push(send!)
    expect(send?.params?.slice(0, 5)).toEqual([
      'fixture', '', '', 'Fixture subject', '<p>Changed body</p>',
    ])
    expect(send?.params?.[6]).toEqual(['res.group', 42])
    expect(send?.params?.[7]).toEqual(['12', '13'])
    expect(send?.params?.[8]).toEqual([7])
    expect(controller.closed).toBe(true)
    expect(wrapper.emitted('closed')).toHaveLength(1)
    expect(document.activeElement).toBe(opener)
    wrapper.unmount()
  })


  it('keeps the host mounted through native close so focus is restored', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    const { record } = fixture(() => null)
    const dialogs = new EmailDialogs({ locale: english, focusOnClose: () => opener })
    const controller = dialogs.openEmail('Groups: Fixture', record)

    const wrapper = mount(EmailDialogHost, {
      attachTo: document.body,
      props: { dialogs, locale: english },
    })
    await settle()
    expect(wrapper.find('dialog').exists()).toBe(true)

    controller.close()
    await settle()

    expect(dialogs.active).toBeNull()
    expect(document.activeElement).toBe(opener)
    wrapper.unmount()
  })


  it('does not close when a file chooser cancel bubbles through the dialog', async () => {
    const { record } = fixture(() => null)
    const controller = new EmailComposeController('Groups: Fixture', record, [], undefined, options())
    const wrapper = mount(EmailDialog, {
      attachTo: document.body,
      props: { controller, locale: english },
    })
    await settle()

    wrapper.find('input[type="file"]').element.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))
    await settle()
    expect(controller.closed).toBe(false)
    expect(wrapper.emitted('closed') ?? []).toHaveLength(0)

    wrapper.find('dialog').element.dispatchEvent(new Event('cancel', { cancelable: true }))
    await settle()
    expect(controller.closed).toBe(true)
    expect(wrapper.emitted('closed')).toHaveLength(1)
    wrapper.unmount()
  })
})
