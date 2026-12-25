import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { checkReport } from './check-report.mjs'

function passingReport() {
  const names = readFileSync(new URL('upstream-cases.tsv', import.meta.url), 'utf8')
    .trimEnd().split('\n').slice(1).map((row) => row.split('\t')[1])
  return {
    revision: readFileSync(new URL('../tryton-revision', import.meta.url), 'utf8').trim(),
    summary: {
      status: 'passed',
      testCounts: { passed: 74, failed: 0, skipped: 0, todo: 0, total: 74 },
    },
    cases: names.map((name) => ({ name, status: 'passed' })),
  }
}

test('accepts all manifest cases regardless of execution order', () => {
  const report = passingReport()
  report.cases.reverse()
  expect(() => checkReport(report)).not.toThrow()
})

test('rejects a duplicate replacing a manifest case', () => {
  const report = passingReport()
  report.cases[0] = report.cases[1]
  expect(() => checkReport(report)).toThrow('Executed case names differ')
})

test('rejects a skipped case even if the reported totals are green', () => {
  const report = passingReport()
  report.cases[0].status = 'skipped'
  expect(() => checkReport(report)).toThrow('Case did not pass')
})

test('validates a report when the CLI is invoked through a symlink', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sao-oracle-'))
  try {
    const executable = join(directory, 'check-report.mjs')
    const report = join(directory, 'report.json')
    symlinkSync(fileURLToPath(new URL('check-report.mjs', import.meta.url)), executable)
    writeFileSync(report, '{}')

    const result = spawnSync(execPath, [executable, report], { encoding: 'utf8' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Wrong upstream revision')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
