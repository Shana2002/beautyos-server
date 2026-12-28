import { settings, requireThat, tx, one } from '../packages/db/runtime.mjs'
import { locked } from '../apps/worker/migrate.mjs'

const mobile = {
  'mobile-disabled': ['none', 'Disabled'],
  'mobile-skipped': ['none', 'Skipped'],
  'mobile-failed': ['none', 'Failed'],
  'mobile-queued': ['build', 'Queued for signing'],
  'mobile-published': ['update', 'Published'],
}
export async function recordResult(cfg, action, runPath) {
  requireThat(/^[a-f0-9]{40}$/.test(cfg.sha) && runPath, 409)
  return locked(cfg, (c) =>
    tx(c, async () => {
      const row = await one(
        c,
        `select id,report from releases where report->>'commit'=$1 and report->>'runPath'=$2 and report->>'preview'='false' order by started desc limit 1 for update`,
        [cfg.sha, runPath],
      )
      requireThat(row, 409)
      const r = row.report
      if (Object.hasOwn(mobile, action)) {
        requireThat(
          r.phase === 'complete' && r.web?.verified && (cfg.env === 'production' || cfg.disposable),
          409,
        )
        const [route, status] = mobile[action]
        const result = { route, action: status, installation: 'unknown' }
        r.mobile = { android: result, ios: result }
        r.changes.mobile = !['mobile-disabled', 'mobile-skipped'].includes(action)
        if (action === 'mobile-published')
          await c.query(
            "insert into cursors values('mobile',$1,now()) on conflict(component) do update set sha=$1,verified=now()",
            [cfg.sha],
          )
      } else {
        requireThat(['restored', 'required'].includes(action), 400)
        if (r.phase === 'complete') {
          r.phase = 'failed'
          r.failedAt = 'publishing'
        }
        r.web = { verified: false, rollback: action }
      }
      r.lastUpdate = new Date()
      await c.query('update releases set report=$2 where id=$1', [row.id, r])
      return r
    }),
  )
}
if (import.meta.main) await recordResult(settings(), process.argv[2], process.env.RUN_PATH)
