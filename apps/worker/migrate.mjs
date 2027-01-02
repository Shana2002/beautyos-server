import { readdirSync, readFileSync } from 'node:fs'
import {
  hash,
  id,
  names,
  one,
  tx,
  requireThat,
  connection,
  using,
  binding,
  runtime,
} from '../../packages/db/runtime.mjs'
export function privileged(cfg, db = 'bos_control') {
  return connection(cfg, 'postgres', db, cfg.readSecret('postgres'))
}
export function manifest(kind = 'salon', dir = 'db/' + kind + '/migrations') {
  const seen = new Set()
  const files = readdirSync(dir)
    .sort()
    .map((filename) => {
      const version = filename.slice(0, 14)
      requireThat(
        /^\d{14}_[a-z0-9_]+\.sql$/.test(filename) && !seen.has(version),
        409,
        'Invalid migration order',
      )
      seen.add(version)
      const sql = readFileSync(dir + '/' + filename, 'utf8').replaceAll('\r\n', '\n')
      return { version, filename, sql, checksum: hash(sql) }
    })
  requireThat(files.length)
  return files
}
export function expandOnly(sql) {
  // Only simple additive forms are unattended. All other DDL needs offline approval.
  const clean = sql.replace(/^\s*--[^\n]*/gm, '').trim()
  return (
    /^(?:alter table (?:salon|public)\.\w+ add column \w+ (?:text|bigint|int|integer|uuid|boolean|date|timestamptz)|create table (?:salon|public)\.\w+\s*\([\w\s,]+\))\s*;$/i.test(
      clean,
    ) && !/(?:\b(?:not null|as|references|default|check|unique|generated|select)\b)/i.test(clean)
  )
}
async function fingerprint(c) {
  const { digest } = await one(
    c,
    `select encode(sha256(convert_to(string_agg(x,chr(10) order by x),'UTF8')),'hex') digest from (
 select concat_ws('|',n.nspname,t.relname,t.relkind,t.relrowsecurity,t.relacl,t.relowner) x from pg_class t join pg_namespace n on n.oid=t.relnamespace where n.nspname in ('salon','public','identity','files')
 union all select concat_ws('|',table_schema,table_name,column_name,ordinal_position,data_type,is_nullable,column_default,udt_name) from information_schema.columns where table_schema in ('salon','public','identity','files')
 union all select concat_ws('|',conrelid::regclass,conname,pg_get_constraintdef(oid),convalidated) from pg_constraint where connamespace in (select oid from pg_namespace where nspname in ('public','salon','identity','files'))
 union all select indexdef from pg_indexes where schemaname in ('salon','public','identity','files')
 union all select concat_ws('|',pg_get_functiondef(p.oid),p.proacl,p.proowner) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('salon','public','identity','files') and prokind='f'
 union all select p::text from pg_policies p where schemaname in ('salon','public','identity','files')
 union all select pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on t.tgrelid=c.oid join pg_namespace n on c.relnamespace=n.oid where not t.tgisinternal and n.nspname in ('salon','public','identity','files')
 ) q`,
  )
  return digest
}
export async function inspect(c, files) {
  const rows = (await c.query('select * from public.migration_history order by version')).rows
  for (const [i, r] of rows.entries())
    requireThat(
      files[i]?.version === r.version &&
        files[i].checksum === r.checksum &&
        files[i].filename === r.filename,
      409,
      'Divergent migration history',
    )
  if (rows.length)
    requireThat(rows.at(-1).fingerprint === (await fingerprint(c)), 409, 'Schema drift')
  return {
    current: rows.at(-1)?.version,
    history: rows.map((r) => r.version),
    pending: files.slice(rows.length),
  }
}
const correctionsFile = '20261230000001_bill_corrections.sql'
const settingsFile = '20261231000001_shop_settings_sms.sql'
const websiteFile = '20270102000001_website.sql'
const affiliateFile = '20270102000002_affiliates.sql'
export async function migrate(
  c,
  files,
  cfg,
  s,
  release = 'bootstrap',
  init = false,
  reviewedChecksum,
) {
  const { owner, login } = s ? names(s) : { owner: 'postgres', login: 'bos_control_api' }
  requireThat(
    (await one(c, 'select pg_try_advisory_lock(10841) ok')).ok,
    409,
    'Migration in progress',
  )
  try {
    await c.query("set lock_timeout='3s';set statement_timeout='60s'")
    if (init)
      await c.query(
        `create table if not exists public.migration_history(version text primary key,filename text not null,checksum text not null,release_id text not null,commit_sha text not null,applied_at timestamptz default now(),fingerprint text not null)`,
      )
    const state = await inspect(c, files)
    // A new salon may restart partway through provisioning. Only resume the same setup job.
    const installing =
      init &&
      s &&
      (!state.history.length ||
        (s.status === 'incomplete' &&
          !(await one(c, 'select 1 from public.migration_history where release_id <> $1 limit 1', [
            release,
          ]))))
    for (const m of state.pending) {
      const reviewed = s
        ? [correctionsFile, settingsFile].includes(m.filename) &&
          (installing || reviewedChecksum === hash(m.sql))
        : [websiteFile, affiliateFile].includes(m.filename) &&
          ((init && (!state.history.length || cfg.env === 'local')) ||
            reviewedChecksum === hash(m.sql))
      if (
        (s ? !init || m.version > '20261228000002' : m.version > '20261228000002') &&
        !reviewed &&
        !expandOnly(m.sql)
      )
        throw Error('Offline review required')
      await tx(c, async () => {
        await c.query('set local role ' + owner)
        await c.query(m.sql.replaceAll('bos_owner', owner).replaceAll('bos_runtime', login))
        await c.query('reset role')
        if (s && m.version === '20261228000001')
          await c.query(
            'insert into identity.installation(environment,shop_id,installation_id) values($1,$2,$3)',
            [cfg.env, s.id, s.installation],
          )
        await c.query(
          'insert into public.migration_history(version,filename,checksum,release_id,commit_sha,fingerprint) values($1,$2,$3,$4,$5,$6)',
          [m.version, m.filename, m.checksum, release, cfg.sha, await fingerprint(c)],
        )
      })
    }
    return await inspect(c, files)
  } finally {
    await c.query('select pg_advisory_unlock(10841)')
  }
}
// Privileged maintenance only. Automatic releases still stop for offline review.
export async function applyWebsite(cfg, checksum) {
  return applyControl(cfg, checksum, websiteFile)
}
export async function applyAffiliates(cfg, checksum) {
  return applyControl(cfg, checksum, affiliateFile)
}
async function applyControl(cfg, checksum, filename) {
  const files = manifest('control').filter((m) => m.filename <= filename)
  const target = files.at(-1)
  requireThat(
    target.filename === filename && target.checksum === checksum,
    409,
    'Check reviewed checksum',
  )
  requireThat(cfg.env === 'local' || /^[a-f0-9]{40}$/.test(cfg.sha))
  return locked(cfg, async (c) => {
    await migrate(c, files, cfg, null, 'reviewed-' + checksum, false, checksum)
    return { version: target.version, checksum }
  })
}
export async function applyBillCorrections(cfg, installation, checksum) {
  return applyReviewed(cfg, installation, checksum, correctionsFile)
}
export async function applyShopSettings(cfg, installation, checksum) {
  return applyReviewed(cfg, installation, checksum, settingsFile)
}
async function applyReviewed(cfg, installation, checksum, filename) {
  const files = manifest().filter((m) => m.filename <= filename)
  const target = files.at(-1)
  requireThat(
    target.filename === filename && checksum === target.checksum,
    409,
    'Check reviewed checksum',
  )
  requireThat(cfg.env === 'local' || /^[a-f0-9]{40}$/.test(cfg.sha))
  return locked(cfg, async (c) => {
    const shop = await one(
      c,
      "select * from registry where environment=$1 and installation=$2 and status in ('active','suspended')",
      [cfg.env, installation],
    )
    requireThat(shop, 404, 'Check installation')
    const state = await verify(cfg, shop, files)
    requireThat(state.pending.length <= 1, 409, 'Check migration history')
    if (state.pending.length) {
      await validateCleanInstall(c, cfg, files)
      await using(privileged(cfg, shop.dbname), async (d) => {
        await binding(d, cfg, shop)
        await migrate(d, files, cfg, shop, 'reviewed-' + checksum, false, checksum)
      })
    }
    const verified = await verify(cfg, shop, files)
    requireThat(verified.current === target.version, 409)
    await c.query('update registry set version=$2,last_release=$3 where id=$1', [
      shop.id,
      verified.current,
      cfg.sha,
    ])
    return { installation, version: verified.current, checksum }
  })
}
export async function locked(cfg, fn) {
  return using(privileged(cfg), async (c) => {
    requireThat(
      (await one(c, 'select pg_try_advisory_lock(280012) ok')).ok,
      409,
      'Environment busy',
    )
    return fn(c)
  })
}
export async function verify(cfg, s, files) {
  const { owner, login } = names(s)
  await using(runtime(cfg, s), async (c) => {
    await binding(c, cfg, s)
    const r = await one(
      c,
      `select current_user login,pg_get_userbyid(datdba) as owner,
 rolsuper or rolcreatedb or rolcreaterole or rolbypassrls or has_database_privilege('bos_control','connect')
 or has_schema_privilege('public','create') or pg_has_role($1,'member') or has_table_privilege('salon.employees','select') as unsafe,
 exists(select from pg_extension where extname='btree_gist') good from pg_database,pg_roles where datname=current_database() and rolname=current_user`,
      [owner],
    )
    requireThat(r.login === login && r.owner === owner && !r.unsafe && r.good, 403, 'Unsafe grants')
  })
  return using(privileged(cfg, s.dbname), (c) => inspect(c, files))
}
// Never run pending SQL during preview in a shop, even inside a rollback.
async function validateCleanInstall(c, cfg, files) {
  const installation = id()
  const db = 'bos_verify_' + installation
  const fixture = { id: 'shop_' + id(), installation, dbname: 'bos_s_' + installation }
  const { owner, login } = names(fixture)
  await tx(c, async () => {
    await c.query('create role ' + owner + ' nologin noinherit')
    await c.query('create role ' + login + ' nologin noinherit')
  })
  let created = false
  try {
    await c.query('create database ' + db + ' template template0 owner ' + owner)
    created = true
    await c.query('revoke all on database ' + db + ' from public')
    await using(privileged(cfg, db), async (d) => {
      const state = await migrate(d, files, cfg, fixture, 'validation', true)
      requireThat(!state.pending.length, 409)
    })
  } finally {
    // Restricted Windows runners may block PostgreSQL process signals. In a
    // disposable cluster, retire these databases with the cluster instead.
    const retireWithCluster = created && cfg.disposable && process.platform === 'win32'
    if (created && !retireWithCluster) {
      const row = await one(
        c,
        'select pg_get_userbyid(datdba) as owner from pg_database where datname=$1',
        [db],
      )
      requireThat(row?.owner === owner && db === 'bos_verify_' + installation, 409)
      await c.query('drop database ' + db)
    }
    if (!retireWithCluster) await c.query('drop role ' + owner + ', ' + login)
  }
}
export async function release(
  cfg,
  {
    preview = true,
    files = manifest(),
    canary = process.env.CANARY_SHOP_ID,
    runPath = process.env.RUN_PATH,
    after,
  } = {},
) {
  return locked(cfg, async (c) => {
    const report = {
      id: crypto.randomUUID(),
      attemptAt: new Date(),
      commit: cfg.sha,
      preview,
      runPath,
      phase: 'running',
      changes: { web: !preview && Boolean(runPath), mobile: false },
      mobile: {},
      targets: {},
    }
    const save = () =>
      c.query(
        'insert into releases(id,report) values($1,$2) on conflict(id) do update set report=excluded.report',
        [report.id, report],
      )
    const list = async () =>
      (await c.query('select * from registry where environment=$1 order by created', [cfg.env]))
        .rows
    const shops = await list(),
      active = shops.filter((s) => s.status === 'active')
    requireThat(
      !(await one(c, "select 1 from registry where environment<>$1 and status='active'", [
        cfg.env,
      ])),
      409,
      'Registry environment mismatch',
    )
    if (canary) active.sort((a, b) => Number(b.id === canary) - Number(a.id === canary))
    const current = () =>
      active
        .map((s) => s.id + s.installation)
        .sort()
        .join()
    for (const s of shops)
      report.targets[s.id] = {
        host: s.host,
        region: s.region,
        status: s.status === 'active' ? 'unattempted' : 'skipped',
        error: s.status === 'active' ? undefined : s.status,
      }
    report.canary = active[0]?.id
    report.target = files.at(-1).version
    await save()
    let item
    try {
      requireThat(!canary || active[0]?.id === canary, 409, 'Canary unavailable')
      let validate = false
      let blocked = false
      for (const s of active) {
        item = report.targets[s.id]
        const state = await verify(cfg, s, files)
        item.credential = 'verified'
        validate ||= state.pending.length > 0
        const review = state.pending.filter((m) => !expandOnly(m.sql)).map((m) => m.checksum)
        Object.assign(item, {
          history: state.history,
          previous: state.current,
          current: state.current,
          pending: state.pending.map((m) => m.version),
          review,
          updatedAt: new Date(),
        })
        blocked ||= Boolean(review.length)
        if (review.length) item.status = 'blocked'
        if (preview)
          item.status = review.length ? 'blocked' : state.pending.length ? 'ready' : 'current'
      }
      item = null
      if (blocked && !preview) throw Error('Review required')
      if (validate && !blocked) {
        await validateCleanInstall(c, cfg, files)
        report.validation = 'passed'
      }
      if (!preview)
        for (const s of active) {
          item = report.targets[s.id]
          const start = Date.now()
          item.status = 'running'
          await save()
          await using(privileged(cfg, s.dbname), async (d) => {
            await binding(d, cfg, s)
            await migrate(d, files, cfg, s, report.id)
          })
          if (after) await after(s)
          const state = await verify(cfg, s, files)
          requireThat(!state.pending.length, 409)
          Object.assign(item, {
            status: 'passed',
            applied: item.pending,
            pending: [],
            current: state.current,
            history: state.history,
            durationMs: Date.now() - start,
            updatedAt: new Date(),
          })
          await c.query('update registry set version=$2,last_release=$3 where id=$1', [
            s.id,
            state.current,
            cfg.sha,
          ])
          await save()
        }
      item = null
      requireThat(
        current() ===
          (await list())
            .filter((s) => s.status === 'active')
            .map((s) => s.id + s.installation)
            .sort()
            .join(),
        409,
      )
      if (!preview)
        await c.query(
          "insert into cursors values('database',$1,now()) on conflict(component) do update set sha=$1,verified=now()",
          [cfg.sha],
        )
      report.phase = preview ? 'previewed' : 'complete'
      return report
    } catch (e) {
      report.phase = 'failed'
      report.error = 'Check connection, binding, migration history, grants and required reviews.'
      if (item) {
        if (e.code === 'ENOENT') item.credential = 'missing'
        item.status = 'failed'
        item.error = report.error
      }
      throw e
    } finally {
      report.completedAt = new Date()
      await save()
    }
  })
}
