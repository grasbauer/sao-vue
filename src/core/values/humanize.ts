const smallUnits = ['', 'm', 'µ', 'n', 'p', 'f', 'a', 'z', 'y', 'r', 'q']
const largeUnits = ['', 'k', 'M', 'G', 'T', 'P', 'E', 'Z', 'Y', 'R', 'Q']

export function humanize(value: number, suffix = '', locale = 'en'): string {
  const small = Math.abs(value) > 0 && Math.abs(value) < 1
  const units = small ? smallUnits : largeUnits
  let unit = 0
  while (unit < units.length - 1) {
    const magnitude = Math.abs(value)
    if (small ? magnitude >= 0.01 : magnitude <= 1000) break
    value = small ? value * 1000 : value / 1000
    unit++
  }
  return value.toLocaleString(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: Math.abs(value) < 0.01 ? 15 : 2,
  }) + units[unit] + suffix
}
