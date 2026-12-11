import express from 'express'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { attachParty } from './rooms'
import { loadQuestions } from './questions'
import { devFileDeny } from './devFiles'
import { ProxyPolicy } from './proxy'

const app = express()
const http = createServer(app)
const port = Number(process.env.PORT ?? 3000)
const production =
  process.argv.includes('--production') || process.env.NODE_ENV === 'production'
const host = process.env.HOST ?? (production ? '127.0.0.1' : '0.0.0.0')
const proxy = new ProxyPolicy(
  process.env.PUBLIC_ORIGIN,
  process.env.TRUSTED_PROXY_IPS,
)
const party = attachParty(http, loadQuestions(), { proxy })
app.disable('x-powered-by')
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' })
})
if (production) {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url))
  app.use(express.static(dist))
} else {
  const { createServer: createVite } = await import('vite')
  const vite = await createVite({
    server: {
      middlewareMode: true,
      hmr: { server: http },
      fs: {
        deny: devFileDeny(fileURLToPath(new URL('../', import.meta.url))),
      },
    },
  })
  app.use(vite.middlewares)
}
http.listen(port, host, () =>
  console.log('Survey Night listening on port ' + port),
)
const shutdown = () => {
  void party.close().then(() => process.exit(0))
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
