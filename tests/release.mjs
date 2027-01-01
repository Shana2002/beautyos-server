import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { deploymentRequest } from '../tools/request.mjs'
import { recordResult } from '../tools/result.mjs'
import { changes, eligible, manage } from '../tools/manage.mjs'
import { release, locked, privileged, manifest, verify } from '../apps/worker/migrate.mjs'
import { using, hash, one } from '../packages/db/runtime.mjs'
export async function rehearse(cfg, a, b, add) {
  assert(cfg.disposable)
  const repo = join(cfg.root, 'history')
  mkdirSync(repo)
  const output = join(cfg.root, 'git-result')
  function git(...args) {
    const fd = openSync(output, 'w')
    try {
      execFileSync(
        'git',
        ['-c', 'user.name=BeautyLedger fixture', '-c', 'user.email=test@example.test', ...args],
        { cwd: repo, stdio: ['ignore', fd, 'inherit'] },
      )
    } finally {
      closeSync(fd)
    }
    return readFileSync(output, 'utf8').trim()
  }
  const commit = (name, body) => {
    writeFileSync(join(repo, name), body)
    git('add', '--', name)
    git('commit', '-qm', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'main')
  mkdirSync(join(repo, 'db'))
  const base = commit('test.txt', 'before')
  const files = manifest()
  // The old salon needs a reviewed upgrade. Preview and normal release cannot apply it.
  const corrections = files.find((m) => m.version === '20261230000001')
  const settings = files.find((m) => m.version === '20261231000001')
  const blocked = await release(cfg, { preview: true })
  assert.deepEqual(blocked.targets[b.id].review, [corrections.checksum, settings.checksum])
  await assert.rejects(release(cfg, { preview: false }), /Review required/)
  await assert.rejects(manage(cfg, 'apply-bill-corrections', b.installation, 'wrong'), /checksum/)
  await assert.rejects(
    manage(cfg, 'apply-bill-corrections', 'invalid', corrections.checksum),
    /installation/,
  )
  assert.equal((await verify(cfg, b, files)).current, '20261228000002')
  const apply = () => manage(cfg, 'apply-bill-corrections', b.installation, corrections.checksum)
  assert.equal((await apply()).version, corrections.version)
  assert.equal((await apply()).version, corrections.version)
  await assert.rejects(manage(cfg, 'apply-shop-settings', b.installation, 'wrong'), /checksum/)
  const update = () => manage(cfg, 'apply-shop-settings', b.installation, settings.checksum)
  assert.equal((await update()).version, settings.version)
  assert.equal((await update()).version, settings.version)
  const next = (n) => {
    const sql = 'alter table salon.customers add column fixture_' + n + ' text;'
    const version = '2099010100000' + n,
      filename = version + '_fixture.sql'
    files.push({ sql, version, filename, checksum: hash(sql) })
    cfg.sha = commit('db/' + filename, sql)
  }
  const count = (s) =>
    using(
      privileged(cfg, s.dbname),
      async (c) => (await one(c, 'select count(*)::int n from migration_history')).n,
    )
  const totals = (s) =>
    using(privileged(cfg, s.dbname), (c) =>
      one(c, 'select count(*) invoices,coalesce(sum(amount_cents),0) payments from salon.payments'),
    )
  const baseline = await totals(a)
  const event = {
    event: 'push',
    ref: 'refs/heads/main',
    env: 'production',
    mode: 'enabled',
    staged: true,
  }
  assert(eligible(event))
  for (const alt of [
    { mode: 'off' },
    { env: 'production', staged: false },
    { event: 'pull_request' },
    { ref: 'refs/heads/test' },
  ])
    assert(!eligible({ ...event, ...alt }))
  await manage(cfg, 'preview')
  next(1)
  cfg.sha = commit('test.txt', 'repair')
  assert.deepEqual(changes(repo, base, cfg.sha, output), ['database'])
  const artifact = JSON.stringify(files.map((f) => [f.filename, f.checksum]))
  writeFileSync(join(cfg.root, 'release.json'), artifact)
  const request = {
    STAGE: 'staging',
    GITHUB_REF: event.ref,
    GITHUB_SHA: cfg.sha,
    DIGEST: 'sha256:' + hash(artifact),
    GITHUB_REPOSITORY: 'owner/new',
    GITHUB_RUN_ID: '2',
    GITHUB_RUN_NUMBER: '1',
    ACTION: 'apply',
  }
  assert.equal(
    deploymentRequest(request),
    'staging ' + cfg.sha + ' ' + request.DIGEST + ' owner/new/actions/runs/2 1 apply',
  )
  assert.throws(() => deploymentRequest({ ...request, GITHUB_REF: 'refs/heads/other' }))
  assert.throws(() => deploymentRequest({ ...request, ACTION: 'unrecognized' }))
  console.log('Offline deployment request', deploymentRequest(request))
  const run = (opts = {}) => release(cfg, { files, preview: false, canary: b.id, ...opts })
  const alter = (sql, params = []) => using(privileged(cfg), (c) => c.query(sql, params))
  await alter("update registry set secret_ref='missing' where id=$1", [a.id])
  await assert.rejects(run())
  assert.equal(await count(b), files.length - 1)
  await alter('update registry set secret_ref=installation where id=$1', [a.id])
  await assert.rejects(
    locked(cfg, () => run()),
    /busy/,
  )
  await using(privileged(cfg, a.dbname), async (c) => {
    await c.query('create table public.unexpected(id int)')
    await assert.rejects(run(), /drift/)
    await c.query('drop table public.unexpected')
    await c.query("update identity.installation set environment='wrong'")
    await assert.rejects(run(), /mismatch/)
    await c.query("update identity.installation set environment='local'")
  })
  const edited = files.map((x) => ({ ...x }))
  edited[0].checksum = 'invalid'
  await assert.rejects(run({ files: edited }), /history/)
  assert.equal(await count(b), files.length - 1)
  const invalid = 'alter table salon.no_such_table add column fixture text;'
  const bad = files.map((f, i) =>
    i === files.length - 1 ? { ...f, sql: invalid, checksum: hash(invalid) } : f,
  )
  await assert.rejects(run({ files: bad }), (e) => e.code === '42P01')
  assert.equal(await count(b), files.length - 1)
  const preview = await run({ preview: true })
  assert.equal(preview.validation, 'passed')
  assert.equal(await count(b), files.length - 1)
  assert.equal(preview.targets[a.id].credential, 'verified')
  const order = []
  await run({ after: (s) => order.push(s.id) })
  assert.deepEqual(order, [b.id, a.id])
  await run()
  assert.equal(await count(b), files.length)
  const orchid = await add('Orchid Salon', 'orchid', files)
  assert.equal(await count(orchid), files.length)
  next(2)
  await assert.rejects(
    run({
      after: () => {
        throw Error('lost response')
      },
    }),
    /lost response/,
  )
  assert.equal(await count(a), files.length - 1)
  assert.equal(await count(b), files.length)
  await assert.rejects(
    run({
      after: (s) => {
        if (s.id === a.id) throw Error('mid-batch')
      },
    }),
    /mid-batch/,
  )
  assert.equal(await count(orchid), files.length - 1)
  await run()
  const active = (await manage(cfg, 'status')).filter((shop) => shop.status === 'active')
  assert.equal(new Set(active.map((shop) => shop.dbname)).size, 3)
  for (const s of [a, b, orchid]) {
    const registered = active.find((shop) => shop.id === s.id)
    assert.equal(registered.dbname, s.dbname)
    assert.equal(registered.version, files.at(-1).version)
    assert.equal(await count(s), files.length)
    assert.equal((await verify(cfg, s, files)).current, files.at(-1).version)
  }
  const path = 'owner/new/actions/runs/2'
  const verified = await run({ runPath: path })
  await assert.rejects(recordResult(cfg, 'mobile-published', path))
  await alter(
    "update releases set report=jsonb_set(report,'{web}',jsonb_build_object('verified',true)) where id=$1",
    [verified.id],
  )
  await assert.rejects(recordResult(cfg, 'mobile-published', path + '1'))
  const queued = await recordResult(cfg, 'mobile-queued', path)
  assert.equal(queued.mobile.android.installation, 'unknown')
  assert.equal((await alter("select 1 from cursors where component='mobile'")).rowCount, 0)
  const published = await recordResult(cfg, 'mobile-published', path)
  assert.equal(published.mobile.ios.action, 'Published')
  assert.equal(
    (await alter("select sha from cursors where component='mobile'")).rows[0].sha,
    cfg.sha,
  )
  await run({ runPath: path + '1' })
  const failed = await recordResult(cfg, 'restored', path + '1')
  assert.equal(failed.web.rollback, 'restored')
  assert.equal(failed.phase, 'failed')
  assert.deepEqual(await totals(a), baseline)
  const scratch = await alter("select 1 from pg_database where datname like 'bos_verify_%'")
  if (process.platform === 'win32') assert(scratch.rowCount >= 2)
  else assert.equal(scratch.rowCount, 0)
  await assert.rejects(
    run({ files: [...files, { sql: 'delete from salon.employees;', checksum: 'blocked' }] }),
  )
  console.log(
    'Release rehearsal passed. Temporary Git repair, mode gates, canary, three databases, history, drift, lock contention, preflight and interrupted resume.',
  )
}
