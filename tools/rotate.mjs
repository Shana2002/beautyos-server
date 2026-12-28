import {
  settings,
  using,
  tx,
  one,
  requireThat,
  vault,
  id,
  names,
  connection,
  hash,
  binding,
} from '../packages/db/runtime.mjs'
import { privileged, locked } from '../apps/worker/migrate.mjs'
export async function rotate(cfg, shop) {
  return locked(cfg, async (c) => {
    const s = await one(c, 'select * from registry where id=$1 and environment=$2', [shop, cfg.env])
    requireThat(s && s.status === 'suspended', 409, 'Suspend the shop before rotation')
    const { login, db } = names(s)
    const ref = id()
    const pass = vault(cfg, ref, true)
    await tx(c, async () => {
      await c.query(
        'alter role ' +
          login +
          " password '" +
          pass +
          "';comment on role " +
          login +
          " is '" +
          hash(pass) +
          "'",
      )
      await c.query(
        'update registry set secret_ref=$2,epoch=epoch+1,revision=revision+1 where id=$1',
        [s.id, ref],
      )
      await c.query("insert into audit(action,shop) values('credential.rotated',$1)", [s.id])
    })
    await c.query(
      'select pg_terminate_backend(pid) from pg_stat_activity where usename=$1 and datname=$2',
      [login, db],
    )
    await using(connection(cfg, login, db, pass), (d) => binding(d, cfg, s))
    console.log('Verified new login. The salon remains suspended.')
  })
}
if (import.meta.main) await rotate(settings(), process.argv[2])
