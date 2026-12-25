/* global process */
import { sync as spawnSync } from 'cross-spawn'
import { existsSync } from 'node:fs'
import { stampReport } from './stamp-report.mjs'
import { repoRootFrom, sourceState } from './source-state.mjs'

const argv = process.argv.slice(2)
if (argv[0] !== '--report' || !argv[1] || argv[2] !== '--' || !argv[3]) {
  throw new Error('Usage: run-stamped.mjs --report FILE -- COMMAND [ARGS...]')
}
const report = argv[1]
const [command, ...commandArgs] = argv.slice(3)
const source = sourceState(repoRootFrom(import.meta.url))
const result = spawnSync(command, commandArgs, { stdio: 'inherit' })
if (existsSync(report)) stampReport(report, source)
if (result.error) throw result.error
process.exitCode = result.status ?? 1
