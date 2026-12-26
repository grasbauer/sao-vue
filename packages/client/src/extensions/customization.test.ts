// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { customizationHooks, prioritizeCustomStyle } from './customization'

describe('customization compatibility hooks', () => {
  it('keeps the upstream optional custom script and style hooks in index.html', () => {
    const html = readFileSync(existsSync('index.html') ? 'index.html' : 'packages/client/index.html', 'utf8')
    expect(html).toContain('theme="default"')
    expect(html).toContain('src="%BASE_URL%custom.js"')
    expect(html).toContain('href="%BASE_URL%custom.css"')
    expect(html).toContain('media="screen"')
    expect(html).toContain('Sorry sao does not work without JavaScript enabled.')
    expect(html).toContain("navigator.userAgent.indexOf('iPhone')")
    expect(html.indexOf('custom.js')).toBeGreaterThan(html.indexOf('/src/main.ts'))
    expect(html.indexOf('custom.css')).toBeGreaterThan(html.indexOf('custom.js'))
  })

  it('moves the custom stylesheet after application styles so legacy overrides win', () => {
    document.head.innerHTML = `
      <link data-sao-custom-style rel="stylesheet" href="/custom.css">
      <style id="app-style">body { margin: 0; }</style>
    `
    const style = prioritizeCustomStyle(document)
    expect(style).not.toBeNull()
    expect(document.head.lastElementChild).toBe(style)
    expect(customizationHooks(document).style).toBe(style)
  })
})
