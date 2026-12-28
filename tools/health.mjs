import { settings, using, one } from '../packages/db/runtime.mjs'
import { privileged } from '../apps/worker/migrate.mjs'
const cfg = settings()
if (process.argv[2] === 'worker') {
  const worker = await using(privileged(cfg), (c) =>
    one(
      c,
      "select sha from worker_status where heartbeat>now()-interval '45 seconds' and name='main'",
    ),
  )
  if (worker?.sha !== cfg.sha) process.exitCode = 1
} else {
  const { get } = await import('node:http')
  const r = await new Promise((resolve, reject) =>
    get(
      'http://127.0.0.1:4810/api/ready',
      { headers: { host: 'api.' + cfg.base }, signal: AbortSignal.timeout(4000) },
      (res) => {
        let text = ''
        res.on('data', (b) => (text += b))
        res.on('end', () => resolve(JSON.parse(text)))
      },
    ).on('error', reject),
  )
  if (r.sha !== cfg.sha || !r.ok) process.exitCode = 1
}
