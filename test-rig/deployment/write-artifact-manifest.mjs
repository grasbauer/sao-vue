import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { argv } from 'node:process'
import { execFileSync } from 'node:child_process'

function option(name) {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

const packagePath = path.resolve(option('--package') ?? '')
const repeatPackagePath = option('--repeat-package') ? path.resolve(option('--repeat-package')) : undefined
const reportPath = path.resolve(option('--report') ?? '')
const base = option('--base') ?? '/'
if (!packagePath || !reportPath) throw new Error('Usage: write-artifact-manifest.mjs --package FILE --report FILE [--repeat-package FILE] [--base PATH]')
const stat = statSync(packagePath)
if (!stat.isFile() || stat.size === 0) throw new Error(`Missing or empty deployment package: ${packagePath}`)
function digest(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}
let repeat
if (repeatPackagePath) {
  const repeatStat = statSync(repeatPackagePath)
  if (!repeatStat.isFile() || repeatStat.size === 0) throw new Error(`Missing or empty repeat deployment package: ${repeatPackagePath}`)
  repeat = {
    package: path.basename(repeatPackagePath),
    byteCount: repeatStat.size,
    sha256: digest(repeatPackagePath),
  }
}
let revision = 'unknown'
try {
  revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
} catch {
  // The artifact is still valid outside a git checkout.
}
const sha256 = digest(packagePath)
if (repeat && (repeat.byteCount !== stat.size || repeat.sha256 !== sha256)) {
  throw new Error(`Deployment package is not reproducible: ${sha256} != ${repeat.sha256}`)
}
const report = {
  check: 'deployment-package',
  status: 'passed',
  base,
  revision,
  package: path.basename(packagePath),
  byteCount: stat.size,
  sha256,
  reproducible: Boolean(repeat),
  repeat,
  finishedAt: new Date().toISOString(),
}
mkdirSync(path.dirname(reportPath), { recursive: true })
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
console.log(`Deployment package verified: ${report.package} ${report.byteCount} bytes sha256 ${report.sha256}`)
