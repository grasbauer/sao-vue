/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Resource count badge rules ported from Tryton's sao/src/tab.js.
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import type { RpcValue } from '../../protocol/codec'

export interface ResourceCounts {
  readonly attachmentCount: number
  readonly noteCount: number
  readonly noteUnread: number
}

export interface ResourceBadge {
  readonly text: string
  readonly title: string
  readonly attention: boolean
}

function numberValue(value: RpcValue | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function parseResourceCounts(resources: RpcValue | null | undefined): ResourceCounts {
  const object = resources !== null && typeof resources === 'object' && !Array.isArray(resources)
    ? resources as Record<string, RpcValue>
    : {}
  return {
    attachmentCount: numberValue(object.attachment_count),
    noteCount: numberValue(object.note_count),
    noteUnread: numberValue(object.note_unread),
  }
}

export function attachmentBadge(counts: ResourceCounts, locale: Locale = english): ResourceBadge {
  const count = counts.attachmentCount
  return {
    text: count > 99 ? '99+' : count ? String(count) : '',
    title: locale.ngettext('Attachment (%1)', 'Attachments (%1)', Math.max(count, 1), count),
    attention: false,
  }
}

export function noteBadge(counts: ResourceCounts, locale: Locale = english): ResourceBadge {
  const count = counts.noteCount
  const unread = counts.noteUnread
  let text = ''
  if (count) {
    const total = count > 9 ? '+' : String(count)
    text = `${unread > 9 ? '+' : String(unread)}/${total}`
  }
  return {
    text,
    title: locale.ngettext('Note (%1/%2)', 'Notes (%1/%2)', Math.max(count, 1), unread, count),
    attention: unread > 0,
  }
}
