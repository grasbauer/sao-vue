import { expect, test } from '@playwright/test'
import type { Locator } from '@playwright/test'

test('modal choice dialogs resolve their choices and restore focus to the opener', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html')
  const choice = page.locator('[data-action="open-choice"]')
  await choice.focus()
  await choice.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Save the modified record?')
  await dialog.getByRole('button', { name: 'No' }).click()
  await expect(page.getByTestId('event-log')).toHaveText('choice:ko')
  await expect(choice).toBeFocused()

  await choice.click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('event-log')).toHaveText('choice:cancel')
  await expect(choice).toBeFocused()

  const ask = page.locator('[data-action="open-ask"]')
  await ask.focus()
  await ask.click()
  const answer = page.getByLabel('What is the code?')
  await expect(answer).toBeFocused()
  await answer.fill('ABC')
  await page.getByRole('button', { name: 'OK' }).click()
  await expect(page.getByTestId('event-log')).toHaveText('ask:ABC')
  await expect(ask).toBeFocused()

  await ask.click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('event-log')).toHaveText('ask:rejected')
  await expect(ask).toBeFocused()
})

test('confirmation dialog aligns its message and separates primary from quiet cancel', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html')
  await page.locator('[data-action="open-choice"]').click()
  const dialog = page.getByRole('dialog', { name: 'Confirmation' })
  await expect(dialog.locator('kbd')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeHidden()
  await expect(dialog.getByRole('alert').locator('p')).toHaveCSS('text-align', 'start')
  const primary = dialog.getByRole('button', { name: 'Yes' })
  await expect(primary).toHaveCSS('background-color', 'rgb(24, 24, 27)')
  await expect(primary).toHaveCSS('color', 'rgb(255, 255, 255)')
  await primary.hover()
  await primary.evaluate(button => Promise.all(button.getAnimations().map(animation => animation.finished)))
  await expect(primary).toHaveCSS('color', 'rgb(255, 255, 255)')
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  await expect(cancel).toHaveCSS('text-decoration-line', 'none')
  await expect(cancel).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
})

async function expectMobileSheet(dialog: Locator) {
  const box = (await dialog.boundingBox())!
  expect(box.width).toBe(390)
  expect(box.height).toBeCloseTo(844 * 0.92, 0)
  expect(box.y + box.height).toBe(844)
  const close = dialog.getByRole('button', { name: 'Close dialog' })
  expect((await close.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await expect(close).toHaveText('×')
}

async function expectOnlyBodyScrolls(dialog: Locator) {
  const header = dialog.getByRole('heading', { level: 2 })
  const footer = dialog.getByRole('button', { name: 'Cancel' })
  const before = await Promise.all([header.boundingBox(), footer.boundingBox()])
  const body = dialog.locator('.sao-dialog-sheet__body')
  expect(await body.evaluate(element => {
    element.scrollTop = element.scrollHeight
    return element.scrollTop
  })).toBeGreaterThan(0)
  expect(await Promise.all([header.boundingBox(), footer.boundingBox()])).toEqual(before)
}

test.describe('mobile dialogs', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('filter dates share a row and both picker bounds remain editable', async ({ page }) => {
    await page.goto('/tests/browser/dialogs.html')
    const opener = page.getByRole('button', { name: 'Open Filters' })
    await opener.focus()
    await opener.tap()
    const dialog = page.getByRole('dialog', { name: 'Filters' })
    await expectMobileSheet(dialog)
    const start = dialog.getByRole('group', { name: 'Start Date' })
    const from = start.getByRole('textbox', { name: 'From', exact: true })
    const to = start.getByRole('textbox', { name: 'To', exact: true })
    const fromBox = (await from.boundingBox())!
    const toBox = (await to.boundingBox())!
    expect(fromBox.y).toBe(toBox.y)
    expect(fromBox.x + fromBox.width).toBeLessThan(toBox.x)
    for (const bound of [from, to]) await expect(bound).toBeEmpty()
    const fromPicker = start.getByLabel('Open the calendar — From')
    const pickerBox = (await fromPicker.boundingBox())!
    expect(pickerBox.y).toBe(fromBox.y)
    expect(pickerBox.x + pickerBox.width).toBe(fromBox.x + fromBox.width)
    const datetime = dialog.getByRole('group', { name: 'Created At' })
      .getByRole('textbox', { name: 'From', exact: true })
    await expect(datetime).toHaveCSS('padding-inline-end', `${pickerBox.width}px`)
    await fromPicker.fill('2026-03-01')
    await expect(from).toHaveValue('2026-03-01')
    await expect(to).toHaveValue('2026-03-01')
    await to.fill('2026-03-31')
    await dialog.getByRole('button', { name: 'Find' }).tap()
    const result = page.getByTestId('event-log')
    await expect(result).toHaveText('"Start Date": 2026-03-01..2026-03-31')
    await expect(opener).toBeFocused()
    await opener.tap()
    await dialog.getByRole('button', { name: 'Cancel' }).tap()
    await expect(dialog).toBeHidden()
    await expect(result).toHaveText('"Start Date": 2026-03-01..2026-03-31')
  })

  test('preferences keep the name visible and tabs in one scrollable strip', async ({ page }) => {
    await page.goto('/tests/browser/dialogs.html')
    const opener = page.getByRole('button', { name: 'Open Preferences' })
    await opener.focus()
    await opener.tap()
    const dialog = page.getByRole('dialog', { name: 'Preferences' })
    await expectMobileSheet(dialog)
    const name = dialog.getByRole('textbox', { name: 'Name' })
    await expect(name).toHaveValue('Demo User')
    await expect(dialog.locator('label', { hasText: 'Name' })).toBeInViewport({ ratio: 1 })
    await expectOnlyBodyScrolls(dialog)
    await name.scrollIntoViewIfNeeded()
    const tabs = dialog.getByRole('tablist')
    const coordinates = await tabs.getByRole('tab').evaluateAll(elements =>
      elements.map(element => element.getBoundingClientRect().top))
    expect(new Set(coordinates).size).toBe(1)
    expect(await tabs.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
    const last = tabs.getByRole('tab', { name: 'Advanced Settings' })
    await tabs.getByRole('tab').first().press('End')
    await expect(last).toBeFocused()
    await expect(last).toHaveAttribute('aria-selected', 'true')
    expect(await tabs.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
    await name.fill('')
    await dialog.getByRole('button', { name: 'OK' }).tap()
    await expect(dialog.getByRole('alert').filter({ hasText: 'Invalid record' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Close dialog' }).tap()
    await expect(dialog).toBeHidden()
    await expect(opener).toBeFocused()
  })

  test('confirmation and message sheets keep actions available and close with a tap', async ({ page }) => {
    await page.goto('/tests/browser/dialogs.html')
    const choice = page.getByRole('button', { name: 'Open Choice' })
    await choice.focus()
    await choice.tap()
    const confirmation = page.getByRole('dialog', { name: 'Confirmation' })
    await expectMobileSheet(confirmation)
    await expect(confirmation.locator('kbd')).toBeHidden()
    await confirmation.getByRole('button', { name: 'Close dialog' }).tap()
    const result = page.getByTestId('event-log')
    await expect(result).toHaveText('choice:cancel')
    await expect(choice).toBeFocused()

    const message = page.getByRole('button', { name: 'Open Message' })
    await message.focus()
    await message.tap()
    const information = page.getByRole('dialog', { name: 'Information' })
    await expectMobileSheet(information)
    await expectOnlyBodyScrolls(information)
    await information.getByRole('button', { name: 'OK' }).tap()
    await expect(result).toHaveText('message:ok')
    await expect(message).toBeFocused()

    for (const name of ['Close dialog', 'Cancel']) {
      await message.tap()
      await expect(result).toBeEmpty()
      await information.getByRole('button', { name }).tap()
      await expect(result).toHaveText('message:ok')
      await expect(message).toBeFocused()
    }

    await message.tap()
    await expect(result).toBeEmpty()
    await page.keyboard.press('Escape')
    await expect(result).toHaveText('message:ok')
  })
})

test('error dialog shows details and returns focus when closed', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html')
  const opener = page.locator('[data-action="open-error"]')
  await opener.focus()
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Application Error' })
  await expect(dialog).toContainText('fixture failure')
  await dialog.getByText('Details').click()
  expect((await dialog.locator('pre').textContent())?.length ?? 0).toBeGreaterThan(20)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByTestId('event-log')).toHaveText('error:closed')
  await expect(opener).toBeFocused()
})

test('form dialog aligns its headline and fits desktop and narrow viewports', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/dialogs.html')
  await page.locator('[data-action="open-save"]').click()
  const dialog = page.getByRole('dialog', { name: 'Order' })
  const breadcrumb = dialog.getByText('SO-2026-0418 › Order')
  const heading = dialog.getByRole('heading', { name: 'Order' })
  const input = dialog.locator('input[name="name"]')
  const textStart = (locator: Locator) => locator.evaluate(element => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return range.getBoundingClientRect().x
  })

  await expect(input).toBeVisible()
  const left = (await input.boundingBox())!.x
  expect(await textStart(breadcrumb)).toBeCloseTo(left, 0)
  expect(await textStart(heading)).toBeCloseTo(left, 0)
  expect((await dialog.boundingBox())!.width).toBe(640)

  await page.setViewportSize({ width: 390, height: 844 })
  expect((await dialog.boundingBox())!.width).toBe(358)
})

test('dense form dialog keeps controls and required captions inside the grid', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/tests/browser/dialogs.html?denseForm=1')
  await page.locator('[data-action="open-save"]').click()
  const dialog = page.getByRole('dialog', { name: 'Order' })
  const body = dialog.locator('.sao-window-form__body')
  const translate = body.getByRole('button', { name: 'Translate' })
  const refund = body.locator('.tab-pane [data-field-name="reference"] button')
  const percentage = body.locator('input[name="percentage"]:visible')
  const suffix = body.getByText('%', { exact: true })
  const lastToolbarButton = body.locator('.form-to-many__toolbar button').last()

  await expect(translate).toBeVisible()
  const right = (await body.boundingBox())!.x + (await body.boundingBox())!.width
  expect(await body.evaluate(el => el.scrollWidth)).toBe(await body.evaluate(el => el.clientWidth))
  for (const control of [translate, refund, percentage, suffix, lastToolbarButton]) {
    await expect(control).toBeVisible()
    const box = (await control.boundingBox())!
    expect(box.x + box.width).toBeLessThan(right)
  }
  expect((await percentage.boundingBox())!.width).toBeGreaterThan(40)

  const caption = body.locator('label.required').filter({ hasText: /^Percentage:$/ })
  expect(await caption.evaluate(label => {
    const lineHeight = parseFloat(getComputedStyle(label).lineHeight)
    const marker = getComputedStyle(label, '::after').content
    return { oneLine: label.getBoundingClientRect().height < 2 * lineHeight, marker }
  })).toEqual({ oneLine: true, marker: '"\u00a0*"' })
})

test('form dialog saves edits, reports success, and restores focus', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html')
  const opener = page.locator('[data-action="open-save"]')
  await opener.focus()
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Order' })
  await expect(dialog).toBeVisible()
  await dialog.locator('input[name="name"]').fill('Changed order')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('event-log')).toHaveText('form:true')
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
  const writes = await page.evaluate(() => (window as unknown as { rpcRequests: { method: string; params?: unknown[] }[] })
    .rpcRequests.filter(request => request.method.endsWith('.write')).map(request => request.params))
  expect(writes).toEqual([[[42], { name: 'Changed order' }]])
})

test('form dialog discards edits without writing and restores focus', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html')
  const opener = page.locator('[data-action="open-discard"]')
  await opener.focus()
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Order' })
  await dialog.locator('input[name="name"]').fill('Discard me')
  await dialog.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page.getByTestId('event-log')).toHaveText('form:false')
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
  const writes = await page.evaluate(() => (window as unknown as { rpcRequests: { method: string }[] })
    .rpcRequests.filter(request => request.method.endsWith('.write')))
  expect(writes).toEqual([])
})

test('validation failure keeps the form open, shows the message, and focuses the invalid field', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html')
  await page.locator('[data-action="open-save"]').click()
  const dialog = page.getByRole('dialog', { name: 'Order' })
  const name = dialog.locator('input[name="name"]')
  await name.fill('')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.sao-infobar')).toContainText('"Name" is required.')
  await expect(name).toBeFocused()
  await expect(page.getByTestId('event-log')).toHaveText('')
})

test('save failure is shown in the form infobar and the dialog stays open', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html?failSave=1')
  await page.locator('[data-action="open-save"]').click()
  const dialog = page.getByRole('dialog', { name: 'Order' })
  await dialog.locator('input[name="name"]').fill('Changed order')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.sao-infobar')).toContainText('database unavailable')
  await expect(page.getByTestId('event-log')).toHaveText('')
})

test('record search filters, returns the selected modal choice, and restores focus', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html')
  const opener = page.locator('[data-action="open-search"]')
  await opener.focus()
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Search Record' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('row', { name: 'Alpha' })).toBeVisible()
  await expect(dialog.getByRole('row', { name: 'Beta' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByRole('row', { name: 'Beta' })).toBeVisible()
  await dialog.getByRole('row', { name: 'Beta' }).click()
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(page.getByTestId('event-log')).toHaveText('search:[[2,"Beta"]]')
  await expect(opener).toBeFocused()

  await opener.click()
  const searchAgain = page.getByRole('dialog', { name: 'Search Record' })
  await searchAgain.getByRole('searchbox', { name: 'Search' }).fill('beta')
  await searchAgain.getByRole('button', { name: 'Find' }).click()
  await expect(searchAgain.getByRole('row', { name: 'Beta' })).toBeVisible()
  await expect(searchAgain.getByRole('row', { name: 'Alpha' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('event-log')).toHaveText('search:[]')
  await expect(opener).toBeFocused()
})


test('search dialog aligns its headline with the content and pages below the results', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html')
  await page.locator('[data-action="open-search"]').click()
  const dialog = page.getByRole('dialog', { name: 'Search Record' })
  await expect(dialog.getByRole('row', { name: 'Alpha' })).toBeVisible()
  const textStart = (selector: string) => dialog.locator(selector).first().evaluate(element => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return range.getBoundingClientRect().x
  })
  const left = (await dialog.getByRole('searchbox', { name: 'Search' }).boundingBox())!.x
  expect(await textStart('h2')).toBeCloseTo(left, 0)
  expect(await textStart('th')).toBeCloseTo(left, 0)
  expect(await textStart('td')).toBeCloseTo(left, 0)

  const toolbar = dialog.locator('.sao-window-search__toolbar')
  await expect(toolbar.getByRole('button')).toHaveText(['Find'])
  const table = (await dialog.getByRole('table').boundingBox())!
  const next = (await dialog.getByRole('button', { name: 'Next' }).boundingBox())!
  expect(next.y).toBeGreaterThanOrEqual(table.y + table.height)
  await expect(dialog.getByRole('status')).toHaveText('1–1 of 2')
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByRole('status')).toHaveText('2–2 of 2')

  await dialog.getByRole('searchbox', { name: 'Search' }).fill('missing')
  await dialog.getByRole('button', { name: 'Find' }).click()
  await expect(dialog.getByRole('button', { name: 'Next' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Previous' })).toHaveCount(0)
})


test('an opening search failure stays visible and can be retried', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html?failSearch=1')
  const opener = page.locator('[data-action="open-search"]')
  await opener.focus()
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Search Record' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('alert')).toContainText('search unavailable')
  await dialog.getByRole('button', { name: 'Find' }).click()
  await expect(dialog.getByRole('row', { name: 'Alpha' })).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})


test('search paging applies text edited since the last search', async ({ page }) => {
  await page.goto('/tests/browser/dialogs.html')
  await page.locator('[data-action="open-search"]').click()
  const dialog = page.getByRole('dialog', { name: 'Search Record' })
  await expect(dialog.getByRole('row', { name: 'Alpha' })).toBeVisible()
  await dialog.getByRole('searchbox', { name: 'Search' }).fill('missing')
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByText('No records found')).toBeVisible()
  await expect(dialog.getByRole('row', { name: 'Beta' })).toHaveCount(0)
})
