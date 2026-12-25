/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import { CodeScannerController, scannerSoundStorageKey } from './controller'

function storage(initial?: string) {
  const values = new Map<string, string>()
  if (initial !== undefined) values.set(scannerSoundStorageKey, initial)
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

describe('code scanner controller', () => {
  it('clears scanned input, plays success and closes in single mode', async () => {
    const play = vi.fn()
    const callback = vi.fn(async () => true)
    const scanner = new CodeScannerController(callback, false, { play, storage: storage() })
    const focusVersion = scanner.focusVersion
    scanner.input = 'ABC-1'

    await expect(scanner.submit()).resolves.toBe(true)

    expect(callback).toHaveBeenCalledExactlyOnceWith('ABC-1')
    expect(scanner.input).toBe('')
    expect(play).toHaveBeenCalledExactlyOnceWith('success')
    expect(scanner.closed).toBe(true)
    expect(scanner.focusVersion).toBeGreaterThan(focusVersion)
  })

  it('loops after modified scans and closes when a scan does not modify the record', async () => {
    const play = vi.fn()
    const callback = vi.fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
    const scanner = new CodeScannerController(callback, true, { play, storage: storage() })

    scanner.input = 'FIRST'
    await scanner.submit()
    expect(scanner.closed).toBe(false)
    expect(scanner.input).toBe('')

    scanner.input = 'SECOND'
    await scanner.submit()
    expect(scanner.closed).toBe(true)
    expect(callback.mock.calls).toEqual([['FIRST'], ['SECOND']])
    expect(play.mock.calls).toEqual([['success'], ['success']])
  })

  it('does not call back or close on empty input while looping', async () => {
    const callback = vi.fn()
    const scanner = new CodeScannerController(callback, true, { play: vi.fn(), storage: storage() })

    await expect(scanner.submit()).resolves.toBeUndefined()

    expect(callback).not.toHaveBeenCalled()
    expect(scanner.closed).toBe(false)
  })

  it('plays danger, reports user errors and closes on scan failure', async () => {
    const play = vi.fn()
    const warning = vi.fn()
    const scanner = new CodeScannerController(async () => {
      throw ['UserError', ['Invalid code', 'The code was not found']]
    }, true, { play, warning, storage: storage() })
    scanner.input = 'BAD'

    await expect(scanner.submit()).resolves.toBeUndefined()

    expect(play).toHaveBeenCalledExactlyOnceWith('danger')
    expect(warning).toHaveBeenCalledExactlyOnceWith('The code was not found', 'Invalid code')
    expect(scanner.closed).toBe(true)
  })

  it('does not submit twice while a scan is running', async () => {
    let release!: () => void
    const pending = new Promise<boolean>(resolve => { release = () => resolve(true) })
    const callback = vi.fn(() => pending)
    const scanner = new CodeScannerController(callback, false, { play: vi.fn(), storage: storage() })
    scanner.input = 'ABC-1'

    const first = scanner.submit()
    scanner.input = 'ABC-2'
    await expect(scanner.submit()).resolves.toBeUndefined()
    release()
    await first

    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith('ABC-1')
  })

  it('persists the sound toggle and skips sounds when disabled', async () => {
    const store = storage('false')
    const play = vi.fn()
    const scanner = new CodeScannerController(async () => true, false, { play, storage: store })
    expect(scanner.soundEnabled).toBe(false)

    scanner.input = 'ABC-1'
    await scanner.submit()
    expect(play).not.toHaveBeenCalled()

    scanner.toggleSound()
    expect(scanner.soundEnabled).toBe(true)
    expect(store.values.get(scannerSoundStorageKey)).toBe('true')

    const reloaded = new CodeScannerController(async () => true, false, { play, storage: store })
    expect(reloaded.soundEnabled).toBe(true)
  })
})
