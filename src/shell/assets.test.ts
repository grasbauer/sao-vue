// @vitest-environment jsdom

import { afterEach, expect, test, vi } from 'vitest'
import { iconUrl, playSound, sizedAvatarUrl } from './assets'

afterEach(() => vi.unstubAllGlobals())

test('resolves local icon names without allowing arbitrary paths', () => {
  expect(iconUrl('tryton-search')).toBe('/images/tryton-search.svg')
  expect(iconUrl('tryton-../../other')).toBeUndefined()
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
