import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readlinkSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Keep this digest format in sync with source_state.py for the standalone fixture.
export function sourceState(repoRoot) {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim()
  const list = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  const files = list.split('\0').filter(Boolean).sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
  const hash = createHash('sha256')
  for (const relative of files) {
    // The catalog is regenerated from completed evidence and verified as matrix input.
    if (relative === 'test-rig/parity/scenarios.tsv') continue
    const filename = path.join(repoRoot, relative)
    let data
    let mode
    try {
      const stat = lstatSync(filename)
      data = stat.isSymbolicLink() ? readlinkSync(filename) : readFileSync(filename)
      mode = String(stat.mode & 0o111)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      data = Buffer.alloc(0)
      mode = 'missing'
    }
    hash.update(relative)
    hash.update('\0')
    hash.update(data)
    hash.update('\0')
    hash.update(mode)
    hash.update('\0')
  }
  return { revision, treeSha256: hash.digest('hex') }
}

export function repoRootFrom(importMetaUrl) {
  return fileURLToPath(new URL('../..', importMetaUrl))
}

