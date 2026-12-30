// @vitest-environment jsdom

import { existsSync, readFileSync } from 'node:fs'
import { afterEach, expect, test, vi } from 'vitest'
import { iconUrl, playSound, sizedAvatarUrl } from './assets'
import { IconFactory } from './icons'

afterEach(() => vi.unstubAllGlobals())

test('resolves local icon names without allowing arbitrary paths', () => {
  expect(iconUrl('tryton-search')).toBe('/images/tryton-search.svg')
  expect(iconUrl('tryton-party')).toBeUndefined()
  expect(iconUrl('tryton-../../other')).toBeUndefined()
})

test('uses the default dark fill for the record chat icon', () => {
  const svg = readFileSync(existsSync('public/images/tryton-chat.svg') ? 'public/images/tryton-chat.svg' : 'packages/client/public/images/tryton-chat.svg', 'utf8')
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml')
  expect(document.documentElement.localName).toBe('svg')
  expect(document.querySelector('path[d]')).not.toBeNull()
  expect(document.querySelector('[fill]')).toBeNull()
})

test('resolves non-bundled icons through Tryton without a local request', async () => {
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL() { return 'blob:tryton-icon' }
    static override revokeObjectURL() {}
  })
  const call = vi.fn(async ({ method }: { method: string }) => method === 'model.ir.ui.icon.list_icons'
    ? [[1, 'tryton-party']]
    : [{ name: 'tryton-party', icon: '<svg xmlns="http://www.w3.org/2000/svg"/>' }])
  const send = vi.fn<typeof fetch>()
  const factory = new IconFactory({ call }, send)
  try {
    await expect(factory.getIconUrl('tryton-party')).resolves.toBe('blob:tryton-icon')
    await expect(factory.getIconUrl('tryton-unknown')).resolves.toBeNull()
    expect(send).not.toHaveBeenCalled()
    expect(call.mock.calls.map(([request]) => request.method)).toEqual([
      'model.ir.ui.icon.list_icons',
      'model.ir.ui.icon.read',
      'model.ir.ui.icon.list_icons',
    ])
  } finally {
    factory.clear()
  }
})

test('sizes avatar urls with a query parameter instead of breaking existing queries', () => {
  expect(sizedAvatarUrl('avatar/Zml4dHVyZQ/abc123?x=1', 30))
    .toBe(`${window.location.origin}/avatar/Zml4dHVyZQ/abc123?x=1&s=30`)
  expect(sizedAvatarUrl('https://cdn.example.test/avatar.jpg?s=12', 15))
    .toBe('https://cdn.example.test/avatar.jpg?s=15')
  expect(sizedAvatarUrl(null)).toBe('')
})

test('plays the pinned notifications at the requested volume and supports mute', async () => {
  const play = vi.fn().mockResolvedValue(undefined)
  const Audio = vi.fn(class {
    play = play
    volume = 1
  })
  vi.stubGlobal('Audio', Audio)
  await playSound()
  await playSound('danger', 0.25)
  await playSound('success', 0)
  expect(Audio.mock.calls).toEqual([['/sounds/success.wav'], ['/sounds/danger.wav']])
  expect(Audio.mock.instances.map(audio => audio.volume)).toEqual([0.5, 0.25])
  expect(play).toHaveBeenCalledTimes(2)
})
