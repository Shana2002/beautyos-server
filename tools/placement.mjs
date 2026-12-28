import {
  settings,
  names,
  using,
  one,
  requireThat,
  vault,
  id,
  hash,
} from '../packages/db/runtime.mjs'
import { privileged, locked, manifest, verify } from '../apps/worker/migrate.mjs'
import { registration } from '../packages/db/contract.ts'
import { z } from 'zod'
const cfg = settings()
const [op, handle, slug, owner, installation] = process.argv.slice(2)
z.string()
  .regex(/^[a-z0-9_]{3,48}$/)
  .parse(handle)
await locked(cfg, async (c) => {
  if (op === 'approve') {
    const job = z.uuid().parse(slug)
    const row = await one(
      c,
      `update placements p set approved_job=$2 from jobs j,registry r where p.handle=$1 and j.id=$2
 and j.shop=p.shop and j.request->>'handle'=p.handle and r.id=p.shop and r.host=p.host and r.installation=p.installation
 and p.owner_email=j.request->>'owner' and p.environment=$3 and r.status='incomplete' and p.expires>now() returning p.shop`,
      [handle, job, cfg.env],
    )
    requireThat(row, 409)
    await c.query("insert into audit(action,shop,subject) values('placement.approved',$1,$2)", [
      row.shop,
      job,
    ])
    return
  }
  registration.parse({
    action: op,
    handle,
    slug,
    owner,
    environment: cfg.env,
    region: 'primary',
    name: 'Placement',
  })
  const inst =
    op === 'fresh'
      ? id()
      : z
          .string()
          .regex(/^[a-f0-9]{24}$/)
          .parse(installation)
  const db = 'bos_s_' + inst
  const shop = {
    id: 'shop_' + id(),
    environment: cfg.env,
    installation: inst,
    dbname: db,
    secret_ref: inst,
  }
  if (op === 'fresh') {
    const { prepareEmpty } = await import('../apps/worker/provision.mjs')
    await prepareEmpty(c, cfg, shop)
  } else {
    requireThat(op === 'adopt')
    const row = await using(privileged(cfg, db), (d) =>
      one(d, 'select * from identity.installation'),
    )
    requireThat(row.environment === cfg.env && row.installation_id === inst)
    shop.id = row.shop_id
    await verify(cfg, shop, manifest())
  }
  await c.query(
    'insert into placements(handle,environment,host,action,installation,shop,owner_email) values($1,$2,$3,$4,$5,$6,$7)',
    [handle, cfg.env, slug + '.' + cfg.base, op, inst, shop.id, owner.toLowerCase()],
  )
  console.log('Registered', handle, shop.id, inst)
})
