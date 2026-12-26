/* global process */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  browserScenario,
  collectPlaywright,
  collectVitest,
  oracleMappings,
  oracleScenario,
  parseArgs,
  readJson,
  readTsv,
  unitScenario,
  uniqueId,
} from './matrix-utils.mjs'
import { repoRootFrom, sourceState } from './source-state.mjs'

const args = parseArgs(process.argv.slice(2))
const required = ['unit', 'browser', 'oracle', 'fixture', 'seed-manifest', 'deployment-dir', 'catalog', 'output']
for (const key of required) {
  if (!args[key]) throw new Error(`Usage: check-matrix.mjs ${required.map(name => `--${name} VALUE`).join(' ')}`)
}

const release = ['1', 'true', 'yes'].includes(String(args.release ?? '').toLowerCase())
const requiredFixtureSuites = ['handshake', 'csv', 'email', 'smoke', 'production-smoke', 'sales']
const failures = []
function fail(message) {
  failures.push(message)
}
function requireCondition(condition, message) {
  if (!condition) fail(message)
}
function keyFor(family, evidence) {
  return `${family}#${evidence}`
}

const rigDir = fileURLToPath(new URL('..', import.meta.url))
const repoDir = repoRootFrom(import.meta.url)
const unitReport = readJson(args.unit)
const browserReport = readJson(args.browser)
const oracleReport = readJson(args.oracle)
const fixtureReport = readJson(args.fixture)
const seedManifest = readJson(args['seed-manifest'])
const catalogRows = readTsv(args.catalog)
const catalogIds = new Set()
for (const row of catalogRows) {
  if (catalogIds.has(row.id)) fail(`Duplicate parity scenario ID: ${row.id}`)
  catalogIds.add(row.id)
  for (const column of ['family', 'requirement', 'evidence', 'title']) {
    if (!row[column]) fail(`Parity scenario ${row.id || '<missing>'} has no ${column}`)
  }
}
const catalogKeys = new Set(catalogRows.map(row => keyFor(row.family, row.evidence)))
function requireCatalog(family, evidence, label) {
  if (!catalogKeys.has(keyFor(family, evidence))) fail(`${label} is not represented in the parity catalog: ${evidence}`)
}
function scenarioStatus(family, evidence, label) {
  const key = keyFor(family, evidence)
  if (!catalogKeys.has(key)) {
    fail(`${label} has no parity scenario ID: ${evidence}`)
    return { status: 'missing', projects: [] }
  }
  return { status: 'passed', projects: [] }
}

const matrixRows = []
function addMatrix(row) {
  matrixRows.push(row)
}

const currentSource = sourceState(repoDir)
function requireCurrentSource(source, label) {
  if (!source || typeof source !== 'object') {
    fail(`${label} evidence has no source-state stamp`)
    return
  }
  requireCondition(typeof source.revision === 'string' && /^[0-9a-f]{40}$/.test(source.revision), `${label} evidence has no source revision`)
  requireCondition(typeof source.treeSha256 === 'string' && /^[0-9a-f]{64}$/.test(source.treeSha256), `${label} evidence has no source-tree digest`)
  if (source.treeSha256 !== currentSource.treeSha256) {
    fail(`${label} evidence was generated from a different source tree`)
  }
}

requireCurrentSource(unitReport.source, 'Vitest')
requireCondition(unitReport.success === true, 'Vitest report is not successful')
for (const [field, label] of [
  ['numFailedTestSuites', 'failed test suites'],
  ['numPendingTestSuites', 'pending test suites'],
  ['numFailedTests', 'failed'],
  ['numPendingTests', 'pending'],
  ['numTodoTests', 'todo'],
]) {
  requireCondition(unitReport[field] === 0, `Vitest report has ${unitReport[field]} ${label} tests`)
}
const unitRows = collectVitest(unitReport, repoDir)
const unitByTitle = new Map()
const usedExpectedIds = new Set()
const expectedRows = []
for (const test of unitRows) {
  const evidence = `${test.file}#${test.title}`
  if (!unitByTitle.has(test.title)) unitByTitle.set(test.title, [])
  unitByTitle.get(test.title).push(test)
  requireCatalog('unit', evidence, 'Vitest test')
  const result = scenarioStatus('unit', evidence, 'Vitest test')
  if (test.suiteStatus !== 'passed' || test.status !== 'passed') {
    fail(`Vitest test did not pass cleanly: ${evidence} (${test.status}, suite ${test.suiteStatus})`)
    result.status = 'failed'
  }
  const id = uniqueId(unitScenario(test.file, test.title), usedExpectedIds)
  expectedRows.push({ id, family: 'unit', requirement: 'passed', evidence, title: test.title })
  addMatrix({ id, family: 'unit', evidence, title: test.title, status: result.status, projects: 'node' })
}
requireCondition(unitReport.numTotalTests === unitRows.length, 'Vitest JSON total does not match its assertions')
requireCondition((unitReport.numTotalTestSuites ?? 0) > 0, 'Vitest report contains no test suites')

requireCurrentSource(browserReport.source, 'Playwright')
const browserRows = collectPlaywright(browserReport)
const projects = ['chromium', 'firefox', 'webkit']
const browserGroups = new Map()
for (const test of browserRows) {
  const evidence = `${test.file}#${test.title}`
  if (!browserGroups.has(evidence)) browserGroups.set(evidence, [])
  browserGroups.get(evidence).push(test)
}
for (const countField of ['skipped', 'unexpected', 'flaky']) {
  requireCondition((browserReport.stats?.[countField] ?? 0) === 0, `Playwright report has ${browserReport.stats?.[countField]} ${countField} tests`)
}
requireCondition((browserReport.errors ?? []).length === 0, 'Playwright report contains runner errors')
for (const [evidence, runs] of browserGroups) {
  requireCatalog('browser', evidence, 'Browser scenario')
  const seenProjects = new Set(runs.map(run => run.project))
  for (const project of projects) {
    if (!seenProjects.has(project)) fail(`Browser scenario was not executed in ${project}: ${evidence}`)
  }
  for (const project of seenProjects) {
    if (!projects.includes(project)) fail(`Browser scenario executed in an unapproved project ${project}: ${evidence}`)
  }
  const failed = runs.filter(run => run.status !== 'expected' || run.results.some(result => result.status !== 'passed' || result.retry !== 0))
  for (const run of failed) fail(`Browser scenario did not pass cleanly in ${run.project}: ${evidence}`)
  const title = evidence.split('#').slice(1).join('#')
  const file = evidence.slice(0, evidence.length - title.length - 1)
  const id = uniqueId(browserScenario(file, title), usedExpectedIds)
  expectedRows.push({ id, family: 'browser', requirement: `passed:${projects.join(',')}`, evidence, title })
  addMatrix({ id, family: 'browser', evidence, title, status: failed.length ? 'failed' : 'passed', projects: projects.join(',') })
}
requireCondition(browserGroups.size > 0, 'Playwright report contains no browser scenarios')

const mappings = oracleMappings(rigDir)
const upstreamManifest = readTsv(`${rigDir}/oracle/upstream-cases.tsv`)
requireCondition(mappings.length === 74, `Expected 74 oracle port mappings, got ${mappings.length}`)
requireCondition(upstreamManifest.length === 74, `Expected 74 upstream oracle cases, got ${upstreamManifest.length}`)
const mappingKeys = mappings.map(row => `${row.line}\t${row.name}`).sort()
const manifestKeys = upstreamManifest.map(row => `${row.line}\t${row.name}`).sort()
requireCondition(JSON.stringify(mappingKeys) === JSON.stringify(manifestKeys), 'Oracle port mappings do not exactly cover the 74 upstream cases')
requireCurrentSource(oracleReport.source, 'Oracle')
requireCondition(oracleReport.revision === readFileSync(`${rigDir}/tryton-revision`, 'utf8').trim(), 'Upstream oracle report used the wrong Tryton revision')
requireCondition(oracleReport.summary?.status === 'passed', 'Upstream oracle report did not pass')
requireCondition(oracleReport.summary?.testCounts?.passed === 74, 'Upstream oracle did not pass exactly 74 cases')
for (const field of ['failed', 'skipped', 'todo']) {
  requireCondition(oracleReport.summary?.testCounts?.[field] === 0, `Upstream oracle has ${field} cases`)
}
const oracleCases = new Map((oracleReport.cases ?? []).map(result => [result.name, result]))
requireCondition((oracleReport.cases ?? []).length === 74, 'Upstream oracle report does not contain exactly 74 case entries')
for (const mapping of mappings) {
  const evidence = `${mapping.line}:${mapping.name}`
  requireCatalog('oracle', evidence, 'Oracle scenario')
  const oracleCase = oracleCases.get(mapping.name)
  if (oracleCase?.status !== 'passed') fail(`Upstream oracle case did not pass: ${mapping.name}`)
  const ports = unitByTitle.get(mapping.vitest) ?? []
  if (!ports.some(test => test.status === 'passed' && test.suiteStatus === 'passed')) {
    fail(`Oracle case has no passing Vitest port: ${mapping.name} -> ${mapping.vitest}`)
  }
  const id = uniqueId(oracleScenario(mapping.line, mapping.name), usedExpectedIds)
  expectedRows.push({
    id,
    family: 'oracle',
    requirement: 'passed:oracle+unit-port',
    evidence,
    title: mapping.name,
  })
  addMatrix({ id, family: 'oracle', evidence, title: mapping.name, status: oracleCase?.status === 'passed' && ports.length ? 'passed' : 'failed', projects: 'oracle+node' })
}


requireCurrentSource(seedManifest.source, 'Seed manifest')
requireCondition(seedManifest.file === 'seed.sqlite', 'Seed manifest does not name seed.sqlite')
requireCondition(typeof seedManifest.sha256 === 'string' && /^[0-9a-f]{64}$/.test(seedManifest.sha256), 'Seed manifest has no SHA-256 digest')
requireCondition(Number.isInteger(seedManifest.bytes) && seedManifest.bytes > 0, 'Seed manifest has no positive byte count')
requireCondition(seedManifest.trytonRevision === readFileSync(`${rigDir}/tryton-revision`, 'utf8').trim(), 'Seed manifest used the wrong Tryton revision')

const fixtureSuites = fixtureReport.suites ?? []
for (const suite of requiredFixtureSuites) {
  requireCatalog('fixture', suite, 'Fixture suite')
  const matches = fixtureSuites.filter(entry => entry.suite === suite)
  if (matches.length !== 1) fail(`Fixture suite was not executed exactly once: ${suite}`)
  if (matches[0]) requireCurrentSource(matches[0].source, `Fixture ${suite}`)
  if (matches[0]?.status !== 'passed') fail(`Fixture suite did not pass: ${suite}`)
  const id = uniqueId(`fixture/${suite}`, usedExpectedIds)
  expectedRows.push({ id, family: 'fixture', requirement: 'passed', evidence: suite, title: `Tryton fixture ${suite}` })
  addMatrix({ id, family: 'fixture', evidence: suite, title: `Tryton fixture ${suite}`, status: matches[0]?.status === 'passed' ? 'passed' : 'failed', projects: 'trytond' })
}
const fixtureExtra = fixtureSuites.filter(entry => !requiredFixtureSuites.includes(entry.suite))
for (const entry of fixtureExtra) fail(`Fixture report contains an uncataloged suite: ${entry.suite}`)

const productionSmokePath = path.join(path.dirname(path.resolve(args.fixture)), 'production-smoke-report.json')
if (!existsSync(productionSmokePath)) {
  fail('Fixture production smoke detail report is missing: production-smoke-report.json')
} else {
  const productionSmoke = readJson(productionSmokePath)
  requireCurrentSource(productionSmoke.source, 'Fixture production smoke detail')
  requireCondition(productionSmoke.status === 'passed', 'Fixture production smoke detail did not pass')
  requireCondition(productionSmoke.trytonRevision === readFileSync(`${rigDir}/tryton-revision`, 'utf8').trim(),
    'Fixture production smoke used the wrong Tryton revision')
  requireCondition(productionSmoke.base === '/sao/', 'Fixture production smoke did not use the release subpath')
  requireCondition(Array.isArray(productionSmoke.cookieRewrites)
    && productionSmoke.cookieRewrites.some(entry => entry.backendPath === `/${productionSmoke.database}`
      && entry.deployedPath === `/sao/${productionSmoke.database}`),
  'Fixture production smoke did not verify the deployment cookie-path rewrite')
  for (const method of ['common.server.version', 'common.db.login', 'model.res.user.get_preferences']) {
    requireCondition((productionSmoke.rpcCalls ?? []).some(call => call.method === method),
      `Fixture production smoke did not execute ${method}`)
  }
}

for (const [evidence, title, idBase] of [
  ['artifact-report.json', 'production artifact contents', 'deployment/artifact'],
  ['package-report.json', 'deployment package manifest', 'deployment/package'],
  ['smoke-report.json', 'production subpath browser smoke', 'deployment/smoke'],
]) {
  requireCatalog('deployment', evidence, 'Deployment check')
  const reportPath = path.join(args['deployment-dir'], evidence)
  if (!existsSync(reportPath)) {
    fail(`Deployment report is missing: ${evidence}`)
    continue
  }
  const report = readJson(reportPath)
  requireCurrentSource(report.source, `Deployment ${evidence}`)
  if (report.status !== 'passed') fail(`Deployment check did not pass: ${evidence}`)
  const id = uniqueId(idBase, usedExpectedIds)
  expectedRows.push({ id, family: 'deployment', requirement: 'passed', evidence, title })
  addMatrix({ id, family: 'deployment', evidence, title, status: report.status === 'passed' ? 'passed' : 'failed', projects: 'production' })
}

const packageManifestPath = path.join(args['deployment-dir'], 'package-report.json')
if (existsSync(packageManifestPath)) {
  const packageManifest = readJson(packageManifestPath)
  requireCondition(packageManifest.reproducible === true, 'Deployment package manifest did not verify a byte-identical repeat build')
}

if (release) {
  const releasePath = path.join(repoDir, 'docs/RELEASE.md')
  if (!existsSync(releasePath)) {
    fail('Release mode requires docs/RELEASE.md')
  } else {
    const releaseDocument = readFileSync(releasePath, 'utf8')
    const pinnedRevision = readFileSync(`${rigDir}/tryton-revision`, 'utf8').trim()
    for (const [needle, label] of [
      [pinnedRevision, 'the pinned Tryton backend revision'],
      ['sao-vue-dist.tar.gz', 'the reproducible distribution package name'],
      ['sha256sum -c', 'SHA-256 verification instructions'],
      ['proxy_cookie_path', 'subpath cookie rewriting instructions'],
      ['## Rollback', 'rollback instructions'],
    ]) {
      if (!releaseDocument.includes(needle)) fail(`Release documentation does not contain ${label}`)
    }
  }
  const incompleteFiles = []
  function scanSource(directory) {
    for (const entry of readdirSync(directory)) {
      const target = path.join(directory, entry)
      if (statSync(target).isDirectory()) scanSource(target)
      else if (/\.(ts|vue)$/.test(entry) && readFileSync(target, 'utf8').includes('not available yet')) incompleteFiles.push(path.relative(repoDir, target))
    }
  }
  scanSource(path.join(repoDir, 'packages/client/src'))
  requireCondition(incompleteFiles.length === 0, `Release mode found incomplete-feature gating in: ${incompleteFiles.join(', ')}`)
}

const expectedByKey = new Map(expectedRows.map(row => [keyFor(row.family, row.evidence), row]))
for (const row of catalogRows) {
  const expected = expectedByKey.get(keyFor(row.family, row.evidence))
  if (!expected) {
    fail(`Catalog entry has no executed evidence: ${row.id} (${row.evidence})`)
    continue
  }
  for (const column of ['id', 'family', 'requirement', 'evidence', 'title']) {
    if (row[column] !== expected[column]) fail(`Catalog entry drifted for ${expected.evidence}: ${column} is "${row[column]}" expected "${expected[column]}"`)
  }
}

const output = path.resolve(args.output)
mkdirSync(path.dirname(output), { recursive: true })
writeFileSync(output, `${JSON.stringify({
  check: 'parity-matrix',
  release,
  status: failures.length ? 'failed' : 'passed',
  source: currentSource,
  scenarios: matrixRows.length,
  catalogedScenarios: catalogRows.length,
  unitTests: unitRows.length,
  browserScenarios: browserGroups.size,
  browserProjects: projects,
  oracleCases: mappings.length,
  fixtureSuites: fixtureSuites.length,
  deploymentChecks: 3,
  failures,
  rows: matrixRows,
  finishedAt: new Date().toISOString(),
}, null, 2)}\n`)
writeFileSync(output.replace(/\.json$/, '.tsv'), `id\tfamily\tstatus\tprojects\tevidence\n${matrixRows.map(row => [row.id, row.family, row.status, row.projects, row.evidence].join('\t')).join('\n')}\n`)

if (failures.length) {
  console.error(`Parity matrix failed with ${failures.length} error(s):`)
  for (const failure of failures) console.error(`- ${failure}`)
  process.exitCode = 1
} else {
  console.log(`Parity matrix passed: ${matrixRows.length}/${matrixRows.length} scenario IDs verified across ${projects.join(', ')}, oracle, fixtures and deployment.`)
}
