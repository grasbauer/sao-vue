import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { po } from 'gettext-parser'
import { defineConfig } from 'vitest/config'

// TRYTON_BACKEND proxies RPC, avatars and the database routes to a Tryton
// server during development, e.g. TRYTON_BACKEND=https://demo8.2.tryton.org
const backend = process.env.TRYTON_BACKEND?.replace(/\/$/, '')
const database = process.env.TRYTON_DATABASE ?? 'demo8.2'

export default defineConfig({
  envDir: fileURLToPath(new URL('../..', import.meta.url)),
  server: backend === undefined ? {} : {
    proxy: Object.fromEntries(
      ['/rpc/', '/avatar/', `/${database}/`]
        .map(path => [path, {
          target: backend,
          changeOrigin: true,
          // The server validates Origin against Host (CSRF), so it must be
          // rewritten to the backend origin like changeOrigin rewrites Host.
          headers: { Origin: backend },
        }]),
    ),
  },
  resolve: {
    alias: {
      // Moment's ESM build and its locale modules must share one module instance.
      moment: fileURLToPath(new URL('./node_modules/moment/dist/moment.js', import.meta.url)),
    },
  },
  optimizeDeps: {
    exclude: ['moment'],
  },
  ssr: {
    noExternal: ['papaparse'],
  },
  plugins: [
    vue(),
    {
      name: 'sao-po-catalogs',
      async load(id) {
        if (!id.endsWith('.po')) return
        this.addWatchFile(id)
        const { translations } = po.parse(await readFile(id))
        const entries = Object.values(translations)
          .flatMap(Object.values)
          .filter(({ msgid, msgstr }) => msgid && msgstr.some(Boolean))
          .map(({ msgctxt, msgid, msgstr }) => [
            msgctxt ? `${msgctxt}\x04${msgid}` : msgid,
            msgstr,
          ])
        return `export default JSON.parse(${JSON.stringify(JSON.stringify(Object.fromEntries(entries)))})`
      },
    },
  ],
})
