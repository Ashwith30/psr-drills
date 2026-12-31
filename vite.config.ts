import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

// Runs the same /api code that Vercel runs, so `npm run dev` is the whole site.
function devApi(): Plugin {
  return {
    name: 'psr-dev-api',
    apply: 'serve',
    configureServer(server) {
      process.env.PSR_LOCAL_DB ??= path.resolve(__dirname, 'dev-db.local')
      process.env.ADMIN_PASSWORD ??= 'local-password'
      server.middlewares.use('/api', async (req, res, next) => {
        try {
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(chunk)
          const { handleApi } = await server.ssrLoadModule('/server/app.ts')
          const headers = new Headers()
          for (const [key, value] of Object.entries(req.headers)) {
            if (typeof value === 'string') headers.set(key, value)
          }
          const response: Response = await handleApi(
            new Request(`http://localhost${req.originalUrl}`, {
              method: req.method,
              headers,
              body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
            }),
          )
          res.statusCode = response.status
          response.headers.forEach((value, key) => res.setHeader(key, value))
          res.end(Buffer.from(await response.arrayBuffer()))
        } catch (err) {
          next(err)
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), devApi()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
