import { defineConfig } from '@playwright/test'

const server = 'http://127.0.0.1:4173'
const matrix = [
  { name: 'chromium', use: { browserName: 'chromium' as const } },
  { name: 'firefox', use: { browserName: 'firefox' as const } },
  { name: 'webkit', use: { browserName: 'webkit' as const } },
]
const requested = process.env.SAO_BROWSER_PROJECTS?.split(',').map(name => name.trim()).filter(Boolean)
const projects = requested?.length
  ? matrix.filter(project => requested.includes(project.name))
  : matrix

if (!projects.length) throw new Error('SAO_BROWSER_PROJECTS did not select a browser project')

export default defineConfig({
  testDir: './packages/client/tests/browser',
  testMatch: '**/*.pw.ts',
  reporter: [
    ['list'],
    ['json', { outputFile: '.artifacts/parity/playwright-results.json' }],
  ],
  use: { baseURL: server },
  projects,
  webServer: {
    command: 'pnpm run dev --host 127.0.0.1 --port 4173 --strictPort',
    url: server,
  },
})
