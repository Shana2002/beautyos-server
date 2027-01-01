import { appName } from '../packages/shared/src/brand.ts'
import { writeFileSync } from 'node:fs'
import { localCluster } from './cluster.mjs'
import { server } from '../apps/api/server.mjs'
import { bootstrap, issueOperator, reserve, provision } from '../apps/worker/provision.mjs'
import { locked } from '../apps/worker/migrate.mjs'
import { one, tx } from '../packages/db/runtime.mjs'
import { catcher } from '../apps/worker/mail.mjs'
import { worker } from '../apps/worker/main.mjs'
import { staticWeb } from './local-web.mjs'
import { bundle } from './web.mjs'
await bundle()
const { cfg, stop } = await localCluster(process.argv.includes('--check'))
writeFileSync(cfg.root + '/port', String(cfg.port))
const mail = await catcher(cfg)
await bootstrap(cfg)
const app = staticWeb(server(cfg), cfg)
async function seed() {
  for (const [name, slug] of [
    ['Flash Studio', 'flash'],
    ['Neshe Beauty', 'neshe'],
  ]) {
    const job = crypto.randomUUID()
    const created = await locked(cfg, async (c) => {
      if (await one(c, 'select 1 from registry where slug=$1', [slug])) return false
      return tx(c, () =>
        reserve(c, cfg, job, {
          name,
          slug,
          owner: 'owner@example.test',
          environment: 'local',
          action: 'create',
          region: 'primary',
        }),
      )
    })
    if (created) await provision(cfg, job)
  }
}
await seed()
await app.listen({ host: '127.0.0.1', port: process.argv.includes('--check') ? 0 : 5173 })
if (process.argv.includes('--check')) {
  const { tick } = await import('../apps/worker/main.mjs')
  await tick(cfg)
  const assert = (await import('node:assert/strict')).default
  for (const host of ['admin.localhost', 'flash.localhost', 'neshe.localhost']) {
    const r = await app.inject({ url: '/', headers: { host } })
    assert.equal(r.statusCode, 200)
    assert(r.body.includes(appName))
  }
  await app.close()
  mail.close()
  stop()
  console.log('Two-shop local boot and static entry passed')
} else {
  const halt = worker(cfg)
  const setupToken = await locked(cfg, (c) => issueOperator(c, { initialOnly: true }))
  console.log('http://admin.localhost:5173 • Operator sign in')
  if (setupToken) console.log('One-time operator token for initial setup (10 minutes)', setupToken)
  console.log('Shop invitations and password resets are captured under .local/dev/inbox')
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.once(sig, async () => {
      halt()
      mail.close()
      await app.close()
      stop()
    })
}
