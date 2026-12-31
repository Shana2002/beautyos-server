import { execFileSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  unlinkSync,
  readdirSync,
  statSync,
  openSync,
  closeSync,
} from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { pipeline } from 'node:stream/promises'
import assert from 'node:assert/strict'
import { id, hash, names, using, one, settings, requireThat } from '../packages/db/runtime.mjs'
import { locked, privileged } from '../apps/worker/migrate.mjs'
import { bin } from './cluster.mjs'
function run(cfg, cmd, args) {
  const conn = privileged(cfg)
  execFileSync(bin(cmd), ['-h', conn.host, '-p', String(conn.port), '-U', conn.user, ...args], {
    windowsHide: true,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, PGPASSWORD: conn.password },
  })
}
async function encrypt(cfg, file, directory, name) {
  const iv = randomBytes(12),
    key = Buffer.from(cfg.readSecret('backup'), 'base64url')
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(cfg.env + '/' + name))
  const h = createHash('sha256')
  const stream = createReadStream(file)
  stream.on('data', (b) => h.update(b))
  const object = id() + '.enc'
  await pipeline(
    stream,
    cipher,
    createWriteStream(join(directory, object), { flags: 'wx', mode: 0o600 }),
  )
  return {
    object,
    name,
    sha256: h.digest('hex'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  }
}
async function decrypt(cfg, directory, entry, to) {
  const { object, name, sha256, iv, tag } = entry
  assert.match(object, /^[a-f0-9]{24}\.enc$/)
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(cfg.readSecret('backup'), 'base64url'),
    Buffer.from(iv, 'base64'),
  )
  decipher.setAAD(Buffer.from(cfg.env + '/' + name))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  const h = createHash('sha256')
  decipher.on('data', (b) => h.update(b))
  await pipeline(
    createReadStream(join(directory, object)),
    decipher,
    createWriteStream(to, { flags: 'wx', mode: 0o600 }),
  )
  assert.equal(h.digest('hex'), sha256)
}
export async function backup(cfg) {
  const directory = join(
    cfg.root,
    'backups',
    new Date().toISOString().replace(/[:.]/g, '-') + '-' + id(),
  )
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const entries = []
  await locked(cfg, async (c) => {
    const shops = (
      await c.query(
        "select * from registry where environment=$1 and status in ('active','suspended','disabled')",
        [cfg.env],
      )
    ).rows
    for (const s of shops) names(s)
    for (const db of ['roles', 'bos_control', ...shops.map((s) => s.dbname)]) {
      const tmp = join(directory, '.scratch')
      try {
        if (db === 'roles')
          run(cfg, 'pg_dumpall', ['--roles-only', '--no-role-passwords', '-f', tmp])
        else run(cfg, 'pg_dump', ['-Fc', '-f', tmp, db])
        entries.push(await encrypt(cfg, tmp, directory, db))
      } finally {
        if (existsSync(tmp)) unlinkSync(tmp)
      }
    }
    for (const s of shops) {
      for (const [kind, dir] of [
        ['objects', join(cfg.root, 'objects', cfg.env, s.installation)],
        ['branding', join(cfg.root, 'branding', s.installation)],
      ]) {
        if (!existsSync(dir)) continue
        for (const name of readdirSync(dir)) {
          if (name.startsWith('.')) continue
          assert.match(name, /^[a-zA-Z0-9_-]+(?:\.(?:jpg|png|webp))?$/)
          const file = join(dir, name)
          const entry = await encrypt(cfg, file, directory, [kind, s.installation, name].join('/'))
          if (kind === 'objects') assert.equal(name, entry.sha256)
          entries.push(entry)
        }
      }
    }
    const summary = JSON.stringify({ environment: cfg.env, sha: cfg.sha, entries })
    writeFileSync(join(directory, 'manifest.json'), summary, { mode: 0o600 })
    for (const s of shops)
      await c.query('insert into backups(shop,manifest) values($1,$2)', [s.id, hash(summary)])
  })
  return directory
}
export async function restore(cfg, directory, installation) {
  requireThat(/^[a-f0-9]{24}$/.test(installation))
  const { environment, entries } = JSON.parse(readFileSync(join(directory, 'manifest.json')))
  assert.equal(environment, cfg.env)
  const db = 'bos_restore_' + id(),
    out = join(cfg.root, 'restore', db)
  mkdirSync(out, { recursive: true, mode: 0o700 })
  const dump = join(out, 'database.dump')
  await decrypt(
    cfg,
    directory,
    entries.find((x) => x.name === 'bos_s_' + installation),
    dump,
  )
  await using(privileged(cfg, 'postgres'), async (c) => {
    await c.query('create database ' + db + ' template template0')
    await c.query('revoke all on database ' + db + ' from public')
  })
  try {
    run(cfg, 'pg_restore', ['--exit-on-error', '--single-transaction', '-d', db, dump])
  } finally {
    unlinkSync(dump)
  }
  for (const entry of entries) {
    const [kind, inst, file] = entry.name.split('/')
    if (!['objects', 'branding'].includes(kind) || inst !== installation) continue
    assert.match(file, /^[\w-]+(?:\.(?:png|jpg|webp))?$/)
    mkdirSync(join(out, kind), { recursive: true, mode: 0o700 })
    await decrypt(cfg, directory, entry, join(out, kind, file))
  }
  await using(privileged(cfg, db), async (c) => {
    const row = await one(c, 'select * from identity.installation')
    assert.equal(row.installation_id, installation)
    assert.equal(row.environment, cfg.env)
    await c.query(
      'delete from identity.sessions;update identity.links set used=true;update identity.outbox set next_try=null',
    )
    if ((await one(c, "select to_regclass('identity.sms_queue') as queue")).queue)
      await c.query(
        "update identity.sms_settings set enabled=false; update identity.sms_queue set state='cancelled' where state in ('queued','sending')",
      )
    for (const { digest } of (
      await c.query('select digest from files.objects where digest is not null')
    ).rows) {
      assert.match(digest, /^[a-f0-9]{64}$/)
      assert.equal(hash(readFileSync(join(out, 'objects', digest))), digest)
    }
  })
  return db
}
export async function drill(cfg, s, other) {
  assert(cfg.disposable)
  const { ownerReport, reportCsv, topics } = await import('../packages/shared/src/reports.ts')
  const exportsFor = (db) =>
    using(privileged(cfg, db), async (c) => {
      // A synthetic session exists only inside this disposable, rolled-back comparison.
      await c.query('begin')
      try {
        const member = await one(
          c,
          "select a.user_id from salon.staff_accounts a join salon.employees e on e.id=a.employee_id where a.role='admin' and e.active and user_id is not null order by a.user_id limit 1",
        )
        assert(member)
        const session = await one(
          c,
          "insert into identity.sessions(user_id,verified,not_after) values($1,true,now()+interval '1 minute') returning id",
          [member.user_id],
        )
        await c.query("select set_config('beautyos.claims',$1,true)", [
          JSON.stringify({ sub: member.user_id, session_id: session.id }),
        ])
        const data = ownerReport.parse(
          (await one(c, "select public.owner_report('2024-01-31',true) result")).result,
        )
        return topics.map((topic) => reportCsv(data, topic, true))
      } finally {
        await c.query('rollback')
      }
    })
  const originalExports = await exportsFor(s.dbname)
  const snapshot = (db) =>
    using(privileged(cfg, db), (c) =>
      one(
        c,
        `select
 (select jsonb_agg(row_to_json(i) order by number) from salon.invoices i) invoices,
 (select jsonb_agg(row_to_json(r) order by id) from salon.bill_corrections r) corrections,
 (select jsonb_agg(row_to_json(c) order by id) from salon.credits c) credits,
 (select jsonb_agg(row_to_json(m) order by id) from salon.money_moves m) movements,
 (select jsonb_agg(row_to_json(h) order by version) from migration_history h) history,
 (select sum(units) from salon.stock_moves) units,
 (select jsonb_agg(row_to_json(f) order by name) from files.objects f) files`,
      ),
    )
  const before = await snapshot(s.dbname),
    second = await snapshot(other.dbname)
  const dir = await backup(cfg)
  const logos = (folder) =>
    existsSync(folder)
      ? readdirSync(folder)
          .filter((name) => !name.startsWith('.'))
          .sort()
          .map((name) => [name, hash(readFileSync(join(folder, name)))])
      : []
  for (const target of [s, other]) {
    const db = await restore(cfg, dir, target.installation)
    assert.deepEqual(
      logos(join(cfg.root, 'restore', db, 'branding')),
      logos(join(cfg.root, 'branding', target.installation)),
    )
    assert.deepEqual(await snapshot(db), target === s ? before : second)
    if (target === s) assert.deepEqual(await exportsFor(db), originalExports)
    await using(privileged(cfg, db), async (c) => {
      assert.equal((await c.query('select 1 from identity.sessions')).rowCount, 0)
      assert.equal((await c.query('select 1 from identity.links where not used')).rowCount, 0)
      assert.equal(
        (await c.query("select 1 from identity.sms_queue where state in ('queued','sending')"))
          .rowCount,
        0,
      )
      assert.equal((await c.query('select 1 from identity.sms_settings where enabled')).rowCount, 0)
      assert.equal(
        (await c.query('select 1 from identity.outbox where next_try is not null')).rowCount,
        0,
      )
    })
    assert.equal(
      (
        await using(privileged(cfg, db), (c) =>
          one(c, "select has_database_privilege($1,current_database(),'connect') allowed", [
            names(target).login,
          ]),
        )
      ).allowed,
      false,
    )
  }
  assert.deepEqual(await snapshot(other.dbname), second)
  console.log(
    'Encrypted recovery matched invoices, money, stock, report CSVs, history, logos and private bytes in isolated fresh databases.',
  )
}
if (import.meta.main) {
  const cfg = settings()
  if (process.argv[2] === 'backup') console.log(await backup(cfg))
  else if (process.argv[2] === 'restore' && process.argv[5] === '--quarantine')
    console.log(await restore(cfg, process.argv[3], process.argv[4]))
  else throw Error('Use backup or restore DIRECTORY INSTALLATION --quarantine')
}
