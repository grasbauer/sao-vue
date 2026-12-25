/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { DateTime } from '../../core/values/temporal'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import {
  applyScreenRevision,
  initialRevisionForDialog,
  parseRevisionEntries,
  queryScreenRevisions,
  revisionForView,
} from './revision'
import type { RevisionScreenLike } from './revision'

function at(epoch: number): DateTime {
  return DateTime.fromEpochMilliseconds(epoch)
}

function screen(overrides: Partial<RevisionScreenLike> = {}): RevisionScreenLike {
  const groupContext: Record<string, RpcValue> = {}
  return {
    context: { company: 1 },
    currentView: { type: 'form' },
    selectedRecords: [{ id: 12 }, { id: 13 }],
    page: { text: 'name: Acme' },
    model: {
      execute: vi.fn(async <T,>() => [
        [at(2_000), 12, 'write'],
        [at(1_000), 12, 'create'],
      ] as T),
    },
    group: {
      _context: groupContext as RpcObject,
      load: vi.fn(),
    },
    clear: vi.fn(),
    searchFilter: vi.fn(async () => []),
    display: vi.fn(async () => undefined),
    ...overrides,
  } as RevisionScreenLike
}

describe('record revisions', () => {
  it('queries history revisions for the selected ids with the screen context', async () => {
    const mock = screen()

    const revisions = await queryScreenRevisions(mock)

    expect(mock.model.execute).toHaveBeenCalledExactlyOnceWith('history_revisions', [[12, 13]], { company: 1 })
    expect(revisions.map(entry => [entry.at.valueOf(), entry.name])).toEqual([
      [2_000, 'write'],
      [1_000, 'create'],
    ])
  })

  it('subtracts and restores the truncated microsecond millisecond around the dialog', () => {
    const current = at(2_000)
    const initial = initialRevisionForDialog({ _datetime: current } as RpcObject)
    expect(initial?.valueOf()).toBe(1_999)

    const restored = revisionForView(initial, parseRevisionEntries([[at(2_000), 12, 'write']]), 'tree')
    expect(restored?.valueOf()).toBe(2_000)
  })

  it('clamps a form revision to the oldest available revision, clears and reloads the record', async () => {
    const mock = screen()
    const revisions = parseRevisionEntries([
      [at(2_000), 12, 'write'],
      [at(1_000), 12, 'create'],
    ])

    const changed = await applyScreenRevision(mock, revisions, at(500), 12)

    expect(changed).toBe(true)
    expect((mock.group._context as Record<string, RpcValue>)._datetime).toBeInstanceOf(DateTime)
    expect(((mock.group._context as Record<string, RpcValue>)._datetime as DateTime).valueOf()).toBe(1_000)
    expect(mock.clear).toHaveBeenCalledOnce()
    expect(mock.group.load).toHaveBeenCalledExactlyOnceWith([12])
    expect(mock.searchFilter).not.toHaveBeenCalled()
    expect(mock.display).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('clears the revision on tree views and reruns the current search text', async () => {
    const existing = at(2_000)
    const mock = screen({
      context: { _datetime: existing } as RpcObject,
      currentView: { type: 'tree' },
    })
    ;(mock.group._context as Record<string, RpcValue>)._datetime = existing

    const changed = await applyScreenRevision(mock, [], null, 12)

    expect(changed).toBe(true)
    expect((mock.group._context as Record<string, RpcValue>)._datetime).toBeNull()
    expect(mock.searchFilter).toHaveBeenCalledExactlyOnceWith('name: Acme')
    expect(mock.group.load).not.toHaveBeenCalled()
  })
})
