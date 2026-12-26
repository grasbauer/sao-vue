import { expect, test } from '@playwright/test'

test('desktop shows menu and workspace side by side, with Sao assets and keyboard focus', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/shell.html')
  const menu = page.getByRole('navigation', { name: 'Menu' })
  await expect(menu.getByRole('img', { name: 'Tryton' })).toBeVisible()
  await expect(page.locator('.sao-navbar')).toHaveCount(0)
  await expect(menu.locator('.sao-user-menu__company')).toHaveCount(0)
  const workspace = page.getByRole('main')
  const menuToggle = menu.getByRole('button', { name: 'Collapse sidebar' })
  const search = menu.getByRole('searchbox', { name: 'Global search' })
  await expect(menuToggle).toHaveAttribute('aria-expanded', 'true')
  expect((await menu.boundingBox())!.x).toBeLessThan((await workspace.boundingBox())!.x)
  expect((await workspace.boundingBox())!.y).toBe(0)
  await page.keyboard.press('Tab')
  await expect(search).toBeFocused()
  await expect(search).toHaveCSS('outline-style', 'solid')
  await search.press('Escape')
  const railSearch = menu.getByRole('button', { name: 'Global search' })
  await menuToggle.click()
  await expect(railSearch).toBeVisible()
  await expect(search).toBeHidden()
  await page.keyboard.press('Control+k')
  await expect(search).toBeFocused()
  await menuToggle.click()
  await railSearch.click()
  await expect(search).toBeFocused()
  await search.press('Escape')
  await page.keyboard.press('Control+F1')
  await expect(page.getByRole('link', { name: 'Records' })).toHaveCSS('position', 'relative')
  const icon = page.getByRole('img', { name: 'Forward' })
  await expect(icon).toHaveJSProperty('complete', true)
  expect(await icon.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  for (const sound of ['success', 'danger']) {
    const response = await request.get(`/sounds/${sound}.wav`)
    expect(response.ok()).toBe(true)
    expect((await response.body()).toString('ascii', 8, 12)).toBe('WAVE')
  }
})

test('desktop Persian reverses inline layout and uses first-strong direction for search input', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/shell.html?lang=fa_IR')
  const shell = page.locator('.sao-shell')
  const menu = page.getByRole('navigation')
  const workspace = page.getByRole('main')
  await expect(shell).toHaveAttribute('lang', 'fa')
  await expect(shell).toHaveCSS('direction', 'rtl')
  expect((await menu.boundingBox())!.x).toBeGreaterThan((await workspace.boundingBox())!.x)
  await expect(page.getByRole('img', { name: 'Forward' })).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)')
  const search = page.getByRole('searchbox', { name: 'جستجوی سراسری' })
  await search.fill('ثبت')
  await expect(search).toHaveCSS('direction', 'rtl')
  await search.fill('ABC-123')
  await expect(search).toHaveCSS('direction', 'ltr')
  await search.press('Enter')
  await expect(page.locator('output')).toHaveText('ABC-123')
})

test('compact search and menu stay keyboard-accessible without viewport overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.goto('/tests/browser/shell.html')
  const menu = page.getByRole('navigation', { includeHidden: true })
  const workspace = page.getByRole('main', { includeHidden: true })
  const menuToggle = page.getByRole('button', { name: 'Menu' })
  const search = page.getByRole('searchbox', { includeHidden: true })

  await expect(menuToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(menu).toBeHidden()
  await expect(workspace).toBeVisible()
  const workspaceBounds = await workspace.boundingBox()
  await expect(search).toBeHidden()
  await menuToggle.press('Enter')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('button', { name: 'Show this help' })).toBeVisible()
  await expect(menu).toHaveCSS('position', 'absolute')
  await expect(workspace).toBeVisible()
  expect(await workspace.boundingBox()).toEqual(workspaceBounds)
  await menu.getByRole('button', { name: 'Close menu' }).press('Enter')
  await expect(menu).toBeHidden()
  await expect(menuToggle).toBeFocused()
  await page.keyboard.press('Control+k')
  await expect(search).toBeFocused()
  await expect(search).toBeVisible()
  await search.press('Escape')
  await expect(search).toBeHidden()
  const searchToggle = page.getByRole('button', { name: 'Global search' })
  await expect(searchToggle).toBeFocused()

  await page.keyboard.press('F1')
  const help = page.getByRole('dialog', { name: 'Help' })
  await expect(help).toBeVisible()
  await expect(help.getByRole('button', { name: 'Close' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(help).toBeHidden()
  await expect(searchToggle).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('the shipped app applies the loaded catalog locale to the document root', async ({ browser }) => {
  const page = await browser.newPage({ locale: 'fa-IR' })
  try {
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('lang', 'fa')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByRole('heading', { name: 'Sao Vue' })).toBeVisible()
  } finally {
    await page.close()
  }
})

test('the shipped app declares English LTR when an RTL browser locale has no catalog', async ({ browser }) => {
  const page = await browser.newPage({ locale: 'he-IL' })
  try {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Show this help' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  } finally {
    await page.close()
  }
})

test('the phone drawer covers the header and closes from its backdrop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/tests/browser/shell.html')
  const menu = page.getByRole('navigation', { includeHidden: true })
  const toggle = page.getByRole('button', { name: 'Menu' })
  expect((await page.locator('.sao-navbar').boundingBox())!.height).toBeLessThanOrEqual(53)
  await expect(page.locator('.sao-navbar__search-hint')).toBeHidden()

  await toggle.click()
  await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused()
  for (let press = 0; press < 12; press++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.sao-navbar, .sao-workspace')))).toBe(false)
  }

  const bounds = (await menu.boundingBox())!
  expect(bounds.y).toBe(0)
  expect(bounds.height).toBe(844)

  await page.locator('.sao-menu-scrim').click({ position: { x: 370, y: 20 } })
  await expect(menu).toBeHidden()
  await expect(toggle).toBeFocused()
})
