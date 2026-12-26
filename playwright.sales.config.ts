import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: 'sales.pw.ts',
  outputDir: '.artifacts/fixture/sales-results',
  reporter: 'list',
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env.SAO_E2E_URL,
    viewport: { width: 1400, height: 900 },
    trace: 'retain-on-failure',
  },
})
