import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// TRYTON_BACKEND proxies the database routes to a Tryton server during
// development, e.g. TRYTON_BACKEND=https://demo8.2.tryton.org
const backend = process.env.TRYTON_BACKEND?.replace(/\/$/, '')
const database = process.env.TRYTON_DATABASE
  ?? process.env.VITE_TRYTON_DATABASE
  ?? `demo${process.env.VITE_TRYTON_SERIES ?? '8.2'}`

export default defineConfig({
  envDir: fileURLToPath(new URL('../..', import.meta.url)),
  plugins: [vue()],
  server: backend === undefined ? {} : {
    proxy: {
      [`/${database}/`]: {
        target: backend,
        changeOrigin: true,
        // The server validates Origin against Host (CSRF), so it must be
        // rewritten to the backend origin like changeOrigin rewrites Host.
        headers: { Origin: backend },
      },
    },
  },
})
