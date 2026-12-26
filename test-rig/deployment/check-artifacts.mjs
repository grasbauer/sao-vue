import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { argv } from 'node:process'
import { fileURLToPath } from 'node:url'

function option(name, fallback) {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : fallback
}

function fail(message) {
  throw new Error(message)
}

function normalizeBase(value) {
  if (!value || value === '/') return '/'
  const withLeading = value.startsWith('/') ? value : `/${value}`
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`
}

function hash(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function filesUnder(root) {
  const result = []
  const visit = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) visit(file)
      else if (entry.isFile()) result.push(file)
    }
  }
  visit(root)
  return result.sort()
}

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const dist = path.resolve(option('--dist', 'dist'))
const base = normalizeBase(option('--base', '/'))
const reportPath = option('--report')

if (!existsSync(dist)) fail(`Distribution directory does not exist: ${dist}`)
const indexPath = path.join(dist, 'index.html')
if (!existsSync(indexPath)) fail(`Missing entry document: ${indexPath}`)
const index = readFileSync(indexPath, 'utf8')
if (index.includes('%BASE_URL%')) fail('index.html still contains an unresolved %BASE_URL% placeholder')

const references = [...index.matchAll(/(?:src|href)=["']([^"']+)["']/g)].map(([, value]) => value)
if (!references.length) fail('index.html has no asset references')
const missing = []
const localReferences = []
for (const reference of references) {
  if (/^(?:[a-z]+:)?\/\//i.test(reference) || reference.startsWith('data:') || reference.startsWith('#')) continue
  const pathname = decodeURIComponent(reference.split(/[?#]/, 1)[0])
  if (!pathname) continue
  if (base !== '/' && pathname.startsWith('/') && !pathname.startsWith(base)) {
    fail(`Root-relative asset escapes deployment base ${base}: ${reference}`)
  }
  const relative = base !== '/' && pathname.startsWith(base)
    ? pathname.slice(base.length)
    : pathname.startsWith('/') ? pathname.slice(1) : pathname
  const target = path.resolve(dist, relative)
  if (!target.startsWith(`${dist}${path.sep}`)) fail(`Asset escapes the distribution: ${reference}`)
  localReferences.push(relative)
  const optionalHook = relative === 'custom.js' || relative === 'custom.css'
  if (!optionalHook && (!existsSync(target) || !statSync(target).isFile() || statSync(target).size === 0)) missing.push(reference)
}
if (missing.length) fail(`Missing or empty index assets: ${missing.join(', ')}`)

const moduleReference = references.find(reference => reference.includes('/assets/') && reference.endsWith('.js'))
if (!moduleReference) fail('index.html has no module bundle reference')
const modulePathname = moduleReference.split(/[?#]/, 1)[0]
const moduleRelative = base !== '/' && modulePathname.startsWith(base)
  ? modulePathname.slice(base.length)
  : modulePathname.replace(/^\//, '')
const moduleFile = path.resolve(dist, moduleRelative)
const scriptFiles = [...new Set([
  moduleFile,
  ...readdirSync(path.join(dist, 'assets'))
    .filter(file => file.endsWith('.js'))
    .map(file => path.join(dist, 'assets', file)),
])]
const bundles = scriptFiles.map(file => readFileSync(file, 'utf8'))
for (const family of ['images', 'sounds']) {
  if (!bundles.some(bundle => bundle.includes(`${base}${family}/`))) {
    fail(`Runtime ${family} URLs are not built for deployment base ${base}`)
  }
}

const publicRoot = path.join(repo, 'packages/client/public')
const publicFiles = filesUnder(publicRoot)
const wrongCopies = []
for (const source of publicFiles) {
  const relative = path.relative(publicRoot, source)
  const target = path.join(dist, relative)
  if (!existsSync(target) || hash(target) !== hash(source)) wrongCopies.push(relative)
}
if (wrongCopies.length) fail(`Public assets missing or changed in dist: ${wrongCopies.join(', ')}`)

const locales = readdirSync(path.join(repo, 'locale'))
  .filter(file => file.endsWith('.po'))
  .map(file => file.slice(0, -3))
const assets = readdirSync(path.join(dist, 'assets')).filter(file => file.endsWith('.js'))
const missingLocales = locales.filter(code => !assets.some(file => file.startsWith(`${code}-`)))
if (missingLocales.length) fail(`Missing locale chunks: ${missingLocales.join(', ')}`)

const allFiles = filesUnder(dist)
const report = {
  check: 'deployment-artifacts',
  status: 'passed',
  base,
  fileCount: allFiles.length,
  byteCount: allFiles.reduce((total, file) => total + statSync(file).size, 0),
  entryAssets: localReferences,
  localeChunks: locales.length,
  publicFiles: publicFiles.length,
  moduleSha256: hash(moduleFile),
  finishedAt: new Date().toISOString(),
}
if (reportPath) {
  mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true })
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
}
console.log(`Deployment artifacts verified for base ${base}: ${report.fileCount} files, ${report.localeChunks} locale chunks, ${report.publicFiles} public assets.`)
