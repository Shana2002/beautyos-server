import { server } from './server.mjs'
import { staticWeb } from '../../tools/local-web.mjs'
import { settings } from '../../packages/db/runtime.mjs'
const cfg = settings()
const app = staticWeb(server(cfg), cfg)
await app.listen({ port: 4810, host: '0.0.0.0' })
for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => void app.close())
