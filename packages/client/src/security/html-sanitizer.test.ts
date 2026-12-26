// @vitest-environment jsdom

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { sanitizeHtml } from './html-sanitizer'

if (HTMLIFrameElement.prototype.sandbox === undefined) {
  let sandbox = ''
  Object.defineProperty(HTMLIFrameElement.prototype, 'sandbox', {
    configurable: true,
    get: () => sandbox,
    set: value => { sandbox = String(value) },
  })
}

const completed: string[] = []
function port(name: string, run: () => void) {
  test(name, () => {
    run()
    completed.push(name)
  })
}

function repoRoot() {
  let directory = process.cwd()
  while (!existsSync(path.join(directory, 'test-rig/oracle'))) {
    const parent = path.dirname(directory)
    if (parent === directory) throw new Error('Could not locate test-rig/oracle')
    directory = parent
  }
  return directory
}

afterAll(() => {
  const manifest = (file: string) => readFileSync(path.join(repoRoot(), 'test-rig/oracle', file), 'utf8').trim().split('\n').slice(1)
  const upstream = new Set(manifest('upstream-cases.tsv'))
  const mapping = manifest('html-sanitizer-ports.tsv').map(row => row.split('\t'))
  expect(mapping).toHaveLength(1)
  for (const [line, name] of mapping) {
    expect(upstream.has(`${line}\t${name}`), name).toBe(true)
  }
  expect(completed.sort()).toEqual(mapping.map(([, , id]) => id).sort())
})

port('HTML Sanitization', () => {
  const examples = [
    ['Test', 'Test'],
    ['<b>Test</b>', '<b>Test</b>'],
    ['<div><b>Test</b></div>', '<div><b>Test</b></div>'],
    ["<script>window.alert('insecure')</script>", ''],
    ["<b><script>window.alert('insecure')</script>Test</b>", '<b>Test</b>'],
    ['<div align="left">Test</div>', '<div align="left">Test</div>'],
    ['<font href="test" size="1">Test</font>', '<font size="1">Test</font>'],
    ['<p>Test</p>', 'Test'],
  ]
  for (const [input, output] of examples) {
    expect(sanitizeHtml(input), `sanitizeHtml(${input})`).toBe(output)
  }
})
