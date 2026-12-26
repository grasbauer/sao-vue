import { expect, test } from '@playwright/test'

test('form grid layout, PYSON conditional states, links, and buttons work', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/form.html')

  const rootContainer = page.locator('.sao-form > .form-container')
  await expect(rootContainer).toHaveCSS('display', 'grid')

  // In draft: secret field & its nameless group are hidden
  const secretGroup = page.locator('fieldset.form-group_').first()
  await expect(secretGroup).toBeHidden()

  // Links: Invoices shows 99+ badge, empty="hide" link is hidden
  const invoicesLink = page.locator('button[name="invoices"]')
  await expect(invoicesLink).toBeVisible()
  await expect(invoicesLink.locator('.badge')).toHaveText('99+')
  await expect(page.locator('button[name="empty_moves"]')).toBeHidden()

  // Binary input groups keep every control on one horizontal line.
  const binaryParts = {
    open: page.locator('.form-binary__open'),
    filename: page.locator('.form-binary__filename'),
    size: page.locator('.form-binary__size'),
    save: page.locator('.form-binary__save'),
    clear: page.locator('.form-binary__clear'),
  }
  const boxes = Object.fromEntries(await Promise.all(
    Object.entries(binaryParts).map(async ([name, locator]) => [name, await locator.boundingBox()]),
  )) as Record<keyof typeof binaryParts, { x: number; y: number; width: number; height: number }>
  for (const box of Object.values(boxes)) expect(box).not.toBeNull()
  expect(Math.abs(boxes.filename.y - boxes.size.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(boxes.filename.height - boxes.size.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(boxes.filename.width - boxes.size.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(boxes.save.y - boxes.clear.y)).toBeLessThanOrEqual(1)
  expect(boxes.save.x).toBeLessThan(boxes.clear.x)

  await invoicesLink.click()
  await expect(page.getByTestId('event-log')).toHaveText('link:101')

  // Button click dispatches and disables until next display
  const confirmBtn = page.locator('button[name="confirm"]')
  await confirmBtn.click()
  await expect(page.getByTestId('event-log')).toHaveText('button:confirm')
  await expect(confirmBtn).toBeDisabled()

  // Switch state -> confirmed: secret group becomes visible, Name becomes required, notebook switches to Confirmed Info
  await page.locator('[data-action="confirmed"]').click()
  await expect(secretGroup).toBeVisible()
  await expect(page.locator('[data-field-name="name"]').first()).toHaveClass(/required/)
  await expect(page.getByRole('tab', { name: 'Confirmed Info' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: 'Draft Info' })).toBeHidden()

  // Switch state -> done: Code becomes readonly and Confirm button becomes disabled
  await page.locator('[data-action="done"]').click()
  await expect(page.locator('input[name="code"]').first()).toHaveAttribute('readonly', '')
  await expect(confirmBtn).toBeDisabled()
})

test('stacked totals and nested groups honor XML right alignment', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/form.html?sale-totals=1')

  const root = page.locator('.sao-form > .form-container')
  const totals = root.locator('fieldset').filter({ has: page.locator('[data-field-name="total_amount"]') })
  const note = root.getByText('Amounts in EUR', { exact: true })
  const right = (locator: typeof root) => locator.evaluate(el => el.getBoundingClientRect().right)
  const checkAlignment = async () => {
    const edge = await right(root)
    expect(Math.abs(await right(totals) - edge)).toBeLessThanOrEqual(1)
    expect(Math.abs(await right(note) - edge)).toBeLessThanOrEqual(1)
    for (const caption of ['Netto', 'Steuer', 'Gesamt']) {
      expect(Math.abs(await right(totals.getByText(caption, { exact: true })) - edge)).toBeLessThanOrEqual(1)
    }
    const values = totals.locator('.form-number__text:visible')
    await expect(values).toHaveCount(3)
    for (const value of await values.all()) {
      await expect(value).toHaveCSS('text-align', 'end')
      expect(Math.abs(await right(value) - edge)).toBeLessThanOrEqual(1)
    }
  }
  await checkAlignment()
  await page.setViewportSize({ width: 640, height: 800 })
  await checkAlignment()
})

test('stacked totals align currency suffixes flush with their captions', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/form.html?sale-totals=1&currency=1')

  const root = page.locator('.sao-form > .form-container')
  const suffixes = root.locator('.symbol-end')
  const textRight = (locator: typeof root) => locator.evaluate(el => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect().right
  })
  const checkAlignment = async () => {
    await expect(suffixes).toHaveText(['USD', 'USD', 'USD'])
    const edge = await root.evaluate(el => el.getBoundingClientRect().right)
    for (const caption of ['Netto', 'Steuer', 'Gesamt']) {
      expect(Math.abs(await textRight(root.getByText(caption, { exact: true })) - edge)).toBeLessThanOrEqual(1)
    }
    for (const suffix of await suffixes.all()) {
      expect(Math.abs(await textRight(suffix) - edge)).toBeLessThanOrEqual(1)
    }
  }
  await checkAlignment()
  await page.setViewportSize({ width: 640, height: 800 })
  await checkAlignment()
})

test('separator headings are flush with field labels', async ({ page }) => {
  await page.goto('/tests/browser/form.html?sale-totals=1')

  const root = page.locator('.sao-form > .form-container')
  const textLeft = (locator: typeof root) => locator.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect().left
  })
  for (const width of [1280, 640]) {
    await page.setViewportSize({ width, height: 800 })
    const heading = await textLeft(root.getByText('Sale #42', { exact: true }))
    const label = await textLeft(root.getByText('Status', { exact: true }))
    expect(Math.abs(heading - label)).toBeLessThanOrEqual(1)
  }
})

test('relate links are borderless while action buttons keep their border', async ({ page }) => {
  await page.goto('/tests/browser/form.html')
  await page.addScriptTag({ type: 'module', content: "import '/src/shell/theme.css'" })
  await page.locator('#app').evaluate(app => app.classList.add('sao-shell'))

  const link = page.locator('button[name="invoices"]')
  const action = page.locator('button[name="confirm"]')

  await expect(link).toHaveAccessibleName('Invoices 99+')
  const [icon, label, count] = await link.evaluate(button =>
    ['.icon', '.form-link__name', '.badge'].map(selector => {
      const { x, y, height, right } = button.querySelector(selector)!.getBoundingClientRect()
      return { x, centerY: y + height / 2, right }
    }),
  )
  expect(icon.right).toBeLessThan(label.x)
  expect(label.right).toBeLessThan(count.x)
  expect(Math.abs(icon.centerY - label.centerY)).toBeLessThanOrEqual(1)
  expect(Math.abs(count.centerY - label.centerY)).toBeLessThanOrEqual(1)

  await expect(link).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
  await expect(link).toHaveCSS('box-shadow', 'none')
  await expect(action).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
  await expect(link).toHaveCSS('border-top-width', '1px')
  await expect(action).toHaveCSS('border-top-width', '1px')

  await link.hover()
  await expect(link).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
  await expect(link).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

test('multi-line relate links share a left edge, mute zero counts and use hairline separators', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/form.html')
  await page.addScriptTag({ type: 'module', content: "import '/src/shell/theme.css'" })
  await page.locator('#app').evaluate(app => app.classList.add('sao-shell'))

  const link = page.locator('button[name="shipments"]')
  const badges = link.locator('.badge')
  await expect(badges).toHaveText(['0', '3'])
  await expect(badges.nth(0)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(badges.nth(0)).toHaveCSS('color', 'rgb(113, 113, 122)')
  await expect(badges.nth(1)).toHaveCSS('background-color', 'rgb(228, 228, 231)')
  await expect(badges.nth(1)).toHaveCSS('color', 'rgb(9, 9, 11)')

  const [icon, rows] = await link.evaluate(button => {
    const label = button.querySelector('.form-link__label')!
    const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
    const starts: number[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim() || node.parentElement?.classList.contains('badge')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      starts.push(range.getClientRects()[0].x)
    }
    return [button.querySelector('.icon')!.getBoundingClientRect().x, starts] as const
  })
  expect(rows.length).toBe(3)
  expect(rows[0]).toBeGreaterThan(icon)
  for (const x of rows.slice(1)) expect(Math.abs(x - icon)).toBeLessThanOrEqual(1)

  await expect(link.locator('..')).toHaveCSS('border-left-width', '1px')
  await expect(page.locator('button[name="invoices"]').locator('..')).toHaveCSS('border-left-width', '0px')
})

test('read-only screen hides buttons and enforces readonly inputs', async ({ page }) => {
  await page.goto('/tests/browser/form.html?readonly=1')

  await expect(page.locator('button.form-button')).toHaveCount(0)
  await expect(page.locator('input[name="name"]').first()).toHaveAttribute('readonly', '')
  await expect(page.locator('input[name="code"]').first()).toHaveAttribute('readonly', '')
})

test('readonly fields have dotted underlines and show a focus outline only for keyboard focus', async ({ page }) => {
  await page.goto('/tests/browser/form.html?readonly-style=1')

  const editable = page.locator('input[name="name"]')
  const empty = page.locator('input[name="empty_code"]')
  const filled = page.locator('input[name="code"]')
  const party = page.locator('input[name="party"]')
  const expiry = page.locator('input[name="expiry"]')
  const notes = page.locator('textarea[name="notes"]')
  const group = (control: typeof editable) => page.locator('.input-group').filter({ has: control })
  const partyGroup = group(party)

  await expect(group(editable)).toHaveCSS('border-bottom-style', 'solid')
  await expect(editable).not.toHaveCSS('caret-color', 'rgba(0, 0, 0, 0)')
  await expect(empty).toHaveValue('')
  await expect(filled).toHaveValue('ORD-042')
  await expect(party).toHaveValue('Example customer')
  await expect(partyGroup.getByRole('button', { name: 'Open the record' })).toBeVisible()
  await expect(party).toHaveCSS('border-bottom-style', 'none')
  for (const control of [group(empty), group(filled), partyGroup, group(expiry), group(notes)]) {
    await expect(control).toHaveCSS('border-bottom-style', 'dotted')
    await expect(control).toHaveCSS('border-bottom-width', '1px')
    await expect(control).toHaveCSS('border-bottom-color', 'rgb(228, 228, 231)')
  }

  for (const control of [expiry, notes, empty, filled, party]) {
    await control.click()
    await expect(control).toBeFocused()
    await expect(control).toHaveCSS('outline-style', 'none')
    await expect(control).toHaveCSS('caret-color', 'rgba(0, 0, 0, 0)')
    await expect(control).toHaveCSS('cursor', 'default')
  }

  await page.keyboard.press('Shift+Tab')
  await expect(filled).toBeFocused()
  await expect(filled).toHaveCSS('outline-style', 'solid')
  await expect(filled).toHaveCSS('outline-color', 'rgb(113, 113, 122)')
  await filled.click()
  await expect(filled).toHaveCSS('outline-style', 'none')

  await filled.selectText()
  await expect(filled).toHaveJSProperty('selectionStart', 0)
  await expect(filled).toHaveJSProperty('selectionEnd', 'ORD-042'.length)
})

test('terminal action groups have vertical breathing room without changing the grid', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/form.html?footer=1')

  const rootCells = page.locator('.sao-form > .form-container > .form-item')
  const root = page.locator('.sao-form > .form-container')
  const links = rootCells.filter({ has: page.locator('button[name="invoices"]') })
  const actions = rootCells.filter({ has: page.locator('button[name="confirm"]') })
  const divider = (locator: typeof root) => locator.evaluate(el => {
    const style = getComputedStyle(el, '::before')
    return { width: style.borderBlockStartWidth, color: style.borderBlockStartColor, row: style.gridRowStart }
  })
  await expect(links).toHaveCSS('grid-row-start', await actions.evaluate(el => getComputedStyle(el).gridRowStart))
  expect(await divider(root)).toEqual({
    width: '1px',
    color: await root.locator('.form-separator hr:visible').evaluate(el => getComputedStyle(el).borderTopColor),
    row: await links.evaluate(el => getComputedStyle(el).gridRowStart),
  })
  await expect(links).toHaveCSS('padding-block-start', '20px')
  await expect(actions).toHaveCSS('padding-block-start', '20px')
  await expect(links).toHaveCSS('padding-block-end', '16px')
  await expect(actions).toHaveCSS('padding-block-end', '16px')

  await page.setViewportSize({ width: 640, height: 800 })
  await expect(links).toHaveCSS('padding-block-start', '20px')
  await expect(links).toHaveCSS('padding-block-end', '2px')
  await expect(actions).toHaveCSS('padding-block-start', '2px')
  await expect(actions).toHaveCSS('padding-block-end', '16px')
  expect((await divider(links)).width).toBe('1px')
  expect((await divider(actions)).width).toBe('0px')

  await page.locator('[data-action="confirmed"]').click()
  await expect(links).toHaveCSS('padding-block-start', '2px')
  await expect(actions).toHaveCSS('padding-block-end', '2px')
  expect((await divider(links)).width).toBe('0px')
  await page.setViewportSize({ width: 1280, height: 800 })
  expect((await divider(root)).width).toBe('0px')
})

test('mobile form wraps relate pills and distinguishes footer actions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/tests/browser/form.html?mobile-polish=1')

  const shipments = page.getByRole('button', { name: 'Shipments 0', exact: true })
  const invoices = page.getByRole('button', { name: 'Invoices 0', exact: true })
  const returns = page.getByRole('button', { name: 'Returns 0', exact: true })
  const relateBoxes = async () => {
    const [first, second, third] = await Promise.all(
      [shipments, invoices, returns].map(pill => pill.boundingBox()),
    )
    if (!first || !second || !third) throw new Error('Expected three visible relate pills')
    return { first, second, third }
  }

  await expect(returns).toBeVisible()
  await expect(page.locator('button[name="empty_moves"]')).toBeHidden()
  await expect(shipments).toHaveCSS('flex-direction', 'row')
  await expect(shipments).toHaveCSS('border-top-left-radius', '999px')
  const roomy = await relateBoxes()
  expect(roomy.second.x).toBeGreaterThan(roomy.first.x)
  expect(roomy.third.x).toBeGreaterThan(roomy.second.x)
  expect(roomy.third.y).toBe(roomy.first.y)

  await page.setViewportSize({ width: 290, height: 844 })
  const narrow = await relateBoxes()
  expect(narrow.second.y).toBe(narrow.first.y)
  expect(narrow.third.y).toBeGreaterThan(narrow.first.y)
  expect(narrow.third.x).toBe(narrow.first.x)

  const date = page.locator('.form-date .input-group')
  const editable = page.locator('.form-char .input-group').filter({ has: page.getByLabel('Reference', { exact: true }) })
  const readonly = page.locator('.form-char .input-group').filter({ has: page.getByLabel('Number', { exact: true }) })
  await expect(date.getByRole('button', { name: 'Open the calendar' })).toBeVisible()
  await expect(date).toHaveCSS('border-bottom-color', await editable.evaluate(el => getComputedStyle(el).borderBottomColor))
  await page.getByLabel('Sale Date', { exact: true }).focus()
  await expect(date).toHaveCSS('border-bottom-width', '1px')
  await expect(date).toHaveCSS('border-bottom-style', 'solid')
  await expect(date).toHaveCSS('box-shadow', 'none')
  await expect(readonly).toHaveCSS('border-bottom-width', '1px')
  await expect(readonly).toHaveCSS('border-bottom-style', 'dotted')

  const cancel = page.getByRole('button', { name: 'Cancel', exact: true })
  const quote = page.getByRole('button', { name: 'Quote', exact: true })
  await expect(cancel).toBeEnabled()
  await expect(cancel).toHaveCSS('color', 'rgb(113, 113, 122)')
  await expect(cancel).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
  await expect(quote).toHaveCSS('color', 'rgb(9, 9, 11)')
  await expect(quote).toHaveCSS('border-top-color', 'rgb(228, 228, 231)')
})

test('keyboard tab navigation, expander toggle, cursor focus, and invalid-field reveal', async ({ page }) => {
  await page.goto('/tests/browser/form.html')

  // Focus cursor attribute -> input[name="code"]
  await page.locator('[data-action="focus-cursor"]').click()
  await expect(page.locator('input[name="code"]').first()).toBeFocused()

  // Notebook keyboard navigation: Draft Info -> ArrowRight -> Advanced (skipping hidden Confirmed Info)
  const draftTab = page.getByRole('tab', { name: 'Draft Info' })
  const advancedTab = page.getByRole('tab', { name: 'Advanced' })
  await draftTab.focus()
  await page.keyboard.press('ArrowRight')
  await expect(advancedTab).toHaveAttribute('aria-selected', 'true')
  await expect(advancedTab).toBeFocused()

  // Expander starts collapsed and toggles on click
  const expanderBtn = page.locator('.panel-toggle')
  await expect(expanderBtn).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('input[name="deep_code"]')).toBeHidden()
  await expanderBtn.click()
  await expect(expanderBtn).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('input[name="deep_code"]')).toBeVisible()
  // Collapse it back and switch back to Draft Info
  await expanderBtn.click()
  await expect(expanderBtn).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Home')
  await draftTab.click()
  await expect(draftTab).toHaveAttribute('aria-selected', 'true')

  // Validate & Focus must switch notebook to Advanced, expand the expander, and focus invalid deep_code!
  await page.locator('[data-action="validate-focus"]').click()
  await expect(advancedTab).toHaveAttribute('aria-selected', 'true')
  await expect(expanderBtn).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('input[name="deep_code"]')).toBeFocused()
})
