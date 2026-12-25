import { writeFileSync } from 'node:fs'
import { readJson } from './matrix-utils.mjs'

export function stampReport(filename, source) {
  const report = readJson(filename)
  report.source = source
  writeFileSync(filename, `${JSON.stringify(report, null, 2)}\n`)
}
