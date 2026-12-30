/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { expect, test } from '@playwright/test'

test('CSV import expands fields, reorders, auto-detects, imports and reports bad headers', async ({ page }) => {
  await page.goto('/tests/browser/csv.html')
  await page.getByRole('button', { name: 'Open import' }).click()
  const dialog = page.getByRole('dialog', { name: 'CSV Import: Record' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('input[type=file]')).toBeFocused()
  await dialog.getByText('CSV Parameters').click()
  const parameterLayout = await dialog.locator('.sao-csv-parameters .sao-dialog-field').first().evaluate(label => {
    const text = label.querySelector('span')!.getBoundingClientRect()
    const input = label.querySelector('input')!.getBoundingClientRect()
    return { textMiddle: text.top + text.height / 2, inputMiddle: input.top + input.height / 2, inputStart: input.left, textEnd: text.right }
  })
  expect(Math.abs(parameterLayout.textMiddle - parameterLayout.inputMiddle)).toBeLessThan(5)
  expect(parameterLayout.inputStart).toBeGreaterThanOrEqual(parameterLayout.textEnd)

  await dialog.getByText('Name', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await dialog.locator('.sao-csv-field-list li > div', { hasText: 'Lines' }).first().getByRole('button', { name: 'Expand' }).click()
  await expect(dialog.getByText('Line Name')).toBeVisible()
  await dialog.getByText('Line Name').click()
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog.locator('.sao-csv-selected-list li')).toHaveText([/Name/, /Lines\/Line Name/])

  await page.dragAndDrop(
    '.sao-csv-selected-list li:nth-child(2)',
    '.sao-csv-selected-list li:nth-child(1)',
  )
  await expect(dialog.locator('.sao-csv-selected-list li')).toHaveText([/Lines\/Line Name/, /Name/])
  await dialog.locator('.sao-csv-selected-list li').first().focus()
  await page.keyboard.press('Delete')
  await expect(dialog.locator('.sao-csv-selected-list li')).toHaveText([/Name/])
  await dialog.getByText('Line Name').click()
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog.locator('.sao-csv-selected-list li')).toHaveText([/Name/, /Lines\/Line Name/])
  await dialog.locator('.sao-csv-selected-list li').nth(0).focus()
  await page.keyboard.press('Space')
  await expect(dialog.locator('.sao-csv-selected-list li').nth(0)).toHaveAttribute('data-selected', 'true')
  await expect(dialog.getByRole('button', { name: 'Remove' })).toBeEnabled()
  await dialog.locator('.sao-csv-selected-list li').nth(0).click()
  await dialog.locator('.sao-csv-selected-list li').nth(1).click({ modifiers: ['Control'] })
  await expect(dialog.locator(".sao-csv-selected-list li[data-selected='true']")).toHaveCount(2)
  await page.keyboard.press('Delete')
  await expect(dialog.locator('.sao-csv-selected-list li')).toHaveCount(0)

  await dialog.locator('input[type=file]').setInputFiles({
    name: 'import.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Name\nAlpha\nBeta\n'),
  })
  await dialog.getByRole('button', { name: 'Auto-Detect' }).click()
  await expect(dialog.locator('.sao-csv-selected-list li')).toHaveText([/Name/])
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(dialog).toBeHidden()

  const importCall = await page.evaluate(() => {
    const requests = (window as unknown as { __csvRequests: { method: string, params?: unknown[] }[] }).__csvRequests
    return requests.find(request => request.method.endsWith('.import_data'))
  })
  expect(importCall?.params?.[0]).toEqual(['name'])
  expect(importCall?.params?.[1]).toEqual([['Alpha'], ['Beta']])

  await page.getByRole('button', { name: 'Open import' }).click()
  const invalidDialog = page.getByRole('dialog', { name: 'CSV Import: Record' })
  await invalidDialog.locator('input[type=file]').setInputFiles({
    name: 'bad.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Unknown\nvalue\n'),
  })
  await invalidDialog.getByRole('button', { name: 'Auto-Detect' }).click()
  await expect(invalidDialog.getByRole('alert')).toContainText('Unknown column header "Unknown"')
  await invalidDialog.locator('input[type=file]').setInputFiles({
    name: 'good.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Name\nvalue\n'),
  })
  await invalidDialog.getByRole('button', { name: 'Auto-Detect' }).click()
  await expect(invalidDialog.getByRole('alert')).toHaveCount(0)
})

test('CSV export selects templates, exports files and manages predefined templates', async ({ page }) => {
  await page.goto('/tests/browser/csv.html')
  await page.getByRole('button', { name: 'Open export' }).click()
  const dialog = page.getByRole('dialog', { name: 'CSV Export: Record' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Lines export' })).toBeFocused()
  await expect(dialog.locator('.sao-csv-selected-list li')).toHaveText([/Name/, /State/])

  const templateButton = dialog.getByRole('button', { name: 'Lines export' })
  await templateButton.click()
  await expect(dialog.locator('.sao-csv-selected-list li')).toHaveText([/Lines\/Line Name/])
  await templateButton.click()
  await expect(templateButton).not.toHaveAttribute('data-selected', 'true')
  await templateButton.click()
  await dialog.getByRole('button', { name: 'Save As...' }).click()
  const downloads = await page.evaluate(() => (window as unknown as { __csvDownloads: [string, string][] }).__csvDownloads)
  expect(downloads[0]?.[1]).toBe('Record.csv')
  expect(downloads[0]?.[0]).toBe('Lines/Line Name\r\nAlpha')

  await dialog.locator('.sao-dialog-actions').getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Open export' }).click()
  const newDialog = page.getByRole('dialog', { name: 'CSV Export: Record' })
  await newDialog.getByRole('button', { name: 'Save Export' }).click()
  await expect(page.locator('#rpc-output')).toContainText('What is the name of this export?|export')
  const created = await page.evaluate(() => {
    const templates = (window as unknown as { __csvTemplates: { id: number, name: string }[] }).__csvTemplates
    return templates.find(template => template.name === 'Fixture export')
  })
  expect(created?.id).toBeGreaterThanOrEqual(91)

  await newDialog.getByRole('button', { name: 'Delete Export' }).click()
  const remains = await page.evaluate(() => {
    const templates = (window as unknown as { __csvTemplates: { name: string }[] }).__csvTemplates
    return templates.some(template => template.name === 'Fixture export')
  })
  expect(remains).toBe(false)
})
