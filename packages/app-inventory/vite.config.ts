import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { po } from 'gettext-parser'
import { defineConfig, loadEnv } from 'vite'

const root = fileURLToPath(new URL('../..', import.meta.url))

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, '')
  const database = env.VITE_TRYTON_DATABASE || `demo${env.VITE_TRYTON_SERIES || '8.2'}`
  const proxyTarget = env.VITE_TRYTON_PROXY_TARGET || `https://${database}.tryton.org`
  return {
    envDir: root,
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
    server: {
      proxy: {
        [`/${database}`]: {
          target: proxyTarget,
          changeOrigin: true,
          bypass(req) {
            const origin = req.headers.origin
            if (!origin) return
            try {
              if (new URL(origin).host !== req.headers.host) return false
            } catch {
              return false
            }
          },
          configure(proxy) {
            proxy.on('proxyReq', proxyReq => {
              proxyReq.setHeader('origin', new URL(proxyTarget).origin)
            })
          },
        },
      },
    },
  }
})
