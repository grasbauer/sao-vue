// @vitest-environment jsdom

/* global HTMLDialogElement, HTMLMediaElement, Event */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import CodeScannerDialog from './CodeScannerDialog.vue'
import { CodeScannerController, scannerSoundStorageKey } from './controller'

function storage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

async function settle(times = 4): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await flushPromises()
    await nextTick()
  }
}

function mountScanner(controller: CodeScannerController) {
  return mount(CodeScannerDialog, {
    props: { controller },
    attachTo: document.body,
  })
}

async function scan(wrapper: ReturnType<typeof mountScanner>, code: string): Promise<void> {
  const input = wrapper.find('input.sao-scanner-input')
  await input.setValue(code)
  await wrapper.find('form').trigger('submit')
  await settle()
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

describe('code scanner dialog', () => {
  it('reads input, clears it, plays success and closes after a single scan', async () => {
    const play = vi.fn()
    const callback = vi.fn(async () => true)
    const controller = new CodeScannerController(callback, false, { play, storage: storage() })
    const wrapper = mountScanner(controller)
    await settle()

    await scan(wrapper, 'ABC-1')

    expect(callback).toHaveBeenCalledExactlyOnceWith('ABC-1')
    expect(controller.input).toBe('')
    expect(play).toHaveBeenCalledExactlyOnceWith('success')
    expect(controller.closed).toBe(true)
    expect((wrapper.find('dialog').element as HTMLDialogElement).open).toBe(false)
    wrapper.unmount()
  })

  it('keeps the input looping until a scan does not modify the record', async () => {
    const play = vi.fn()
    const callback = vi.fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
    const controller = new CodeScannerController(callback, true, { play, storage: storage() })
    const wrapper = mountScanner(controller)
    await settle()

    await scan(wrapper, 'FIRST')
    expect(controller.closed).toBe(false)
    expect((wrapper.find('dialog').element as HTMLDialogElement).open).toBe(true)
    expect((wrapper.find('input.sao-scanner-input').element as HTMLInputElement).value).toBe('')

    await scan(wrapper, 'SECOND')
    expect(callback.mock.calls).toEqual([['FIRST'], ['SECOND']])
    expect(play.mock.calls).toEqual([['success'], ['success']])
    expect(controller.closed).toBe(true)
    wrapper.unmount()
  })

  it('toggles the sound icon/state off and skips the scan sound', async () => {
    const store = storage()
    const play = vi.fn()
    const controller = new CodeScannerController(async () => true, false, { play, storage: store })
    const wrapper = mountScanner(controller)
    await settle()

    await wrapper.find("button[aria-label='Toggle Sound']").trigger('click')
    await settle()

    expect(store.values.get(scannerSoundStorageKey)).toBe('false')
    expect(wrapper.find("button[aria-label='Toggle Sound']").attributes('aria-pressed')).toBe('false')
    expect(wrapper.find("button[aria-label='Toggle Sound'] img").attributes('src')).toContain('tryton-sound-off.svg')

    await scan(wrapper, 'ABC-1')
    expect(play).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('lets keyboard focus reach the sound and close controls', async () => {
    const controller = new CodeScannerController(async () => true, true, { storage: storage() })
    const wrapper = mountScanner(controller)
    await settle()

    const input = wrapper.find('input.sao-scanner-input')
    ;(input.element as HTMLElement).focus()
    const close = wrapper.find('.sao-dialog-actions button')
    ;(close.element as HTMLElement).focus()
    await input.trigger('blur')
    await new Promise(resolve => setTimeout(resolve, 5))

    expect(document.activeElement).toBe(close.element)
    wrapper.unmount()
  })
})
