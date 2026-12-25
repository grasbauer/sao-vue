/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/window.js attachment resource helpers.
import { downloadFile, safeLinkUrl } from '../../core/files'
import type { DataRecord } from '../../data'
import type { RpcObject, RpcValue } from '../../protocol/codec'

export interface AttachmentRow {
  readonly id: number
  readonly name?: string | null
  readonly rec_name?: string | null
  readonly type?: string | null
  readonly link?: string | null
}

export interface AttachmentMenuEntry {
  readonly id: number
  readonly name: string
  readonly type: string
  readonly link?: string
  readonly row: AttachmentRow
}

export type ResourceRecord = Pick<DataRecord, 'id' | 'model' | 'getContext'>

export function resourceReference(record: Pick<DataRecord, 'id' | 'model'>): string {
  return `${record.model.name},${record.id}`
}

function isRecordObject(value: RpcValue): value is RpcObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function attachmentRow(value: unknown): AttachmentRow | null {
  if (!isRecordObject(value as RpcValue)) return null
  const row = value as Record<string, unknown>
  return typeof row.id === 'number' ? row as unknown as AttachmentRow : null
}

export async function listRecordAttachments(record: ResourceRecord | null | undefined): Promise<AttachmentMenuEntry[]> {
  if (!record || record.id < 0) return []
  const rows = await record.model.session.call({
    method: 'model.ir.attachment.search_read',
    params: [
      [['resource', '=', resourceReference(record)]],
      0,
      20,
      null,
      ['rec_name', 'name', 'type', 'link'],
      record.getContext(),
    ],
  })
  if (!Array.isArray(rows)) return []
  return rows.flatMap(value => {
    const row = attachmentRow(value)
    if (!row) return []
    const type = typeof row.type === 'string' && row.type ? row.type : 'data'
    const link = type === 'link' ? safeLinkUrl(row.link) : undefined
    return [{
      id: row.id,
      name: String(row.rec_name ?? row.name ?? row.id),
      type,
      ...(link ? { link } : {}),
      row,
    }]
  })
}

export async function downloadAttachmentData(
  record: ResourceRecord,
  attachment: Pick<AttachmentRow, 'id' | 'name'>,
  download: (data: BlobPart | null | undefined, name: string) => unknown = downloadFile,
): Promise<void> {
  const values = await record.model.session.call({
    method: 'model.ir.attachment.read',
    params: [[attachment.id], ['data'], record.getContext()],
  })
  const first = Array.isArray(values) ? values[0] : undefined
  const data = isRecordObject(first as RpcValue) ? (first as Record<string, unknown>).data : undefined
  download(data as BlobPart | null | undefined, attachment.name || 'attachment')
}

export async function openAttachment(
  record: ResourceRecord,
  attachment: AttachmentMenuEntry,
  openLink: (url: string) => unknown = url => { window.open(url, '_blank', 'noreferrer,noopener') },
  download?: (data: BlobPart | null | undefined, name: string) => unknown,
): Promise<boolean> {
  if (attachment.type === 'link') {
    if (!attachment.link) return false
    openLink(attachment.link)
    return true
  }
  if (attachment.type !== 'data') return false
  await downloadAttachmentData(record, {
    id: attachment.id,
    name: attachment.name || attachment.row.name || 'attachment',
  }, download)
  return true
}

export async function uploadAttachments(
  record: ResourceRecord,
  files: readonly File[],
  readFile: (file: File) => Promise<Uint8Array | string> = file => file.arrayBuffer().then(buffer => new Uint8Array(buffer)),
): Promise<number[]> {
  if (!files.length) return []
  const values = await Promise.all(files.map(async file => ({
    resource: resourceReference(record),
    type: 'data',
    name: file.name,
    data: await readFile(file),
  })))
  const ids = await record.model.session.call({
    method: 'model.ir.attachment.create',
    params: [values],
    context: record.getContext(),
  })
  return Array.isArray(ids) ? ids.filter((id): id is number => typeof id === 'number') : []
}

export async function deleteAttachment(record: ResourceRecord, id: number): Promise<void> {
  await record.model.session.call({
    method: 'model.ir.attachment.delete',
    params: [[id]],
    context: record.getContext(),
  })
}
