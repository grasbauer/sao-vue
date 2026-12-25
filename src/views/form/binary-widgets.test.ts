// @vitest-environment jsdom

import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { transparentImageUrl } from '../../core/files'
import { Group, Model } from '../../data'
import type { DataSession, FieldDescription } from '../../data'
import type { RpcValue } from '../../protocol/codec'
import { ScreenController } from '../../screens/controller'
import { parseView } from '../parser'
import { resolveWidget } from '../registry'
import type { FormView as FormViewDescriptor } from '../schema'
import { FormViewController } from './controller'
import FormView from './FormView.vue'
import { scalarFormWidgetRegistry, scalarFormWidgets } from './widgets'

function createSession(
  context: Record<string, unknown> = { language: 'en' },
  handler: (method: string, params: readonly RpcValue[]) => RpcValue | Promise<RpcValue> = () => [],
): DataSession {
  return {
    context: context as DataSession['context'],
    async call(request) {
      return handler(request.method, request.params ?? [])
    },
  }
}

async function createRecordSetup(
  fields: Record<string, Partial<FieldDescription>>,
  values: Record<string, unknown>,
  options: {
    id?: number
    readonly?: boolean
    context?: Record<string, unknown>
    rpc?: (method: string, params: readonly RpcValue[]) => RpcValue | Promise<RpcValue>
  } = {},
) {
  const session = createSession(options.context, options.rpc)
  const model = new Model('test.doc', session)
  const fullFields: Record<string, FieldDescription> = {}
  for (const [name, desc] of Object.entries(fields)) {
    fullFields[name] = { name, type: 'char', string: name, ...desc }
  }
  model.addFields(fullFields)
  const group = new Group(model)
  const record = group.newRecord(false, options.id ?? 1)
  group.add(record)
  for (const [key, value] of Object.entries(values)) {
    record.values[key] = value
    record.loaded[key] = true
  }
  for (const name of Object.keys(fullFields)) {
    record.loaded[name] = true
  }
  const screen = new ScreenController(group, {
    mode: ['form'],
    readonly: options.readonly,
  })
  await screen.selectRecord(record)
  return { session, model, group, record, screen, fields: fullFields }
}

function parseForm(arch: string, fields?: Record<string, FieldDescription>): FormViewDescriptor {
  const view = parseView({ type: 'form', view_id: 22, arch, fields })
  if (view.type !== 'form') throw new Error('Expected form view')
  return view
}

async function mountForm(
  arch: string,
  setup: Awaited<ReturnType<typeof createRecordSetup>>,
) {
  const view = parseForm(arch, setup.fields)
  const controller = new FormViewController(view, setup.screen)
  const wrapper = mount(FormView, { props: { view, screen: setup.screen, controller } })
  await controller.display()
  await nextTick()
  await flushPromises()
  return { view, controller, wrapper }
}

function nextTask(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0))
}

async function settleFileReaders(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await nextTask()
    await flushPromises()
    await nextTick()
  }
}

async function setInputFiles(input: { element: Element; trigger: (event: string) => Promise<void> }, files: File[]): Promise<void> {
  Object.defineProperty(input.element, 'files', { configurable: true, value: files })
  await input.trigger('change')
  await settleFileReaders()
}

describe('binary, document, image and link form widgets', () => {
  beforeEach(() => {
    let sequence = 0
    Object.defineProperty(window.URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => `blob:mock-${++sequence}`),
    })
    Object.defineProperty(window.URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  })

  test('registers binary, image, document and url-family widgets', () => {
    expect(scalarFormWidgets.binary).toBeDefined()
    expect(scalarFormWidgets.image).toBeDefined()
    expect(scalarFormWidgets.document).toBeDefined()
    expect(scalarFormWidgets.url).toBeDefined()
    expect(scalarFormWidgets.email).toBeDefined()
    expect(scalarFormWidgets.callto).toBeDefined()
    expect(scalarFormWidgets.sip).toBeDefined()
    expect(resolveWidget(scalarFormWidgetRegistry, 'form', 'url')).toBe(scalarFormWidgets.url)
  })

  test('binary widget uploads, strips filename extensions, downloads and clears', async () => {
    const serverPayload = Uint8Array.of(9, 8)
    const uploadedPayload = Uint8Array.of(97, 98, 99, 100)
    const setup = await createRecordSetup(
      {
        payload: { type: 'binary', string: 'Payload', filename_ext: 'txt' },
        filename: { type: 'char', string: 'Filename' },
      },
      { payload: 3, filename: 'old' },
      {
        rpc: method => method === 'model.test.doc.read' ? [{ id: 1, payload: serverPayload }] : [],
      },
    )
    const { wrapper } = await mountForm(
      '<form col="2"><field name="payload" widget="binary" filename="filename" filename_visible="1"/></form>',
      setup,
    )

    const size = wrapper.get('input.form-binary__size')
    expect((size.element as HTMLInputElement).value).toBe('3B')
    const filename = wrapper.get('input.form-binary__filename')
    expect((filename.element as HTMLInputElement).value).toBe('old')

    const createObjectURL = window.URL.createObjectURL as unknown as ReturnType<typeof vi.fn>
    createObjectURL.mockClear()
    await wrapper.get('.form-binary__save').trigger('click')
    await settleFileReaders()
    expect(createObjectURL).toHaveBeenCalledOnce()
    expect((createObjectURL.mock.calls[0][0] as Blob).type).toBe('text/plain')
    expect(setup.record.values.payload).toEqual(serverPayload)

    await wrapper.get('.form-binary__clear').trigger('click')
    await settleFileReaders()
    expect(setup.record.values.payload).toBeNull()
    expect(setup.record.values.filename).toBeNull()

    const fileInput = wrapper.get('.form-binary__select input[type="file"]')
    await setInputFiles(fileInput, [new File(['abcd'], 'notes.txt')])
    expect(setup.record.values.payload).toEqual(uploadedPayload)
    expect(setup.record.values.filename).toBe('notes')
    expect(setup.record.modifiedFields.payload).toBe(true)
    expect(setup.record.modifiedFields.filename).toBe(true)

    await wrapper.get('.form-binary__clear').trigger('click')
    await settleFileReaders()
    expect(setup.record.values.payload).toBeNull()
    expect(setup.record.values.filename).toBeNull()

    wrapper.unmount()
  })

  test('binary widget commits an edited filename through the form controller', async () => {
    const setup = await createRecordSetup(
      {
        payload: { type: 'binary', string: 'Payload' },
        filename: { type: 'char', string: 'Filename' },
      },
      { payload: Uint8Array.of(1), filename: 'before' },
    )
    const { controller, wrapper } = await mountForm(
      '<form col="2"><field name="payload" widget="binary" filename="filename" filename_visible="1"/></form>',
      setup,
    )

    const input = wrapper.get('input.form-binary__filename')
    ;(input.element as HTMLInputElement).value = 'after'
    await input.trigger('input')
    expect(controller.modified).toBe(true)
    await controller.commit()
    expect(setup.record.values.filename).toBe('after')

    wrapper.unmount()
  })

  test('binary widget follows a filename loaded after display instead of clearing it on commit', async () => {
    const setup = await createRecordSetup(
      {
        payload: { type: 'binary', string: 'Payload' },
        filename: { type: 'char', string: 'Filename' },
      },
      { payload: Uint8Array.of(1), filename: '' },
    )
    const { controller, wrapper } = await mountForm(
      '<form col="2"><field name="payload" widget="binary" filename="filename" filename_visible="1"/></form>',
      setup,
    )

    setup.record.values.filename = 'loaded-later'
    await controller.display()
    await nextTick()
    await flushPromises()

    expect((wrapper.get('input.form-binary__filename').element as HTMLInputElement).value).toBe('loaded-later')
    await controller.commit()
    expect(setup.record.values.filename).toBe('loaded-later')

    wrapper.unmount()
  })

  test('binary upload completes in the record selected when the file was chosen', async () => {
    const readers: {
      onload: (() => void) | null
      onerror: (() => void) | null
      result: ArrayBuffer | null
      readAsArrayBuffer(file: Blob): void
    }[] = []
    class ControlledFileReader {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      result: ArrayBuffer | null = null
      readAsArrayBuffer(): void {
        readers.push(this)
      }
    }
    vi.stubGlobal('FileReader', ControlledFileReader)

    try {
      const setup = await createRecordSetup(
        {
          payload: { type: 'binary', string: 'Payload' },
          filename: { type: 'char', string: 'Filename' },
        },
        { payload: null, filename: null },
      )
      const second = setup.group.newRecord(false, 2)
      second.values.payload = Uint8Array.of(9)
      second.values.filename = 'other'
      second.loaded.payload = true
      second.loaded.filename = true
      setup.group.add(second)
      const { wrapper } = await mountForm(
        '<form col="2"><field name="payload" widget="binary" filename="filename" filename_visible="1"/></form>',
        setup,
      )

      const input = wrapper.get('.form-binary__select input[type="file"]')
      Object.defineProperty(input.element, 'files', {
        configurable: true,
        value: [new File(['late'], 'late.txt'), new File(['next'], 'next.txt')],
      })
      await input.trigger('change')
      await nextTick()
      expect(readers).toHaveLength(1)

      await setup.screen.selectRecord(second)
      await nextTick()
      const bytes = Uint8Array.of(108, 97, 116, 101)
      readers[0].result = bytes.buffer
      readers[0].onload?.()
      await flushPromises()
      expect(readers).toHaveLength(2)

      const nextBytes = Uint8Array.of(110, 101, 120, 116)
      readers[1].result = nextBytes.buffer
      readers[1].onload?.()
      await flushPromises()

      expect(setup.record.values.payload).toEqual(nextBytes)
      expect(setup.record.values.filename).toBe('next.txt')
      expect(second.values.payload).toEqual(Uint8Array.of(9))
      expect(second.values.filename).toBe('other')

      wrapper.unmount()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('image widget previews bytes, uploads image files and resets to the transparent pixel on clear', async () => {
    const setup = await createRecordSetup(
      {
        image: { type: 'binary', string: 'Image' },
        image_name: { type: 'char', string: 'Image name' },
      },
      { image: Uint8Array.of(137, 80, 78, 71), image_name: 'pixel.png' },
    )
    const { wrapper } = await mountForm(
      '<form col="2"><field name="image" widget="image" filename="image_name" height="80" width="90"/></form>',
      setup,
    )
    await settleFileReaders()

    const preview = wrapper.get('.form-image__preview')
    expect(preview.attributes('src')).toMatch(/^blob:mock-/)
    expect(preview.attributes('style')).toContain('80px')
    expect(preview.attributes('style')).toContain('90px')

    const fileInput = wrapper.get('.form-image__select input[type="file"]')
    expect(fileInput.attributes('accept')).toContain('image/png')
    await setInputFiles(fileInput, [new File(['png-data'], 'portrait.png')])
    expect(setup.record.values.image).toBeInstanceOf(Uint8Array)
    expect(setup.record.values.image_name).toBe('portrait.png')

    await wrapper.get('.form-image__clear').trigger('click')
    await settleFileReaders()
    expect(setup.record.values.image).toBeNull()
    expect(wrapper.get('.form-image__preview').attributes('src')).toBe(transparentImageUrl)

    wrapper.unmount()
  })

  test('document widget chooses object, image and iframe preview elements from the filename mimetype', async () => {
    const setup = await createRecordSetup(
      {
        pdf: { type: 'binary', string: 'PDF' },
        pdf_name: { type: 'char', string: 'PDF name' },
        picture: { type: 'binary', string: 'Picture' },
        picture_name: { type: 'char', string: 'Picture name' },
        other: { type: 'binary', string: 'Other' },
        other_name: { type: 'char', string: 'Other name' },
      },
      {
        pdf: Uint8Array.of(1), pdf_name: 'doc.pdf',
        picture: Uint8Array.of(2), picture_name: 'scan.png',
        other: Uint8Array.of(3), other_name: 'archive.bin',
      },
    )
    const { wrapper } = await mountForm(
      '<form col="2">'
      + '<field name="pdf" widget="document" filename="pdf_name" height="200"/>'
      + '<field name="picture" widget="document" filename="picture_name"/>'
      + '<field name="other" widget="document" filename="other_name"/>'
      + '</form>',
      setup,
    )
    await settleFileReaders()

    const object = wrapper.get('[data-field-name="pdf"] object')
    expect(object.attributes('data')).toMatch(/^blob:mock-/)
    expect(object.attributes('type')).toBe('application/pdf')
    expect(object.attributes('style')).toContain('height: 200px')

    const image = wrapper.get('[data-field-name="picture"] img')
    expect(image.attributes('src')).toMatch(/^blob:mock-/)

    const iframe = wrapper.get('[data-field-name="other"] iframe')
    expect(iframe.attributes('src')).toMatch(/^blob:mock-/)
    expect(iframe.attributes('sandbox')).toBe('')

    wrapper.unmount()
  })

  test('url-family widgets use input types, safe href schemes, icons and commit edits', async () => {
    const setup = await createRecordSetup(
      {
        homepage: { type: 'char', string: 'Homepage' },
        email: { type: 'char', string: 'Email' },
        phone: { type: 'char', string: 'Phone' },
        sip: { type: 'char', string: 'SIP' },
        bad: { type: 'char', string: 'Bad' },
      },
      {
        homepage: 'https://example.test/home',
        email: 'user@example.test',
        phone: '+123',
        sip: 'user@example.test',
        bad: 'javascript:alert(1)',
      },
    )
    const { controller, wrapper } = await mountForm(
      '<form col="2">'
      + '<field name="homepage" widget="url"/>'
      + '<field name="email" widget="email"/>'
      + '<field name="phone" widget="callto"/>'
      + '<field name="sip" widget="sip"/>'
      + '<field name="bad" widget="url"/>'
      + '</form>',
      setup,
    )
    await settleFileReaders()

    expect(wrapper.get('input[name="homepage"]').attributes('type')).toBe('url')
    expect(wrapper.get('input[name="email"]').attributes('type')).toBe('email')
    expect(wrapper.get('[data-field-name="homepage"] a').attributes('href')).toBe('https://example.test/home')
    expect(wrapper.get('[data-field-name="email"] a').attributes('href')).toBe('mailto:user@example.test')
    expect(wrapper.get('[data-field-name="phone"] a').attributes('href')).toBe('callto:+123')
    expect(wrapper.get('[data-field-name="sip"] a').attributes('href')).toBe('sip:user@example.test')
    expect(wrapper.get('[data-field-name="bad"] a').attributes('href')).toBeUndefined()
    expect(wrapper.get('[data-field-name="homepage"] a img').attributes('src')).toContain('tryton-public.svg')

    const input = wrapper.get('input[name="homepage"]')
    ;(input.element as HTMLInputElement).value = 'https://example.test/changed'
    await input.trigger('input')
    expect(controller.modified).toBe(true)
    await controller.commit()
    expect(setup.record.values.homepage).toBe('https://example.test/changed')

    wrapper.unmount()
  })
})
