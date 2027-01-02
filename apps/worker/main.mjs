import { settings, using, one } from '../../packages/db/runtime.mjs'
import { manifest, privileged, release, verify, migrate, locked } from './migrate.mjs'
import { provision } from './provision.mjs'
import { deliver, deliverEnquiry, deliverAffiliateLogin } from './mail.mjs'
import { deliverSms } from './sms.mjs'
export async function tick(cfg) {
  const { job, queue, shops } = await using(privileged(cfg), async (c) => {
    await c.query(
      "insert into worker_status values('main',now(),$1) on conflict(name) do update set heartbeat=now(),sha=$1",
      [cfg.sha],
    )
    return {
      job: await one(
        c,
        "select * from jobs where failure is null and step not in ('complete','cancelled') order by updated limit 1",
      ),
      queue: await one(c, 'select * from release_queue where finished is null'),
      shops: (
        await c.query(
          `select r.*,exists(select from jobs j where j.shop=r.id and j.request->>'action'<>'adopt' and j.invitation_sent is null) awaiting_invite,
          case when w.resend_sent_at is null then w.resend_key end as pending_resend,
          w.shop is not null and w.trial_started_at is null as pending_trial,
          w.subscription_state='expired' as trial_expired
          from registry r left join web_subscription_status w on w.shop=r.id where status='active' and environment=$1`,
          [cfg.env],
        )
      ).rows,
    }
  })
  if (queue) {
    let outcome = 'failed'
    try {
      if (queue.revision === cfg.sha && Date.now() - queue.created.getTime() < 1200000) {
        await release(cfg, { preview: queue.action === 'preview' })
        outcome = 'complete'
      }
    } finally {
      await using(privileged(cfg), (c) =>
        c.query('update release_queue set finished=now(),outcome=$1 where id=$2', [
          outcome,
          queue.id,
        ]),
      )
    }
  }
  if (job?.step === 'reactivate')
    await locked(cfg, async (c) => {
      const s = await one(c, "select * from registry where id=$1 and status='incomplete'", [
        job.shop,
      ])
      const files = manifest()
      await verify(cfg, s, files)
      await using(privileged(cfg, s.dbname), (d) => migrate(d, files, cfg, s, 'reactivate'))
      const state = await verify(cfg, s, files)
      await c.query("update registry set status='active',version=$2 where id=$1", [
        s.id,
        state.current,
      ])
      await c.query("update jobs set step='complete' where id=$1", [job.id])
    })
  else if (job) await provision(cfg, job.id)
  for (const s of shops) {
    await deliver(cfg, s).catch(() =>
      console.error(JSON.stringify({ event: 'outbox_unavailable', installation: s.installation })),
    )
    if (!s.trial_expired && s.version >= '20261231000001')
      await deliverSms(cfg, s).catch(() =>
        console.error(JSON.stringify({ event: 'sms_unavailable', installation: s.installation })),
      )
  }
  await deliverEnquiry(cfg).catch(() =>
    console.error(JSON.stringify({ event: 'website_mail_unavailable' })),
  )
  await deliverAffiliateLogin(cfg).catch(() =>
    console.error(JSON.stringify({ event: 'affiliate_mail_unavailable' })),
  )
}
export function worker(cfg) {
  let active = false
  const timer = setInterval(
    async () => {
      if (active) return
      active = true
      try {
        await tick(cfg)
      } catch {
        console.error(JSON.stringify({ event: 'worker_retry' }))
      } finally {
        active = false
      }
    },
    cfg.env === 'local' ? 1500 : 10000,
  )
  return () => clearInterval(timer)
}
if (import.meta.main) {
  const stop = worker(settings())
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, stop)
}
