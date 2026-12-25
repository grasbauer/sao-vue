import { readFileSync } from 'node:fs'

export function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index]
    if (!key?.startsWith('--')) throw new Error(`Unexpected argument: ${key ?? ''}`)
    args[key.slice(2)] = argv[index + 1]
  }
  return args
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function slugify(value) {
  const slug = value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
  return slug || 'unnamed'
}

export function uniqueId(base, used) {
  let id = base
  let suffix = 2
  while (used.has(id)) id = `${base}-${suffix++}`
  used.add(id)
  return id
}

export function relativeVitestFile(name, repoRoot) {
  const normalized = name.replaceAll('\\', '/')
  if (repoRoot) {
    const root = `${repoRoot.replaceAll('\\', '/').replace(/\/$/, '')}/`
    if (normalized.startsWith(root)) return normalized.slice(root.length)
  }
  const source = normalized.lastIndexOf('/src/')
  if (source >= 0) return normalized.slice(source + 1)
  const rig = normalized.lastIndexOf('/test-rig/')
  if (rig >= 0) return normalized.slice(rig + 1)
  return normalized
}

export function collectVitest(report, repoRoot) {
  const rows = []
  for (const file of report.testResults ?? []) {
    for (const assertion of file.assertionResults ?? []) {
      rows.push({
        file: relativeVitestFile(file.name ?? '', repoRoot),
        title: assertion.fullName || assertion.title,
        status: assertion.status,
        suiteStatus: file.status,
      })
    }
  }
  return rows.sort((left, right) => compareText(`${left.file}#${left.title}`, `${right.file}#${right.title}`))
}

export function collectPlaywright(report) {
  const rows = []
  function visit(suite, file = suite.file) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        rows.push({
          file: spec.file || file,
          title: spec.title,
          project: test.projectName || test.projectId,
          status: test.status,
          results: test.results ?? [],
        })
      }
    }
    for (const child of suite.suites ?? []) visit(child, file)
  }
  for (const suite of report.suites ?? []) visit(suite)
  return rows.sort((left, right) => compareText(`${left.file}#${left.title}#${left.project}`, `${right.file}#${right.title}#${right.project}`))
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

export function readTsv(path) {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean)
  const header = lines.shift()?.split('\t') ?? []
  return lines.map(line => Object.fromEntries(line.split('\t').map((value, index) => [header[index], value])))
}

export function oracleMappings(rigDir) {
  const files = [
    'core-value-ports.tsv',
    'domain-inversion-ports.tsv',
    'domain-parser-ports.tsv',
    'html-sanitizer-ports.tsv',
    'pyson-ports.tsv',
    'rpc-ports.tsv',
  ]
  return files.flatMap(file => readTsv(`${rigDir}/oracle/${file}`).map(row => ({ ...row, portFile: file })))
}

export function unitScenario(file, title) {
  return `unit/${slugify(file.replace(/\.test\.ts$/, ''))}/${slugify(title)}`
}

export function browserScenario(file, title) {
  return `browser/${slugify(file.replace(/\.pw\.ts$/, ''))}/${slugify(title)}`
}

export function oracleScenario(line, name) {
  return `oracle/${line}-${slugify(name)}`
}
