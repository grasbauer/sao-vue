import { defineConfig, mergeConfig } from 'vite'
import type { ViteDevServer } from 'vite'
import appConfig from '../../../packages/client/vite.config.ts'

const target = `http://127.0.0.1:${process.env.LAGER_TRYTON_PORT ?? '18080'}`

export default defineConfig(mergeConfig(appConfig, {
  plugins: [{
    name: 'lager-customization-assets',
    configureServer(server: ViteDevServer) {
      for (const [path, type] of [['/custom.js', 'text/javascript'], ['/custom.css', 'text/css']]) {
        server.middlewares.use(path, (_request, response) => {
          response.setHeader('Content-Type', type)
          response.end('')
        })
      }
    },
  }],
  server: {
    proxy: {
      '/rpc/': { target, changeOrigin: false },
      '/lager/': { target, changeOrigin: false },
      '/avatar/': { target, changeOrigin: false },
    },
  },
}))
