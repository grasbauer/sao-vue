import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.pw.ts',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  outputDir: 'test-results/e2e',
  workers: 1,
  use: {
    actionTimeout: 15_000,
    baseURL: process.env.SAO_E2E_URL,
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
})
