import { deepStrictEqual, strictEqual } from 'node:assert'
import { readFileSync, realpathSync } from 'node:fs'
import { argv } from 'node:process'
import { pathToFileURL } from 'node:url'

const revision = readFileSync(new URL('../tryton-revision', import.meta.url), 'utf8').trim()
const manifest = readFileSync(new URL('upstream-cases.tsv', import.meta.url), 'utf8')
  .trimEnd()
  .split('\n')
  .slice(1)
  .map((row) => {
    const [line, name] = row.split('\t')
    return { line: Number(line), name }
  })
const caseCount = 74

export function readUpstreamCases(source) {
  return source.split('\n').flatMap((text, index) => {
    const match = text.match(/^\s*QUnit\.test\('([^']+)'\s*,/)
    return match ? [{ line: index + 1, name: match[1] }] : []
  })
}

export function checkReport(report, source) {
  strictEqual(manifest.length, caseCount, 'Expected 74 entries in the upstream manifest')
  strictEqual(new Set(manifest.map(({ name }) => name)).size, caseCount, 'Duplicate manifest name')
  if (source !== undefined) {
    deepStrictEqual(readUpstreamCases(source), manifest, 'Upstream test names or source lines changed')
  }
  strictEqual(report.revision, revision, 'Wrong upstream revision')
  strictEqual(report.summary.status, 'passed', 'QUnit did not pass')
  deepStrictEqual(report.summary.testCounts, {
    passed: caseCount, failed: 0, skipped: 0, todo: 0, total: caseCount,
  }, 'Expected all 74 cases to pass without skips or todos')
  deepStrictEqual(
    report.cases.map(({ name }) => name).sort(),
    manifest.map(({ name }) => name).sort(),
    'Executed case names differ from the upstream manifest',
  )
  for (const result of report.cases) {
    strictEqual(result.status, 'passed', `Case did not pass: ${result.name}`)
  }
}

if (argv[1] && import.meta.url === pathToFileURL(realpathSync(argv[1])).href) {
  const [, , reportPath, sourcePath] = argv
  if (!reportPath) throw new Error('Usage: node check-report.mjs report.json [upstream/tests/sao.js]')
  const source = sourcePath ? readFileSync(sourcePath, 'utf8') : undefined
  checkReport(JSON.parse(readFileSync(reportPath, 'utf8')), source)
  console.log(`Verified ${caseCount} passed upstream QUnit cases against the manifest.`)
}
