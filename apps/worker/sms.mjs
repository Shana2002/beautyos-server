import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { binding, one, requireThat, tx, using } from '../../packages/db/runtime.mjs'
import { smsMode } from '../../packages/db/sms.mjs'
import { renderSms, senderId } from '../../packages/shared/src/sms.ts'
import { privileged } from './migrate.mjs'

export async function sendGateway(url, token, message, request = fetch) {
  try {
    const response = await request(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Idempotency-Key': message.id,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(message),
    })
    if (!response.ok)
      return response.status >= 400 && response.status < 500 && response.status !== 408
        ? 'failed'
        : 'unknown'
    const result = await response.json()
    return result.accepted === true ? 'accepted' : result.accepted === false ? 'failed' : 'unknown'
  } catch {
    // A timeout may follow acceptance. Never automatically retry an uncertain submission.
    return 'unknown'
  }
}

async function preview(cfg, shop, message) {
  const dir = join(cfg.root, 'sms', shop.installation)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFile(join(dir, message.id + '.json'), JSON.stringify(message), {
    flag: 'wx',
    mode: 0o600,
  })
  return 'preview'
}

async function claim(c, now) {
  await c.query(
    "update identity.sms_queue set state='unknown' where state='sending' and attempted_at < now()-interval '5 minutes'",
  )
  const state = await one(
    c,
    `select sender,config,birthday_run is distinct from salon.business_day() as due,
    extract(hour from $1::timestamptz at time zone 'Asia/Colombo') between 9 and 17 as daytime
    from identity.sms_settings where enabled and status='approved' for update`,
    [now],
  )
  if (!state) return []
  const sender = senderId.parse(state.sender)
  if (state.daytime && state.due && state.config.birthday.on) {
    await c.query(
      `insert into identity.sms_queue(kind,source,customer_id,mobile,template)
      select 'birthday',salon.business_day()::text,id,mobile,$1 from salon.sms_contacts
      where marketing and to_char(birthday,'MM-DD')=to_char(salon.business_day(),'MM-DD')
      on conflict do nothing`,
      [state.config.birthday.text],
    )
    await c.query('update identity.sms_settings set birthday_run=salon.business_day()')
  }
  const jobs = (
    await c.query(`select q.*,c.name,c.marketing,
      to_char(c.birthday,'MM-DD')=to_char(salon.business_day(),'MM-DD') and q.source=salon.business_day()::text as today,
      q.created_at < now()-interval '24 hours' as expired
    from identity.sms_queue q left join salon.sms_contacts c on c.id=q.customer_id and c.mobile=q.mobile
    where q.state='queued' order by q.created_at,q.id limit 8 for update of q skip locked`)
  ).rows
  const ready = []
  for (const q of jobs) {
    const eligible =
      q.name &&
      !q.expired &&
      (q.kind === 'bill' ||
        (q.marketing &&
          state.config[q.kind].on &&
          (q.kind !== 'birthday' || (q.today && state.daytime))))
    await c.query('update identity.sms_queue set state=$2,attempted_at=now() where id=$1', [
      q.id,
      eligible ? 'sending' : 'cancelled',
    ])
    if (eligible) ready.push({ ...q, sender })
  }
  return ready
}

export async function deliverSms(cfg, shop, now = new Date()) {
  const mode = smsMode(cfg)
  return using(privileged(cfg, shop.dbname), async (c) => {
    await binding(c, cfg, shop)
    // Publish only a pending flag, even before a provider has been configured.
    const { status } = await one(c, 'select status from identity.sms_settings')
    const pending = status === 'pending'
    if ('sms_pending' in shop && !!shop.sms_pending !== pending)
      await using(privileged(cfg), (d) =>
        d.query(
          "update registry set sms_pending=$1 where id=$2 and installation=$3 and environment=$4 and status='active'",
          [pending, shop.id, shop.installation, cfg.env],
        ),
      )
    if (status !== 'approved' || mode === 'unavailable') return
    const token = mode === 'live' ? cfg.readSecret('sms') : null
    requireThat(mode === 'preview' || token)
    // Commit claims before any external I/O to prevent concurrent workers sending twice.
    const ready = await tx(c, () => claim(c, now))
    if (!ready.length) return
    const active = await using(privileged(cfg), (d) =>
      one(
        d,
        "select name from registry where id=$1 and installation=$2 and environment=$3 and status='active'",
        [shop.id, shop.installation, cfg.env],
      ),
    )
    const results = await Promise.all(
      ready.map(async (q) => {
        if (!active) return 'cancelled'
        const message = {
          id: q.id,
          kind: q.kind,
          sender: q.sender,
          to: q.mobile,
          text: renderSms(q.template, active.name, q.name, q.bill_number, q.total_cents),
        }
        return mode === 'preview'
          ? preview(cfg, shop, message)
          : sendGateway(process.env.SMS_GATEWAY_URL, token, message)
      }),
    )
    await c.query(
      `update identity.sms_queue q set state=r.outcome
      from unnest($1::uuid[],$2::text[]) as r(id,outcome) where q.id=r.id and q.state='sending'`,
      [ready.map((q) => q.id), results],
    )
    return results
  })
}
