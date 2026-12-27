import { expect, test } from '@playwright/test'

async function openDeepLink(page: import('@playwright/test').Page, path: string) {
  await page.evaluate(value => { window.location.hash = value }, `#demo/${path}`)
}

test('deep links open canonical tabs and browser history restores them', async ({ page }) => {
  await page.goto('/tests/browser/workspace.html#demo/model/party.party/7')
  await expect(page.getByRole('tab', { name: 'party.party' })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/#demo\/model\/party\.party\/7$/)
  await expect(page).toHaveTitle('party.party - Tryton')

  await openDeepLink(page, 'model/product.product')
  await expect(page.getByRole('tab', { name: 'product.product' })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/#demo\/model\/product\.product$/)

  await page.goBack()
  await expect(page.getByRole('tab', { name: 'party.party' })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveTitle('party.party - Tryton')
  await page.goForward()
  await expect(page.getByRole('tab', { name: 'product.product' })).toHaveAttribute('aria-selected', 'true')
})

test('tabs can be reordered by dragging and shortcuts run commands and close tabs', async ({ page }) => {
  await page.goto('/tests/browser/workspace.html')
  await openDeepLink(page, 'model/party.party')
  await expect(page.getByRole('tab', { name: 'party.party' })).toHaveCount(1)
  await openDeepLink(page, 'model/product.product')
  await expect(page.getByRole('tab', { name: 'product.product' })).toHaveCount(1)
  await openDeepLink(page, 'model/sale.sale')
  await expect(page.getByRole('tab', { name: 'sale.sale' })).toHaveCount(1)

  const party = page.getByRole('tab', { name: 'party.party' })
  await party.dragTo(page.getByRole('tab', { name: 'sale.sale' }))
  await expect(page.locator(".sao-workspace-tabs [role='tab'] > span:first-child")).toHaveText(['product.product', 'sale.sale', 'party.party'])

  await party.click()
  await page.keyboard.press('Control+s')
  await expect(page.getByTestId('event-log')).toHaveText('save:party.party')
  await page.keyboard.press('Alt+w')
  await expect(page.getByRole('tab', { name: 'party.party' })).toHaveCount(0)
})

test('resource badges and the attachment menu list, link and download attachments', async ({ page }) => {
  await page.goto('/tests/browser/workspace.html?dirty=1')
  const attachments = page.locator("details[data-menu='attachments']")
  await expect(attachments.locator('output')).toHaveText('4')
  await expect(page.locator('button#note', { hasText: '1/+' })).toBeVisible()

  await attachments.locator('summary').click()
  await expect(attachments.getByRole('menuitem', { name: 'contract.pdf' })).toBeVisible()
  await expect(attachments.getByRole('menuitem', { name: 'documentation' }))
    .toHaveAttribute('href', 'https://example.test/doc')

  const downloadPromise = page.waitForEvent('download')
  await attachments.getByRole('menuitem', { name: 'contract.pdf' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('contract.pdf')
})

test('the title menu remains actionable outside a short scrolling panel', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 500 })
  await page.goto('/tests/browser/workspace.html?dirty=1')
  await page.locator('.sao-record-toolbar > details > summary').click()
  const action = page.getByRole('menuitem', { name: 'Search', exact: true })
  await expect(action).toBeVisible()
  const hit = await action.evaluate(element => {
    const menu = element.closest('ul')!.getBoundingClientRect()
    const panel = document.querySelector(".sao-workspace-tabs section[role='tabpanel']")!.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    return {
      menuExtendsPanel: menu.bottom > panel.bottom,
      target: document.elementFromPoint(x, y)?.closest('[role="menuitem"]') === element,
      bottom: menu.bottom,
      viewport: window.innerHeight,
    }
  })
  expect(hit).toMatchObject({ menuExtendsPanel: true, target: true })
  expect(hit.bottom).toBeLessThanOrEqual(hit.viewport)
})

test('unsaved close offers cancel and discard through the modal dialog', async ({ page }) => {
  await page.goto('/tests/browser/workspace.html?dirty=1')
  const tab = page.getByRole('tab', { name: 'Dirty' })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await page.locator(".sao-workspace-tabs [role='tab'] + button").click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('This record has been modified')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(tab).toHaveCount(1)

  await page.locator(".sao-workspace-tabs [role='tab'] + button").click()
  await dialog.getByRole('button', { name: 'No' }).click()
  await expect(tab).toHaveCount(0)
  await expect(page.getByText('No workspace tab')).toBeVisible()
})

test('the tab context menu closes groups of tabs and dismisses with Escape or an outside click', async ({ page }) => {
  await page.goto('/tests/browser/workspace.html')
  for (const model of ['party.party', 'product.product', 'sale.sale', 'stock.move']) {
    await openDeepLink(page, `model/${model}`)
    await expect(page.getByRole('tab', { name: model })).toHaveCount(1)
  }
  const names = page.locator(".sao-workspace-tabs [role='tab'] > span:first-child")
  const menu = page.getByRole('menu', { name: 'product.product' })
  const product = page.getByRole('tab', { name: 'product.product' })

  await product.click({ button: 'right' })
  await expect(menu.getByRole('menuitem')).toHaveText(['Close', 'Close others', 'Close to the right', 'Close all'])
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(product).toBeFocused()

  await product.click({ button: 'right' })
  await page.getByText('Panel stock.move').click()
  await expect(menu).toHaveCount(0)
  await expect(names).toHaveCount(4)

  await product.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Close to the right' }).click()
  await expect(names).toHaveText(['party.party', 'product.product'])

  await product.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Close others' }).click()
  await expect(names).toHaveText(['product.product'])
  await expect(product).toHaveAttribute('aria-selected', 'true')
})

test('closing all tabs from the context menu keeps a modified tab when cancelled', async ({ page }) => {
  await page.goto('/tests/browser/workspace.html?dirty=1')
  const tab = page.getByRole('tab', { name: 'Dirty' })
  await expect(tab).toContainText('Unsaved changes')
  await tab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close all' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('This record has been modified')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(tab).toHaveCount(1)

  await tab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close all' }).click()
  await dialog.getByRole('button', { name: 'No' }).click()
  await expect(tab).toHaveCount(0)
})

test('the unsaved marker stays visible when a long tab title is truncated', async ({ page }) => {
  await page.goto('/tests/browser/workspace.html?dirty=1')
  await page.addScriptTag({ type: 'module', content: "import '/src/shell/theme.css'" })
  const tab = page.getByRole('tab', { name: 'Dirty' })
  await expect(tab).toContainText('Unsaved changes')
  await page.evaluate(() => {
    const { workspace } = (window as unknown as {
      workspaceFixture: { workspace: { tabs: { setName(name: string): void }[] } }
    }).workspaceFixture
    workspace.tabs[0].setName(`Dirty ${'very long record title '.repeat(8)}`)
  })
  const marker = tab.locator('[data-modified] > [aria-hidden]')
  const visible = () => marker.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return rect.width > 0 && element.parentElement!.contains(hit)
  })
  const truncated = () => tab.locator('span').first()
    .evaluate(element => element.scrollWidth > element.clientWidth)
  const close = page.locator(".sao-workspace-tabs [role='tab'] + button").first()
  const closeActionable = () => close.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return rect.width > 0 && hit === element
  })

  await expect.poll(truncated).toBe(true)
  expect(await visible()).toBe(true)

  for (const model of ['party.party', 'product.product', 'sale.sale', 'purchase.purchase', 'stock.move']) {
    await openDeepLink(page, `model/${model}`)
  }
  for (const width of [1280, 800]) {
    await page.setViewportSize({ width, height: 720 })
    await marker.scrollIntoViewIfNeeded()
    expect(await visible(), `${width}px`).toBe(true)
    expect(await closeActionable(), `${width}px close`).toBe(true)
  }

  await tab.click()
  await page.setViewportSize({ width: 390, height: 720 })
  await expect(page.locator("[data-mobile='title'] [data-modified]:visible")).toBeVisible()
})

test('the toolbar copies the tab link and the tab picker switches tabs', async ({ page }) => {
  await page.goto('/tests/browser/workspace.html')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { document.body.dataset.copied = text } },
    })
  })
  await openDeepLink(page, 'model/party.party')
  await expect(page.getByRole('tab', { name: 'party.party' })).toHaveCount(1)
  await openDeepLink(page, 'model/product.product')
  await expect(page.getByRole('tab', { name: 'product.product' })).toHaveCount(1)

  await page.locator(".sao-workspace-tabs > header > details > summary").click()
  await page.locator(".sao-workspace-tabs > header > details").getByRole('button', { name: /party\.party/ }).click()
  await expect(page.getByRole('tab', { name: 'party.party' })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/#demo\/model\/party\.party$/)

  await page.locator('.sao-record-toolbar:visible > details > summary').click()
  await page.getByRole('menuitem', { name: 'Copy link', exact: true }).click()
  await expect(page.locator('body')).toHaveAttribute('data-copied', page.url())
})

test('workspace tabs, heading, form fields, and notebook tabs share aligned left and right edges', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/workspace.html?form=1')

  const root = page.locator('.sao-workspace-tabs')
  const rootBox = (await root.boundingBox())!
  const firstTabText = (await page.locator(".sao-workspace-tabs [role='tab'] > span:first-child").first().boundingBox())!
  const headingText = (await page.locator("[data-title='long']").first().boundingBox())!
  const fieldLabel = (await page.locator('.sao-form label.form-label').first().boundingBox())!
  const notebookTabText = (await page.locator('.sao-form .form-notebook > .nav-tabs > li:not([hidden]) > button > span').first().boundingBox())!
  const pickerButton = (await page.locator(".sao-workspace-tabs > header > details > summary").boundingBox())!
  const viewSwitch = page.locator('.sao-record-toolbar:visible button#switch_')
  const viewSwitchButton = (await viewSwitch.boundingBox())!
  const viewSwitchIcon = (await viewSwitch.locator('.sao-icon').boundingBox())!
  const totalBox = (await page.locator('.sao-form .form-item--stacked.xalign-end .input-group').boundingBox())!

  const expectedGutter = 24
  expect(Math.abs((firstTabText.x - rootBox.x) - expectedGutter)).toBeLessThanOrEqual(1)
  expect(Math.abs((headingText.x - rootBox.x) - expectedGutter)).toBeLessThanOrEqual(1)
  expect(Math.abs((fieldLabel.x - rootBox.x) - expectedGutter)).toBeLessThanOrEqual(1)
  expect(Math.abs((notebookTabText.x - rootBox.x) - expectedGutter)).toBeLessThanOrEqual(1)

  const rightEdge = ({ x, width }: { x: number; width: number }) => x + width
  const center = ({ x, width }: { x: number; width: number }) => x + width / 2
  const rail = page.locator("[role='toolbar'][aria-orientation='vertical']:visible")
  const railBox = (await rail.boundingBox())!
  const panelRightEdge = await page.locator(".sao-workspace-tabs section[role='tabpanel']:visible").evaluate(panel =>
    panel.getBoundingClientRect().left + panel.clientLeft + panel.clientWidth)
  expect(Math.abs(panelRightEdge - rightEdge(railBox))).toBeLessThanOrEqual(1)
  expect(Math.abs((railBox.x - (totalBox.x + totalBox.width)) - expectedGutter)).toBeLessThanOrEqual(1)
  const switchDivider = (await page.locator("[data-group='view']:visible").boundingBox())!
  expect(switchDivider.x).toBeCloseTo(railBox.x, 1)

  expect(Math.abs(rightEdge(pickerButton) - rightEdge(viewSwitchButton))).toBeLessThanOrEqual(1)
  for (const button of await rail.locator("[role='group'] > button").all()) {
    expect(Math.abs(rightEdge(pickerButton) - rightEdge((await button.boundingBox())!))).toBeLessThanOrEqual(1)
    expect(Math.abs(center(viewSwitchIcon) - center((await button.locator('.sao-icon').boundingBox())!))).toBeLessThanOrEqual(1)
  }

  await page.getByRole('tab', { name: 'Parteien' }).click()
  await expect(rail).toHaveCount(0)
  expect(Math.abs(rightEdge(pickerButton) - rightEdge((await viewSwitch.boundingBox())!))).toBeLessThanOrEqual(1)
})

test('desktop command row stays above scrolling forms and lists', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.goto('/tests/browser/workspace.html?form=1&long=1')
  const panel = page.locator(".sao-workspace-tabs section[role='tabpanel']:visible")
  const toolbar = panel.locator('.sao-record-toolbar')
  const rail = panel.locator("[role='toolbar'][aria-orientation='vertical']:visible")
  const titleMenu = toolbar.locator(':scope > details > summary')
  const top = (await panel.boundingBox())!.y
  await expect(rail).toBeVisible()

  await panel.evaluate(element => { element.scrollTop = 400 })
  expect(await panel.evaluate(element => element.scrollTop)).toBe(400)
  const formToolbar = (await toolbar.boundingBox())!
  expect(formToolbar.y).toBe(top)
  const commandRow = (await panel.locator(':scope > header').boundingBox())!
  expect((await rail.locator("[role='group']").boundingBox())!.y).toBe(commandRow.y + commandRow.height)
  await titleMenu.click()
  await expect(toolbar.getByRole('menuitem', { name: 'Search', exact: true })).toBeVisible()
  await titleMenu.click()

  await toolbar.locator('button#switch_').click()
  await expect(panel.getByRole('row', { name: /Record 50/ })).toBeAttached()
  await expect(rail).toHaveCount(0)
  await panel.evaluate(element => { element.scrollTop = 400 })
  expect(await panel.evaluate(element => element.scrollTop)).toBe(400)
  expect((await toolbar.boundingBox())!.y).toBe(top)
  await expect(toolbar.locator('button#switch_')).toBeInViewport()
})

test('desktop record chat scrolls independently below the command row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.goto('/tests/browser/workspace.html?form=1&long=1')
  const panel = page.locator(".sao-workspace-tabs section[role='tabpanel']:visible")
  const sidebar = panel.locator('aside')
  const chatButton = panel.locator("[role='toolbar'][aria-orientation='vertical'] button#chat")
  const messages = sidebar.locator('.chat-messages')
  const composer = sidebar.getByPlaceholder('Enter a message')

  await expect(sidebar).toHaveCount(0)
  await chatButton.click()
  await expect(messages.getByText('Chat message 60', { exact: true })).toBeInViewport()
  await expect(messages.getByText('Chat message 1', { exact: true })).not.toBeInViewport()
  expect(await messages.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await expect(composer).toBeInViewport()

  await panel.evaluate(element => { element.scrollTop = 400 })
  expect(await panel.evaluate(element => element.scrollTop)).toBe(400)
  const commandRow = (await panel.locator(':scope > header').boundingBox())!
  expect((await sidebar.boundingBox())!.y).toBe(commandRow.y + commandRow.height)
  await expect(composer).toBeInViewport()
  await messages.evaluate(element => { element.scrollTop = 0 })
  await expect(messages.getByText('Chat message 1', { exact: true })).toBeInViewport()
  expect(await panel.evaluate(element => element.scrollTop)).toBe(400)

  await chatButton.click()
  await expect(sidebar).toHaveCount(0)
})

test('the mobile command row scrolls away with the form', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 })
  await page.goto('/tests/browser/workspace.html?form=1&long=1')
  const panel = page.locator(".sao-workspace-tabs section[role='tabpanel']:visible")
  const toolbar = panel.locator('.sao-record-toolbar')
  await expect(toolbar).toBeInViewport()

  const top = (await toolbar.boundingBox())!.y
  await panel.evaluate(element => { element.scrollTop = 400 })
  expect(await panel.evaluate(element => element.scrollTop)).toBe(400)
  expect((await toolbar.boundingBox())!.y).toBe(top - 400)
  await expect(toolbar).not.toBeInViewport()
  await expect(panel.locator("[role='toolbar'][aria-orientation='vertical']")).toBeHidden()
})

test('phones merge the tab strip and record heading into one bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/tests/browser/workspace.html?form=1')
  const toolbar = page.locator('.sao-record-toolbar:visible')
  const picker = page.locator(".sao-workspace-tabs > header > details > summary")

  await expect(page.locator(".sao-workspace-tabs > header > ul[role='tablist']")).toBeHidden()
  await expect(toolbar.locator("[data-mobile='close']")).toBeHidden()
  await expect(toolbar.getByRole('button', { name: 'List' })).toBeVisible()
  await expect(toolbar.locator(':scope > details > summary')).toBeVisible()
  const bar = (await toolbar.boundingBox())!
  const count = (await picker.boundingBox())!
  const more = (await toolbar.locator(':scope > details > summary').boundingBox())!
  expect(bar.height).toBeLessThanOrEqual(53)
  expect(count.y).toBeGreaterThanOrEqual(bar.y)
  expect(count.y + count.height).toBeLessThanOrEqual(bar.y + bar.height)
  expect(more.x + more.width).toBeLessThanOrEqual(count.x)

  await picker.click()
  await page.locator(".sao-workspace-tabs > header > details").getByRole('button', { name: 'Parteien' }).click()
  await expect(toolbar.locator("[data-mobile='title']")).toContainText('Parteien')

  await page.setViewportSize({ width: 1280, height: 800 })
  for (const control of ['back', 'title', 'save']) {
    await expect(page.locator(`[data-mobile='${control}']:visible`)).toHaveCount(0)
  }
})

test('phones offer Save next to the heading only while the record is modified', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/tests/browser/workspace.html?dirty=1')
  await expect(page.locator(".sao-workspace-tabs > header > details")).toBeHidden()
  await expect(page.locator("[data-mobile='save']")).toBeVisible()
  await openDeepLink(page, 'model/party.party')
  await expect(page.locator(".sao-record-toolbar:visible [data-mobile='save']")).toHaveCount(0)
})
