import { appName } from '../../packages/shared/src/brand.ts'
export { reserve } from '../api/registration.mjs'
import { queueInvite } from '../api/mail.mjs'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { registration } from '../../packages/db/contract.ts'
import {
  id,
  one,
  tx,
  vault,
  names,
  hash,
  using,
  requireThat,
  seal,
  token,
  open,
} from '../../packages/db/runtime.mjs'
import { migrate, manifest, privileged, locked, verify } from './migrate.mjs'

async function roles(c, owner, login, password, marker) {
  for (const [name, access] of [
    [owner, false],
    [login, true],
  ]) {
    if (!name) continue
    const old = await one(
      c,
      "select rolcanlogin,shobj_description(oid,'pg_authid') as marker from pg_roles where rolname=$1",
      [name],
    )
    if (old) {
      requireThat(old.marker === marker && old.rolcanlogin === access, 409, 'Role collision')
      continue
    }
    await tx(c, async () => {
      await c.query(
        'create role ' +
          name +
          (access ? " login password '" + password + "'" : ' nologin') +
          ' noinherit nosuperuser nocreatedb nocreaterole nobypassrls',
      )
      await c.query('comment on role ' + name + " is '" + marker + "'")
    })
  }
}
async function database(c, name, owner, login) {
  const existing = await one(
    c,
    'select pg_get_userbyid(datdba) as owner from pg_database where datname=$1',
    [name],
  )
  if (existing) requireThat(existing.owner === owner, 409, 'Database collision')
  else await c.query('create database ' + name + ' template template0 owner ' + owner)
  await c.query(
    'revoke all on database ' +
      name +
      ' from public; grant connect on database ' +
      name +
      ' to ' +
      login,
  )
}
export async function bootstrap(cfg, control = manifest('control')) {
  const pass = vault(cfg, 'control', true)
  await using(privileged(cfg, 'postgres'), async (c) => {
    await roles(c, null, 'bos_control_api', pass, hash(pass))
    await database(c, 'bos_control', 'postgres', 'bos_control_api')
  })
  await locked(cfg, async (c) => migrate(c, control, cfg, null, 'control', true))
}
export async function issueOperator(c, { initialOnly = false } = {}) {
  if (initialOnly && (await one(c, "select 1 from operators where kind='account'"))) return null
  const key = token()
  await c.query(
    "insert into operators(digest,kind,expires) values($1,'exchange',now()+interval '10 minutes')",
    [hash(key)],
  )
  return key
}
export async function provision(cfg, jobId, files = manifest(), hook) {
  return locked(cfg, async (c) => {
    const job = await one(c, 'select * from jobs where id=$1', [jobId])
    requireThat(job && job.step !== 'cancelled', 409)
    const s = await one(c, 'select * from registry where id=$1', [job.shop])
    if (job.step === 'complete') return s
    requireThat(s.status === 'incomplete' && s.environment === cfg.env)
    const req = registration.parse(job.request)
    const signup = await one(
      c,
      "select details->'owner'->>'fullName' as name from web_subscriptions where shop=$1",
      [s.id],
    )
    const { owner, login, db } = names(s)
    const step = async (name, fn) => {
      await c.query('update jobs set step=$2,updated=now(),failure=null where id=$1', [jobId, name])
      await fn()
      if (hook) await hook(name)
      await c.query(
        'update jobs set done=array_append(array_remove(done,$2),$2),updated=now() where id=$1',
        [jobId, name],
      )
    }
    try {
      if (req.action !== 'create') {
        const approval = await one(
          c,
          'select * from placements where handle=$1 and approved_job=$2 and expires>now()',
          [req.handle, jobId],
        )
        requireThat(
          approval &&
            approval.installation === s.installation &&
            approval.shop === s.id &&
            approval.environment === cfg.env &&
            approval.action === req.action &&
            approval.owner_email === req.owner &&
            approval.host === s.host,
          403,
        )
        await using(privileged(cfg, db), async (d) => {
          const existing = await one(
            d,
            'select pg_get_userbyid(datdba) as owner from pg_database where datname=current_database()',
          )
          requireThat(existing.owner === owner)
          if (req.action === 'fresh' && !job.done.includes('authorized'))
            requireThat(
              !(await one(
                d,
                "select 1 from pg_class where relnamespace='public'::regnamespace union all select 1 from pg_namespace where nspname not like 'pg_%' and nspname not in ('information_schema','public') union all select 1 from pg_proc where pronamespace='public'::regnamespace",
              )),
            )
        })
        if (req.action === 'adopt') {
          await verify(cfg, s, files)
          await using(privileged(cfg, db), async (d) =>
            requireThat(
              await one(
                d,
                "select 1 from salon.staff_accounts a join salon.employees e on e.id=a.employee_id where a.role='admin' and e.active and a.email=$1 and a.user_id is not null",
                [req.owner],
              ),
              403,
            ),
          )
        }
        await step('authorized', async () => {})
      } else {
        const pass = vault(cfg, s.secret_ref, true)
        await step('roles', () => roles(c, owner, login, pass, hash(pass)))
        await step('database', () => database(c, db, owner, login))
      }
      await step('schema', async () => {
        await using(privileged(cfg, db), async (d) => {
          const prior = await one(d, "select to_regclass('identity.installation') existing")
          if (prior.existing) {
            const { binding } = await import('../../packages/db/runtime.mjs')
            await binding(d, cfg, s)
          } else
            requireThat(
              !(await one(
                d,
                "select 1 from pg_class where relnamespace='public'::regnamespace and relname<>'migration_history'",
              )),
              409,
            )
          await migrate(d, files, cfg, s, jobId, true)
        })
        await verify(cfg, s, files)
      })
      await step('storage', async () =>
        mkdirSync(join(cfg.root, 'objects', cfg.env, s.installation), {
          recursive: true,
          mode: 0o700,
        }),
      )
      await step('welcome', async () => {
        if (cfg.env !== 'local') {
          const res = await fetch('https://' + s.host + '/welcome', {
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
          })
          requireThat(res.ok && (await res.text()).includes(appName), 503)
        }
      })
      await step('invitation', () =>
        using(privileged(cfg, db), (d) =>
          tx(d, async () => {
            const account = await one(
              d,
              "select * from salon.staff_accounts where role='admin' and email=$1",
              [req.owner],
            )
            if (!account) {
              requireThat(req.action !== 'adopt')
              const e = await one(
                d,
                "insert into salon.employees(name,job,shift_start,shift_end) values($1,'Owner','10:00','19:00') returning id",
                [signup?.name ?? 'Studio owner'],
              )
              await d.query(
                "insert into salon.staff_accounts(employee_id,email,role) values($1,$2,'admin')",
                [e.id, req.owner],
              )
            }
            if (req.action !== 'adopt' && !account?.user_id)
              await queueInvite(d, cfg, s, req.owner, 'invite', 'owner-' + s.id)
          }),
        ),
      )
      await tx(c, async () => {
        await c.query(
          "update registry set status='active',version=$2,last_release=$3 where id=$1",
          [s.id, files.at(-1).version, cfg.sha],
        )
        await c.query("update jobs set step='complete',updated=now() where id=$1", [jobId])
      })
      return one(c, 'select * from registry where id=$1', [s.id])
    } catch (e) {
      await c.query(
        "update jobs set failure='Check the approved placement, grants, schema and welcome route. Retry after correction.',updated=now() where id=$1",
        [jobId],
      )
      throw e
    }
  })
}

export async function prepareEmpty(c, cfg, s) {
  const { owner, login, db } = names(s)
  const pass = vault(cfg, s.secret_ref, true)
  await roles(c, owner, login, pass, hash(pass))
  await database(c, db, owner, login)
}
