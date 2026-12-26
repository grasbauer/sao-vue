import { expect, test } from '@playwright/test'

declare global {
  interface Window {
    fixture: {
      sanitizeHtml(input: string): string
      body(): unknown
      commit(): Promise<void>
    }
  }
}

test('unchanged upstream HTML sanitizer fixtures pass', async ({ page }) => {
  await page.goto('/tests/browser/richtext.html')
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
  const output = await page.evaluate(cases => cases.map(([input]) => window.fixture.sanitizeHtml(input)), examples)
  expect(output).toEqual(examples.map(([, expected]) => expected))
})

test('rich text renders sanitized markup, edits, pastes HTML, and commits sanitized normalized output', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
  await page.goto('/tests/browser/richtext.html')

  const editor = page.locator('.form-richtext__editor')
  await expect(editor).toHaveAttribute('contenteditable', 'true')
  await expect(editor.locator('b')).toHaveText('Hello')
  await expect(editor.locator('script')).toHaveCount(0)
  await expect(editor).toContainText('Intro')
  expect(await page.evaluate(() => 'fixtureScript' in window)).toBe(false)

  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('Edited')
  await page.evaluate(() => window.fixture.commit())
  await expect.poll(async () => {
    const body = await page.evaluate(() => window.fixture.body())
    return typeof body === 'string' && body.includes('Edited') && !body.includes('script') && !body.includes('Hello')
  }).toBe(true)

  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
  await page.evaluate(async () => {
    const html = '<div><u>Pasted</u><script>window.fixturePastedScript = true</script></div><p>tail</p>'
    const item = new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob(['Pasted tail'], { type: 'text/plain' }),
    })
    await navigator.clipboard.write([item])
  })
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+v')
  await expect(editor.locator('u')).toHaveText('Pasted')
  await page.evaluate(() => window.fixture.commit())
  await expect.poll(async () => {
    const body = await page.evaluate(() => window.fixture.body())
    return typeof body === 'string' && body.includes('<u>Pasted</u>') && body.includes('tail') && !body.includes('script')
  }).toBe(true)
  expect(await page.evaluate(() => 'fixturePastedScript' in window)).toBe(false)
})

test('rich text toolbar edits markup and HTML widget renders the server resource link', async ({ page }) => {
  await page.goto('/tests/browser/richtext.html')

  const editor = page.locator('.form-richtext__editor')
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('Plain')
  await page.keyboard.press('Control+a')
  await page.getByRole('button', { name: 'Italic' }).click()
  await page.evaluate(() => window.fixture.commit())
  await expect.poll(async () => {
    const body = await page.evaluate(() => window.fixture.body())
    return typeof body === 'string' && body.includes('<i>') && body.includes('Plain')
  }).toBe(true)

  await editor.click()
  await page.keyboard.press('Control+a')
  await page.locator('summary', { hasText: 'Font' }).click()
  await page.getByRole('menuitem', { name: 'Monospace' }).click()
  await page.evaluate(() => window.fixture.commit())
  await expect.poll(() => page.evaluate(() => window.fixture.body())).toContain('<font face="monospace">')

  const link = page.locator('a.form-html__link')
  await expect(link).toHaveText('Open HTML')
  await expect(link).toHaveAttribute('href', 'fixture/r/base/html/test.doc/42/body?language=en&title=Tryton')
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noreferrer noopener')
})


test('font menu does not format another rich text field selection', async ({ page }) => {
  await page.goto('/tests/browser/richtext.html?multi=1')

  const first = page.locator('.form-richtext__editor').first()
  const second = page.locator('.form-richtext__editor').nth(1)
  await first.click()
  await page.keyboard.press('Control+a')
  const secondToolbar = page.locator('.form-richtext').nth(1)
  await secondToolbar.locator('summary', { hasText: 'Font' }).click()
  await secondToolbar.getByRole('menuitem', { name: 'Monospace' }).click()

  await expect(first.locator('font')).toHaveCount(0)
  await expect(second.locator('font')).toHaveCount(0)

  await second.click()
  await page.keyboard.press('Control+a')
  await secondToolbar.locator('summary', { hasText: 'Font' }).click()
  await secondToolbar.getByRole('menuitem', { name: 'Monospace' }).click()
  await expect(second.locator('font[face="monospace"]')).toHaveCount(1)
  await expect(first.locator('font')).toHaveCount(0)
})

test('readonly rich text and HTML widgets disable editing and hide the render link', async ({ page }) => {
  await page.goto('/tests/browser/richtext.html?readonly=1')

  await expect(page.locator('.form-richtext__editor')).toHaveAttribute('contenteditable', 'false')
  await expect(page.locator('.form-richtext__toolbar button').first()).toBeDisabled()
  await expect(page.locator('a.form-html__link')).toBeHidden()

  const editor = page.locator('.form-richtext__editor')
  await editor.focus()
  await expect(editor).toBeFocused()
  await expect(editor).toHaveCSS('outline-style', 'solid')
  await editor.getByText('Hello').click()
  await expect(editor).toHaveCSS('outline-style', 'none')
  await expect(editor).toHaveCSS('caret-color', 'rgba(0, 0, 0, 0)')
  await expect(editor).toHaveCSS('cursor', 'default')
})
