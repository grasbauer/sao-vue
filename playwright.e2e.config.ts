import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.pw.ts',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  outputDir: 'test-results/e2e',
  use: { actionTimeout: 15_000, trace: 'retain-on-failure' },
})
