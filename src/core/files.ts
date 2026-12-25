/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/common.js file helpers; see COPYRIGHT and LICENSE.

export const mimetypes: Readonly<Record<string, string>> = {
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  gif: 'image/gif',
  html: 'text/html',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odt: 'application/vnd.oasis.opendocument.text',
  ogg: 'audio/ogg',
  pdf: 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
  text: 'text/plain',
  tif: 'image/tif',
  tiff: 'image/tif',
  txt: 'text/plain',
  webp: 'image/webp',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xml: 'application/xml',
  xpm: 'image/x-xpixmap',
}

export function guessMimetype(filename: unknown): string {
  const name = typeof filename === 'string' ? filename.toLowerCase() : ''
  for (const [extension, mimetype] of Object.entries(mimetypes)) {
    if (name.endsWith(`.${extension}`)) return mimetype
  }
  return 'application/octet-binary'
}

type SaveOrOpenBlobNavigator = Navigator & {
  msSaveOrOpenBlob?(blob: Blob, name: string): void
}

export function downloadFile(data: BlobPart | null | undefined, name: string, options?: BlobPropertyBag): string | undefined {
  const blobOptions = options ?? { type: guessMimetype(name) }
  const blob = new Blob([data ?? ''], blobOptions)
  const navigatorWithLegacyDownload = window.navigator as SaveOrOpenBlobNavigator
  if (navigatorWithLegacyDownload.msSaveOrOpenBlob) {
    navigatorWithLegacyDownload.msSaveOrOpenBlob(blob, name)
    return undefined
  }

  const blobUrl = window.URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = blobUrl
  anchor.download = name
  anchor.target = '_blank'
  anchor.rel = 'noreferrer noopener'
  anchor.style.display = 'none'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1000)
  return blobUrl
}

export type FileDataCallback = (data: Uint8Array | string, filename: string) => void

export function binaryString(bytes: Uint8Array): string {
  let value = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    value += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return value
}

export function getFileData(file: File, callback: FileDataCallback, asString = false): void {
  const reader = new FileReader()
  reader.onload = () => {
    const bytes = new Uint8Array(reader.result as ArrayBuffer)
    callback(asString ? binaryString(bytes) : bytes, file.name)
  }
  reader.readAsArrayBuffer(file)
}

export function readFileData(file: File, asString = false): Promise<Uint8Array | string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const bytes = new Uint8Array(reader.result as ArrayBuffer)
      resolve(asString ? binaryString(bytes) : bytes)
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(file)
  })
}

export function getInputData(input: HTMLInputElement, callback: FileDataCallback, asString = false): void {
  for (const file of Array.from(input.files ?? [])) {
    getFileData(file, callback, asString)
  }
}

export const transparentImageUrl = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs%3D'

export function createObjectUrl(data: BlobPart, type?: string): string {
  return window.URL.createObjectURL(new Blob([data], type ? { type } : undefined))
}

export function revokeObjectUrl(url: string | undefined): void {
  if (url?.startsWith('blob:')) window.URL.revokeObjectURL(url)
}

export function imageUrl(data?: Uint8Array | string | null): string {
  if (!data) return transparentImageUrl
  let type = ''
  const xml = data instanceof Uint8Array ? new TextDecoder().decode(data) : data
  if (/^\s*<[\s\S]+>\s*$/.test(xml.trim()) && typeof DOMParser !== 'undefined') {
    const document = new DOMParser().parseFromString(xml, 'image/svg+xml')
    if (
      !document.querySelector('parsererror')
      && (
        document.documentElement.tagName.toLowerCase() === 'svg'
        || document.getElementsByTagName('svg').length > 0
      )
    ) {
      type = 'image/svg+xml'
    }
  }
  return window.URL.createObjectURL(new Blob([data as BlobPart], { type }))
}

const dangerousProtocols = new Set(['javascript:', 'data:', 'vbscript:'])

export function safeLinkUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const trimmed = value.trim()
  try {
    const base = typeof window !== 'undefined' ? window.location.href : 'http://localhost/'
    const url = new URL(trimmed, base)
    if (dangerousProtocols.has(url.protocol)) return undefined
    return trimmed
  } catch {
    return undefined
  }
}

export function schemeLinkUrl(scheme: 'mailto' | 'callto' | 'sip', value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined
  const url = `${scheme}:${value}`
  try {
    return new URL(url).protocol === `${scheme}:` ? url : undefined
  } catch {
    return undefined
  }
}

export const imageMaxSize = 10 ** 6
