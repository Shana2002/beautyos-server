// Offline, one normalized export. This package is excluded from application images.
import { readFileSync, writeFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { hash, settings, id, using, tx, one, requireThat } from '../packages/db/runtime.mjs'
import { privileged, manifest, migrate } from '../apps/worker/migrate.mjs'
import { z } from 'zod'
import assert from 'node:assert/strict'
const tables =
  'employees staff_accounts customers catalog_items accounts checkout_policy shop_settings expense_categories price_requests shifts appointments appointment_slots drawer_sessions drawer_counts bank_opening deposits invoices invoice_lines transfers payments credits credit_lines bill_corrections stock_moves expenses bank_matches money_moves audit_events request_keys'.split(
    ' ',
  )
const input = z.strictObject({
  shopId: z.string().regex(/^shop_[a-z0-9]{4,40}$/),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  totals: z.strictObject({
    payments: z.string(),
    money: z.string(),
    units: z.string(),
    invoices: z.number().int(),
  }),
  sequences: z.strictObject({
    audit_events: z.string().regex(/^\d+$/),
    invoices: z.string().regex(/^\d+$/),
    transfers: z.string().regex(/^\d+$/),
  }),
  files: z.array(
    z.strictObject({
      key: z.string().regex(/^[\da-f-]{36}\/[\w.-]+$/),
      sha256: z.string().regex(/^[\da-f]{64}$/),
      mime: z.enum(['image/png', 'image/jpeg', 'application/pdf']),
    }),
  ),
})
export async function importOne(cfg, folder, approval) {
  const root = realpathSync(folder)
  const bytes = readFileSync(join(root, 'salon.json'))
  const data = input.parse(JSON.parse(bytes.toString()))
  const digest = hash(bytes)
  // Earlier exports predate correction requests. Never drop history from a newer export.
  if (
    !data.tables.bill_corrections &&
    !data.tables.audit_events?.some((e) =>
      ['request_bill_correction', 'decide_bill_correction'].includes(e.action),
    )
  )
    data.tables.bill_corrections = []
  if (
    !data.tables.shop_settings &&
    !data.tables.audit_events?.some((e) => e.action === 'shop.settings')
  )
    data.tables.shop_settings = [{ singleton: true, staff_deposits: false, revision: 1 }]
  z.array(
    z.strictObject({
      singleton: z.literal(true),
      staff_deposits: z.boolean(),
      revision: z.int().positive(),
    }),
  )
    .length(1)
    .parse(data.tables.shop_settings)
  assert.deepEqual(Object.keys(data.tables).sort(), [...tables].sort())
  const rows = data.tables
  const sum = (table, k) => rows[table].reduce((s, r) => s + BigInt(r[k]), 0n).toString()
  const totals = {
    payments: sum('payments', 'amount_cents'),
    money: sum('money_moves', 'amount_cents'),
    units: sum('stock_moves', 'units'),
    invoices: rows.invoices.length,
  }
  assert.deepEqual(totals, data.totals)
  const counts = Object.fromEntries(tables.map((k) => [k, rows[k].length]))
  const files = new Set()
  function content(f) {
    const file = realpathSync(join(root, 'objects', f.sha256))
    assert(file.startsWith(root + sep))
    const b = readFileSync(file)
    assert.equal(hash(b), f.sha256)
    return b
  }
  for (const f of data.files) {
    content(f)
    files.add(f.key)
  }
  for (const expense of rows.expenses)
    if (expense.evidence) assert(files.has(expense.evidence), 'Missing evidence')
  const report = { digest, counts, totals, objects: files.size }
  if (!approval) return report
  requireThat(approval === digest, 403)
  const code = digest.slice(0, 24),
    dbname = 'bos_import_' + code
  const dir = join(cfg.root, 'quarantine', code)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stateFile = join(dir, 'state.json')
  const state = existsSync(stateFile)
    ? JSON.parse(readFileSync(stateFile))
    : { installation: id(), digest, env: cfg.env }
  assert.equal(state.digest, digest)
  assert.equal(state.env, cfg.env)
  const s = {
    id: data.shopId,
    installation: state.installation,
    dbname: 'bos_s_' + state.installation,
  }
  const owner = 'bos_o_' + s.installation,
    login = 'bos_a_' + s.installation
  if (!existsSync(stateFile))
    writeFileSync(stateFile, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
  await using(privileged(cfg, 'postgres'), async (c) => {
    const found = await one(
      c,
      'select pg_get_userbyid(datdba) owner from pg_database where datname=$1',
      [dbname],
    )
    if (!found) {
      await tx(c, async () => {
        await c.query('create role ' + owner + ' nologin;create role ' + login + ' nologin')
      })
      await c.query('create database ' + dbname + ' owner ' + owner + ' template template0')
    } else assert.equal(found.owner, owner)
    await c.query('revoke all on database ' + dbname + ' from public')
  })
  for (const f of data.files) writeFileSync(join(dir, f.sha256), content(f), { mode: 0o600 })
  await using(privileged(cfg, dbname), async (c) => {
    await migrate(c, manifest(), cfg, s, 'offline-import', true)
    await tx(c, async () => {
      const installed = await one(c, 'select * from identity.installation for update')
      assert.equal(installed.installation_id, s.installation)
      if (await one(c, 'select 1 from identity.events where action=$1', ['import.' + digest]))
        return
      assert(
        !(await one(c, 'select 1 from salon.employees union all select 1 from salon.invoices')),
      )
      await c.query(
        'delete from salon.expense_categories;delete from salon.checkout_policy;delete from salon.shop_settings;delete from salon.accounts',
      )
      await c.query('alter table salon.money_moves disable trigger guard_cash_move')
      for (const table of tables) {
        const values =
          table === 'staff_accounts'
            ? rows[table].map(({ employee_id, email, role }) => ({
                employee_id,
                email,
                role,
                user_id: null,
              }))
            : rows[table]
        if (!values.length) continue
        const inserted = await c.query(
          'insert into salon.' +
            table +
            ' overriding system value select * from jsonb_populate_recordset(null::salon.' +
            table +
            ',$1)',
          [JSON.stringify(values)],
        )
        assert.equal(inserted.rowCount, counts[table])
      }
      await c.query('alter table salon.money_moves enable trigger guard_cash_move')
      for (const [table, col] of [
        ['audit_events', 'id'],
        ['transfers', 'attempt'],
        ['invoices', 'number'],
      ]) {
        const next = BigInt(data.sequences[table])
        const { highest } = await one(
          c,
          'select coalesce(max(' + col + '),0) highest from salon.' + table,
        )
        assert(next > BigInt(highest))
        await c.query('select setval(pg_get_serial_sequence($1,$2),$3,false)', [
          'salon.' + table,
          col,
          String(next),
        ])
      }
      for (const f of data.files)
        await c.query(
          "insert into files.objects(bucket_id,name,digest,mime) values('receipts',$1,$2,$3)",
          [f.key, f.sha256, f.mime],
        )
      const check = await one(
        c,
        'select (select count(*)::int from salon.invoices) invoices,(select coalesce(sum(amount_cents),0)::text from salon.payments) payments,(select coalesce(sum(amount_cents),0)::text from salon.money_moves) money,(select coalesce(sum(units),0)::text from salon.stock_moves) units',
      )
      assert.deepEqual(check, totals)
      await c.query('insert into identity.events(action) values($1)', ['import.' + digest])
    })
  })
  return { ...report, dbname, access: 'quarantined' }
}
if (import.meta.main)
  console.log(
    JSON.stringify(await importOne(settings(), process.argv[2], process.argv[3]), null, 2),
  )
