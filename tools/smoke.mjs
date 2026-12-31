import { appName } from '../packages/shared/src/brand.ts'
import { settings, using, tx } from '../packages/db/runtime.mjs'
import { privileged } from '../apps/worker/migrate.mjs'
import assert from 'node:assert/strict'
const cfg = settings()
async function read(url) {
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) })
  assert.equal(r.status, 200)
  return r
}
const ready = await (await read('https://api.' + cfg.base + '/api/ready')).json()
assert.equal(ready.sha, cfg.sha)
assert.equal(ready.worker, cfg.sha)
await using(privileged(cfg), async (c) => {
  for (const s of (
    await c.query("select * from registry where status='active' and environment=$1", [cfg.env])
  ).rows) {
    assert.equal(s.host, s.slug + '.' + cfg.base)
    const base = 'https://' + s.host
    const shop = await (await read(base + '/api/shop-config')).json()
    assert.equal(shop.installationId, s.installation)
    assert((await (await read(base + '/')).text()).includes(appName))
  }
  await tx(c, async () => {
    await c.query(
      "insert into cursors select unnest(array['api','worker','web']),$1,now() on conflict(component) do update set sha=$1,verified=now()",
      [cfg.sha],
    )
    await c.query(
      `update releases set report=report||'{"web":{"verified":true},"api":{"verified":true},"worker":{"verified":true}}'::jsonb where id=(select id from releases where report->>'commit'=$1 and report->>'phase'='complete' order by started desc limit 1)`,
      [cfg.sha],
    )
  })
})
