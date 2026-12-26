/* global process */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  browserScenario,
  collectPlaywright,
  collectVitest,
  oracleMappings,
  oracleScenario,
  parseArgs,
  readJson,
  unitScenario,
  uniqueId,
} from './matrix-utils.mjs'
import { repoRootFrom } from './source-state.mjs'

const args = parseArgs(process.argv.slice(2))
const unitPath = args.unit
const browserPath = args.browser
const output = args.output
if (!unitPath || !browserPath || !output) {
  throw new Error('Usage: generate-scenarios.mjs --unit FILE --browser FILE --output FILE')
}

const rows = []
const used = new Set()
const repoDir = repoRootFrom(import.meta.url)
for (const test of collectVitest(readJson(unitPath), repoDir)) {
  const id = uniqueId(unitScenario(test.file, test.title), used)
  rows.push({
    id,
    family: 'unit',
    requirement: 'passed',
    evidence: `${test.file}#${test.title}`,
    title: test.title,
  })
}
const seenBrowser = new Set()
for (const test of collectPlaywright(readJson(browserPath))) {
  const key = `${test.file}#${test.title}`
  if (seenBrowser.has(key)) continue
  seenBrowser.add(key)
  const id = uniqueId(browserScenario(test.file, test.title), used)
  rows.push({
    id,
    family: 'browser',
    requirement: 'passed:chromium,firefox,webkit',
    evidence: key,
    title: test.title,
  })
}
for (const row of oracleMappings(fileURLToPath(new URL('..', import.meta.url)))) {
  const id = uniqueId(oracleScenario(row.line, row.name), used)
  rows.push({
    id,
    family: 'oracle',
    requirement: 'passed:oracle+unit-port',
    evidence: `${row.line}:${row.name}`,
    title: row.name,
  })
}
for (const suite of ['handshake', 'csv', 'email', 'smoke', 'production-smoke', 'sales']) {
  rows.push({
    id: uniqueId(`fixture/${suite}`, used),
    family: 'fixture',
    requirement: 'passed',
    evidence: suite,
    title: `Tryton fixture ${suite}`,
  })
}
for (const [suite, title] of [
  ['artifact-report.json', 'production artifact contents'],
  ['package-report.json', 'deployment package manifest'],
  ['smoke-report.json', 'production subpath browser smoke'],
]) {
  rows.push({
    id: uniqueId(`deployment/${suite.replace(/-report\.json$/, '')}`, used),
    family: 'deployment',
    requirement: 'passed',
    evidence: suite,
    title,
  })
}

const header = 'id\tfamily\trequirement\tevidence\ttitle\n'
const body = rows.map(row => [row.id, row.family, row.requirement, row.evidence, row.title]
  .map(value => value.replaceAll('\t', ' ').replaceAll('\n', ' ')).join('\t')).join('\n')
writeFileSync(output, `${header}${body}\n`)
console.log(`Generated ${rows.length} parity scenario IDs in ${output}`)
