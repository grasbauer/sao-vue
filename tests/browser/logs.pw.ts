import { expect, test } from '@playwright/test'

test('logs dialog shows record metadata and the server-defined log entries table', async ({ page }) => {
  await page.goto('/tests/browser/logs.html')
  const opener = page.locator('[data-action="open-logs"]')
  await opener.focus()
  await opener.click()

  const dialog = page.getByRole('dialog', { name: 'Logs (Angela Martin)' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Modell:')).toHaveValue('party.party')
  await expect(dialog.getByLabel('ID:', { exact: true })).toHaveValue('42')
  await expect(dialog.getByLabel('Erstellt von:')).toHaveValue('admin')
  await expect(dialog.getByLabel('Erstellt am:')).toHaveValue('06.10.2026 08:15:20')
  await expect(dialog.getByLabel('Zuletzt verändert von:')).toHaveValue('admin')
  await expect(dialog.getByLabel('Zuletzt verändert am:')).toHaveValue('06.10.2026 08:15:23')

  const table = dialog.locator('table.tree')
  await expect(table).toBeVisible()
  await expect(table.locator('thead')).not.toContainText('Ressource')
  await expect(table.locator('thead')).toContainText('Datum')
  await expect(table.locator('thead')).toContainText('Stunde')
  await expect(table.locator('thead')).toContainText('Benutzer')
  await expect(table.locator('thead')).toContainText('Ereignis')
  await expect(table.locator('thead')).toContainText('Aktion')
  const row = table.getByRole('row').nth(1)
  await expect(row).toContainText('06.10.2026')
  await expect(row).toContainText('08:15:23')
  await expect(row).toContainText('admin')
  await expect(row).toContainText('Geändert')
  await expect(row).toContainText('Payment term sale, Payment term purchase')

  const position = dialog.locator('.sao-record-position')
  const switchButton = dialog.getByRole('button', { name: 'Ansicht wechseln' })
  await expect(position).toHaveText(/^\s*_\s*\/1$/)
  await expect(switchButton).toBeDisabled()
  await row.click()
  await expect(position).toHaveText(/^\s*1\/1$/)
  await expect(switchButton).toBeEnabled()

  const searches = await page.evaluate(() => (window as unknown as {
    rpcRequests: { method: string; params?: unknown[] }[]
  }).rpcRequests.filter(request => request.method === 'model.ir.model.log.search').map(request => request.params?.[0]))
  expect(searches).toEqual([[['resource', '=', 'party.party,42']]])

  await dialog.getByRole('button', { name: 'Schließen' }).click()
  await expect(page.getByTestId('event-log')).toHaveText('closed')
  await expect(opener).toBeFocused()
})
