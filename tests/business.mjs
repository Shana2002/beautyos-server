import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { ownerReport, reportTotals, reportCsv, topics } from '../packages/shared/src/reports.ts'
import { openSync, closeSync, cpSync, chmodSync } from 'node:fs'
import { randomBytes, randomInt } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'

import { names } from '../packages/db/runtime.mjs'
import { bin as binary } from '../tools/cluster.mjs'
export async function business(cfg, shop) {
  assert(cfg.disposable)
  const dir = cfg.root,
    port = String(cfg.port),
    password = cfg.readSecret('postgres'),
    bin = process.env.PG_BIN || '',
    { login, owner } = names(shop)
  function run(name, ...args) {
    const output = join(dir, 'result')
    const fd = openSync(output, 'w')
    try {
      execFileSync(binary(name), args, {
        stdio: ['ignore', fd, 'inherit'],
        windowsHide: true,
        env: { ...process.env, PGPASSWORD: password },
      })
    } finally {
      closeSync(fd)
    }
    return readFileSync(output, 'utf8').replaceAll('\r\n', '\n')
  }
  const sql = (...args) =>
    run(
      'psql',
      '-X',
      '-qAt',
      '-h',
      '127.0.0.1',
      '-p',
      port,
      '-U',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-d',
      shop.dbname,
      ...prepare(args),
    )
  function prepare(args) {
    if (args[0] === '-f') {
      const path = join(dir, 'fixture.sql')
      writeFileSync(
        path,
        readFileSync(args[1], 'utf8')
          .replaceAll('bos_runtime', login)
          .replaceAll('bos_owner', owner),
      )
      return ['-f', path]
    }
    return args
  }
  sql('-c', 'create role anon nologin')
  sql('-f', 'tests/access.sql')
  sql('-f', 'tests/phase2.sql')
  // Move the synthetic open session to an earlier business day, then run
  // two independent connections against a fresh opening for today.
  sql(
    '-c',
    'update salon.drawer_sessions set closed_at=now(),accepted_cents=opening_cents,business_date=business_date-2 where closed_at is null',
  )
  const raceFile = join(dir, 'open.sql')
  writeFileSync(
    raceFile,
    `
    begin;
    set local role ${login};
    set local beautyos.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
    do $$ begin
      perform public.open_drawer(gen_random_uuid(),'{"opening_cents":490000}');
      perform pg_sleep(0.3);
    exception when sqlstate '55000' then null;
    end $$;
    commit;`,
  )
  function device(file = raceFile) {
    return new Promise((resolve, reject) => {
      const child = spawn(
        binary('psql'),
        [
          '-X',
          '-q',
          '-d',
          shop.dbname,
          '-h',
          '127.0.0.1',
          '-p',
          port,
          '-U',
          'postgres',
          '-v',
          'ON_ERROR_STOP=1',
          '-f',
          file,
        ],
        { stdio: 'inherit', windowsHide: true, env: { ...process.env, PGPASSWORD: password } },
      )
      child.on('error', reject)
      child.on('exit', resolve)
    })
  }
  assert.deepEqual(await Promise.all([device(), device()]), [0, 0])
  assert.equal(
    sql('-c', 'select count(*) from salon.drawer_sessions where closed_at is null').trim(),
    '1',
  )
  console.log('Concurrent drawer opening passed.')
  sql('-f', 'tests/phase3.sql')
  writeFileSync(
    raceFile,
    `
    begin;
    set local role ${login};
    set local beautyos.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
    do $$ begin
      perform public.issue_invoice(gen_random_uuid(),jsonb_build_object(
        'bill',jsonb_build_object('session_id',public.drawer_status()->'session'->'id',
        'version',gen_random_uuid(),'lines',jsonb_build_array(jsonb_build_object(
          'item_id',public.catalog_snapshot()->'items'->0->'id','quantity',1,
          'list_cents',180000,'unit_cents',180000))), 'tendered_cents',180000));
      perform pg_sleep(0.3);
    exception when raise_exception then assert sqlerrm like 'Insufficient stock%';
    end $$;
    commit;`,
  )
  assert.deepEqual(await Promise.all([device(), device()]), [0, 0])
  assert.equal(
    sql(
      '-c',
      `select (select sum(units) from salon.stock_moves),
    (select count(*) from salon.invoices),(select count(*) from salon.payments),
    (select count(*) from salon.money_moves where payment_id is not null)`,
    ).trim(),
    '0|7|7|7',
  )
  console.log(
    'Cash sales, staff price adjustments, expenses, retries and concurrent last unit passed.',
  )
  console.log('Catalog, stock and drawer checks passed.')
  console.log('Database access, storage, invitation, replay and revocation tests passed.')
  sql('-f', 'tests/phase4.sql')
  writeFileSync(
    raceFile,
    `
    begin;
    set local role ${login};
    set local beautyos.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
    do $$ declare
      key uuid:=gen_random_uuid();
      payload jsonb:=jsonb_build_object(
        'day',public.checkout_settings()->'today','start','15:00',
        'customer_id',public.find_customers('Maya','search')->0->'id',
        'lines',jsonb_build_array(jsonb_build_object('item_id',public.catalog_snapshot()->'items'->1->'id',
          'employee_id',public.my_access()->'id')));
    begin
      begin
        perform public.book_visit(key,payload);
      exception when deadlock_detected then
        perform public.book_visit(key,payload);
      end;
      perform pg_sleep(0.3);
    exception when exclusion_violation then null;
    end $$;
    commit;`,
  )
  assert.deepEqual(await Promise.all([device(), device()]), [0, 0])
  assert.equal(
    sql('-c', "select count(*) from salon.appointments where status='booked'").trim(),
    '1',
  )
  console.log('Customers, shifts, concurrent bookings and appointment billing passed.')
  sql('-f', 'tests/phase5.sql')
  sql('-f', 'tests/bill-corrections.sql')
  console.log('Correction permissions, duplicate requests, approvals, credit limits and stock passed.')
  writeFileSync(
    raceFile,
    `
    begin;
    set local role ${login};
    set local beautyos.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
    do $$
    declare bill jsonb:=public.transaction_history('bills','RACE')->0;
    begin
      perform public.verify_transfer(gen_random_uuid(),jsonb_build_object(
        'invoice_id',bill->'id','transfer_id',bill#>'{transfer,id}','action','verify',
        'amount_cents',200000,'bank_entry',gen_random_uuid()));
      perform pg_sleep(0.3);
    exception when raise_exception then assert sqlerrm like 'Transfer no longer%';
    end $$;
    commit;`,
  )
  assert.deepEqual(await Promise.all([device(), device()]), [0, 0])
  assert.equal(
    sql(
      '-c',
      `select count(*),sum(m.amount_cents) from salon.transfers t
      join salon.payments p on p.transfer_id=t.id join salon.money_moves m on m.payment_id=p.id
      where t.reference='RACE' and m.account='bank'`,
    ).trim(),
    '1|200000',
  )
  console.log(
    'Transfers, concurrent verification, replacements, credits, returns and payouts passed.',
  )
  sql('-f', 'tests/phase6.sql')
  const countFile = join(dir, 'count.sql')
  const raceSession = sql(
    '-c',
    'select id from salon.drawer_sessions where closed_at is null',
  ).trim()
  const staffTransaction = `
    begin;
    set local role ${login};
    set local beautyos.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';`
  writeFileSync(
    countFile,
    staffTransaction +
      `
    do $$ begin
      perform public.count_drawer(gen_random_uuid(),'{"session_id":"${raceSession}","action":"start","revision":0}');
      perform pg_sleep(0.3);
    exception when raise_exception then assert sqlerrm like 'Drawer changed%';
    end $$;
    commit;`,
  )
  writeFileSync(
    raceFile,
    staffTransaction +
      `
    do $$ begin
      perform public.issue_invoice(gen_random_uuid(),jsonb_build_object(
        'bill',jsonb_build_object('session_id','${raceSession}','version',gen_random_uuid(),
        'lines',jsonb_build_array(jsonb_build_object('item_id',public.catalog_snapshot()#>'{items,1,id}',
        'provider',public.my_access()->'id','quantity',1,'list_cents',180000,'unit_cents',180000))),
        'tendered_cents',180000));
      perform pg_sleep(0.3);
    exception when raise_exception then assert sqlerrm like 'Cash count%';
    end $$;
    commit;`,
  )
  assert.deepEqual(await Promise.all([device(countFile), device()]), [0, 0])
  assert.equal(
    sql(
      '-c',
      `select revision from salon.drawer_sessions where id='${raceSession}'
    and ((count_cycle is null and salon.expected_cash(id)=710000)
      or (count_cycle is not null and salon.expected_cash(id)=530000))`,
    ).trim(),
    '1',
  )
  console.log(
    'Deposits, balances, recounts, closed sessions, carry-forward and count vs sale passed.',
  )
  sql('-f', 'tests/phase7.sql')
  console.log('Both owner examples, Colombo settlement cutoff, reversal and lost device passed.')
  const report = ownerReport.parse(
    JSON.parse(
      sql(
        '-c',
        `set role ${login};
      set beautyos.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
      select public.owner_report('2024-01-31',true)`,
      ),
    ),
  )
  assert.equal(reportTotals(report).remaining, 2850000)
  for (const topic of topics) assert(reportCsv(report, topic, true).includes('2024-01-31'))

  const rows = sql(
    '-c',
    `select json_build_array(p.proname,coalesce(p.proargnames,'{}'),p.proargtypes::regtype[],p.prorettype::regtype)
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prokind='f' order by p.proname`,
  )
    .trim()
    .split('\n')
  const ts = (t) => {
    const out = { uuid: 'string', text: 'string', jsonb: 'Json', boolean: 'boolean' }[t]
    assert(out, t)
    return out
  }
  const signatures = rows.map((row) => {
    const [name, args, types, ret] = JSON.parse(row)
    const params = args.length
      ? '{ ' + args.map((a, i) => a + ': ' + ts(types[i])).join(', ') + ' }'
      : 'never'
    return '      ' + name + ': { Args: ' + params + ', Returns: ' + ts(ret) + ' }'
  })
  const source = `// Generated by pnpm db:types from the migrated public schema.
export type Json = null | string | number | boolean | Json[] | { [key: string]: Json | undefined }
export type Database = {
  public: {
    Tables: Record<never, never>
    Views: Record<never, never>
    Functions: {
${signatures.join('\n')}
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}
`
  const path = 'packages/shared/src/database.ts'
  if (process.argv.includes('--types')) {
    mkdirSync('packages/shared/src', { recursive: true })
    writeFileSync(path, source)
  } else
    assert.equal(readFileSync(path, 'utf8').replaceAll('\r\n', '\n'), source, 'Run pnpm db:types')
}
