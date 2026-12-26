import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { po } from 'gettext-parser'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  envDir: fileURLToPath(new URL('../..', import.meta.url)),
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
