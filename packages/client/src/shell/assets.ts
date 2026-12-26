export type IconName = `tryton-${string}`
export type Sound = 'danger' | 'success'

const bundledIcons = new Set(Object.keys(import.meta.glob('../../public/images/tryton-*.svg'))
  .map(path => path.replace('../../public', '/public')))

export function iconUrl(name: IconName) {
  if (!bundledIcons.has(`/public/images/${name}.svg`)) return undefined
  return `${import.meta.env.BASE_URL}images/${name}.svg`
}

export function sizedAvatarUrl(url: string | null | undefined, size = 32): string {
  if (!url) return ''
  const parsed = new URL(url, window.location.href)
  parsed.searchParams.set('s', String(size))
  return parsed.href
}

export async function playSound(sound: Sound = 'success', volume = 0.5) {
  if (volume === 0) return
  const audio = new Audio(`${import.meta.env.BASE_URL}sounds/${sound}.wav`)
  audio.volume = Number.isFinite(volume) ? Math.min(Math.max(volume, 0), 1) : 0.5
  await audio.play()
}
