/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/common.js color scheme helpers.

export const COLOR_SCHEMES: Readonly<Record<string, string>> = {
  red: '#cf1d1d',
  green: '#3fb41b',
  blue: '#224565',
  grey: '#444444',
  black: '#000000',
  darkcyan: '#305755',
}

export function hex2rgb(hexstring: string, digits = 2): [number, number, number] {
  const top = parseInt('f'.repeat(digits), 16)
  const r = parseInt(hexstring.substring(1, digits + 1), 16)
  const g = parseInt(hexstring.substring(digits + 1, digits * 2 + 1), 16)
  const b = parseInt(hexstring.substring(digits * 2 + 1, digits * 3 + 1), 16)
  return [r / top, g / top, b / top]
}

export function rgb2hex(rgb: readonly number[], digits = 2): string {
  const top = parseInt('f'.repeat(digits), 16)
  return `#${rgb.map(value => Math.round(value * top).toString(16).padStart(digits, '0')).join('')}`
}

export function rgb2hsv(rgb: readonly [number, number, number]): [number, number, number] {
  const [r, g, b] = rgb
  const maxc = Math.max(...rgb)
  const minc = Math.min(...rgb)
  const v = maxc
  if (minc === maxc) return [0, 0, v]
  const s = (maxc - minc) / maxc
  const rc = (maxc - r) / (maxc - minc)
  const gc = (maxc - g) / (maxc - minc)
  const bc = (maxc - b) / (maxc - minc)
  let h
  if (r === maxc) h = bc - gc
  else if (g === maxc) h = 2 + rc - bc
  else h = 4 + gc - rc
  return [(h / 6) % 1, s, v]
}

export function hsv2rgb(hsv: readonly [number, number, number]): [number, number, number] {
  const [h, s, v] = hsv
  if (s === 0) return [v, v, v]
  let i = Math.trunc(h * 6)
  const f = h * 6 - i
  const p = v * (1 - s)
  const q = v * (1 - s * f)
  const t = v * (1 - s * (1 - f))
  i %= 6
  if (i === 0) return [v, t, p]
  if (i === 1) return [q, v, p]
  if (i === 2) return [p, v, t]
  if (i === 3) return [p, q, v]
  if (i === 4) return [t, p, v]
  return [v, p, q]
}

export function generateColorscheme(
  masterColor: string,
  keys: readonly (string | number)[],
  light = 0.1,
): Record<string, string> {
  const rgb = hex2rgb(COLOR_SCHEMES[masterColor] || masterColor)
  const [h, s, v] = rgb2hsv(rgb)
  if (keys.length) light = Math.min(light, (1 - v) / keys.length)
  const goldenAngle = 0.618033988749895
  const colors: Record<string, string> = {}
  for (const [index, key] of keys.entries()) {
    const brightness = v + light * index
    const wrappedBrightness = brightness % 1
    colors[String(key)] = rgb2hex(hsv2rgb([
      (h + goldenAngle * index) % 1,
      s,
      brightness > 0 && wrappedBrightness === 0 ? 1 : wrappedBrightness,
    ]))
  }
  return colors
}
