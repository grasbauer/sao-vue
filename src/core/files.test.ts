// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  binaryString,
  downloadFile,
  getFileData,
  getInputData,
  guessMimetype,
  imageUrl,
  readFileData,
  safeLinkUrl,
  schemeLinkUrl,
  transparentImageUrl,
} from './files'

function nextTask(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0))
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return
    await nextTask()
  }
  expect(condition()).toBe(true)
}

describe('file utilities ported from sao common', () => {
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
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  test('guesses mimetypes case-insensitively with an octet-binary fallback', () => {
    expect(guessMimetype('invoice.PDF')).toBe('application/pdf')
    expect(guessMimetype('photo.jpeg')).toBe('image/jpeg')
    expect(guessMimetype('sheet.xlsx')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(guessMimetype('unknown.bin')).toBe('application/octet-binary')
    expect(guessMimetype(null)).toBe('application/octet-binary')
  })

  test('reads file bytes, binary strings and every selected input file', async () => {
    const first = new File([Uint8Array.of(65, 0, 255)], 'first.bin')
    const second = new File(['xy'], 'second.txt')

    await expect(readFileData(first)).resolves.toEqual(Uint8Array.of(65, 0, 255))
    await expect(readFileData(first, true)).resolves.toBe(binaryString(Uint8Array.of(65, 0, 255)))

    const callbackResults: [Uint8Array | string, string][] = []
    getFileData(first, (data, name) => callbackResults.push([data, name]))
    await waitFor(() => callbackResults.length === 1)
    expect(callbackResults).toEqual([[Uint8Array.of(65, 0, 255), 'first.bin']])

    const input = document.createElement('input')
    Object.defineProperty(input, 'files', { configurable: true, value: [first, second] })
    const inputResults: [Uint8Array | string, string][] = []
    getInputData(input, (data, name) => inputResults.push([data, name]), true)
    await waitFor(() => inputResults.length === 2)
    expect(inputResults).toEqual([
      [binaryString(Uint8Array.of(65, 0, 255)), 'first.bin'],
      ['xy', 'second.txt'],
    ])
  })

  test('downloads a typed blob under the requested filename and revokes its object url', async () => {
    vi.useFakeTimers()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const createObjectURL = window.URL.createObjectURL as unknown as ReturnType<typeof vi.fn>
    const revokeObjectURL = window.URL.revokeObjectURL as unknown as ReturnType<typeof vi.fn>

    const url = downloadFile(Uint8Array.of(1, 2, 3), 'report.pdf')
    expect(url).toBe('blob:mock-1')
    expect(createObjectURL).toHaveBeenCalledOnce()
    expect((createObjectURL.mock.calls[0][0] as Blob).type).toBe('application/pdf')
    expect(click).toHaveBeenCalledOnce()

    vi.advanceTimersByTime(1000)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-1')
  })

  test('creates image object urls and detects svg payloads', () => {
    const createObjectURL = window.URL.createObjectURL as unknown as ReturnType<typeof vi.fn>
    expect(imageUrl(null)).toBe(transparentImageUrl)

    expect(imageUrl('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe('blob:mock-1')
    expect((createObjectURL.mock.calls[0][0] as Blob).type).toBe('image/svg+xml')

    expect(imageUrl(Uint8Array.of(137, 80, 78, 71))).toBe('blob:mock-2')
    expect((createObjectURL.mock.calls[1][0] as Blob).type).toBe('')
  })

  test('checks link schemes and builds url-family hrefs', () => {
    expect(safeLinkUrl('https://example.test/a')).toBe('https://example.test/a')
    expect(safeLinkUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeLinkUrl('data:text/html,evil')).toBeUndefined()
    expect(safeLinkUrl('vbscript:evil')).toBeUndefined()
    expect(safeLinkUrl('')).toBeUndefined()

    expect(schemeLinkUrl('mailto', 'user@example.test')).toBe('mailto:user@example.test')
    expect(schemeLinkUrl('callto', '+123')).toBe('callto:+123')
    expect(schemeLinkUrl('sip', 'user@example.test')).toBe('sip:user@example.test')
    expect(schemeLinkUrl('mailto', '')).toBeUndefined()
  })
})
