import { expect, test } from '@playwright/test'

test('posts internal messages and renders them after the offline refresh', async ({ page }) => {
  await page.goto('/tests/browser/chat.html')
  await expect(page.getByText('Initial message')).toBeVisible()

  await page.getByPlaceholder('Enter a message').fill('Browser internal message')
  await page.getByLabel('Make this an internal message').check()
  await page.getByRole('button', { name: 'Submit the message' }).click()

  const content = page.locator('.chat-content-internal', { hasText: 'Browser internal message' })
  await expect(content).toBeVisible()
  await expect(page.getByPlaceholder('Enter a message')).toHaveValue('')
  await expect(page.getByLabel('Make this an internal message')).not.toBeChecked()
})

test('searches, subscribes and unsubscribes email followers', async ({ page }) => {
  await page.goto('/tests/browser/chat.html')
  const search = page.getByPlaceholder('Add a follower')
  await search.fill('external@example.org')
  await page.getByRole('listbox').getByText('external@example.org').click()
  expect(await page.evaluate(() => (window as unknown as {
    chatFixture: { calls: string[] }
  }).chatFixture.calls)).toContain('model.ir.chat.channel.subscribe_email')

  const toggle = page.getByTitle('Show followers')
  await toggle.click()
  await expect(page.locator('.chat-follower', { hasText: 'external@example.org' })).toBeVisible()
  await page.locator('.chat-follower', { hasText: 'external@example.org' }).getByTitle('Unsubscribe').click()
  await toggle.click()
  await toggle.click()
  await expect(page.locator('.chat-follower', { hasText: 'external@example.org' })).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as {
    chatFixture: { calls: string[] }
  }).chatFixture.calls)).toContain('model.ir.chat.channel.unsubscribe_email')
})

test('toggles the current user subscription from the follower menu', async ({ page }) => {
  await page.goto('/tests/browser/chat.html')
  await page.getByTitle('Show followers').click()
  await page.getByRole('button', { name: 'Unsubscribe' }).first().click()
  await expect(page.getByRole('button', { name: 'Subscribe' })).toBeVisible()
  await page.getByRole('button', { name: 'Subscribe' }).click()
  await expect(page.getByRole('button', { name: 'Unsubscribe' }).first()).toBeVisible()
})

test('listening bus channels refresh posted messages only after notification', async ({ page }) => {
  await page.goto('/tests/browser/chat.html?listening=1')
  await page.getByPlaceholder('Enter a message').fill('Bus message')
  await page.getByRole('button', { name: 'Submit the message' }).click()
  await expect(page.getByText('Bus message')).toHaveCount(0)

  await page.evaluate(() => (window as unknown as { chatFixture: { notify(): void } }).chatFixture.notify())
  await expect(page.getByText('Bus message')).toBeVisible()
})
