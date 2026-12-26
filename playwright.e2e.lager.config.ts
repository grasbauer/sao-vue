import { defineConfig } from '@playwright/test'

const port = process.env.LAGER_WEB_PORT ?? '14173'
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: 'lager.pw.ts',
  outputDir: '.artifacts/e2e-lager/playwright',
  reporter: 'list',
  workers: 1,
  timeout: 90_000,
  use: { baseURL, browserName: 'chromium', trace: 'retain-on-failure', actionTimeout: 10_000 },
  webServer: {
    command: `pnpm --dir packages/client exec vite --config ../../test-rig/e2e/lager/vite.config.ts --host 127.0.0.1 --port ${port} --strictPort`,
    env: { VITE_TRYTON_SERIES: '8.2' },
    url: baseURL,
  },
})
