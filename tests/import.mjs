import { importOne } from '../legacy/import.mjs'
import { using, one } from '../packages/db/runtime.mjs'
import { privileged } from '../apps/worker/migrate.mjs'
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
export async function legacy(cfg, s) {
  assert(cfg.disposable)
  const dir = join(cfg.root, 'normalized')
  mkdirSync(join(dir, 'objects'), { recursive: true })
  const data = { shopId: s.id, tables: {}, sequences: {}, files: [] }
  await using(privileged(cfg, s.dbname), async (c) => {
    const list = (await c.query("select tablename from pg_tables where schemaname='salon'")).rows
    for (const { tablename: t } of list) {
      assert.match(t, /^[a-z_]+$/)
      data.tables[t] = (await c.query('select row_to_json(t) x from salon.' + t + ' t')).rows.map(
        (x) => x.x,
      )
    }
    for (const [t, col] of [
      ['transfers', 'attempt'],
      ['invoices', 'number'],
      ['audit_events', 'id'],
    ]) {
      data.sequences[t] = (
        await one(c, 'select (coalesce(max(' + col + '),0)+1)::text n from salon.' + t)
      ).n
    }
    data.files = (await c.query('select name key,digest sha256,mime from files.objects')).rows
    data.totals = await one(
      c,
      'select (select count(*)::int from salon.invoices) invoices,(select coalesce(sum(amount_cents),0)::text from salon.payments) payments,(select coalesce(sum(units),0)::text from salon.stock_moves) units,(select coalesce(sum(amount_cents),0)::text from salon.money_moves) money',
    )
  })
  for (const { sha256 } of data.files)
    copyFileSync(
      join(cfg.root, 'objects', cfg.env, s.installation, sha256),
      join(dir, 'objects', sha256),
    )
  const { bill_corrections, ...older } = data.tables
  writeFileSync(join(dir, 'salon.json'), JSON.stringify({ ...data, tables: older }))
  await assert.rejects(importOne(cfg, dir))
  const audit_events = older.audit_events.filter((e) => !e.action.endsWith('_bill_correction'))
  writeFileSync(
    join(dir, 'salon.json'),
    JSON.stringify({ ...data, tables: { ...older, audit_events } }),
  )
  assert.equal((await importOne(cfg, dir)).counts.bill_corrections, 0)
  const { shop_settings, ...beforeSettings } = data.tables
  assert.equal(shop_settings[0].staff_deposits, false)
  writeFileSync(join(dir, 'salon.json'), JSON.stringify({ ...data, tables: beforeSettings }))
  await assert.rejects(importOne(cfg, dir))
  beforeSettings.audit_events = beforeSettings.audit_events.filter(
    (e) => e.action !== 'shop.settings',
  )
  writeFileSync(join(dir, 'salon.json'), JSON.stringify({ ...data, tables: beforeSettings }))
  assert.equal((await importOne(cfg, dir)).counts.shop_settings, 1)
  writeFileSync(join(dir, 'salon.json'), JSON.stringify(data))
  const preview = await importOne(cfg, dir)
  const imported = await importOne(cfg, dir, preview.digest)
  assert.deepEqual(imported, await importOne(cfg, dir, preview.digest))
  assert.equal(imported.totals.invoices, 5)
  assert.equal(imported.counts.bill_corrections, 1)
  assert.equal(bill_corrections[0].state, 'approved')
  console.log(
    'Offline normalized import and resume matched the original invoice, payments, movements, stock and file checksum.',
  )
}
