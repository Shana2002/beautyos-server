import { settings, one, using, requireThat } from '../packages/db/runtime.mjs'
import {
  release,
  locked,
  privileged,
  manifest,
  migrate,
  applyBillCorrections,
  applyShopSettings,
  applyWebsite,
  applyAffiliates,
} from '../apps/worker/migrate.mjs'
import { bootstrap, issueOperator } from '../apps/worker/provision.mjs'
import { execFileSync } from 'node:child_process'
import { openSync, closeSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
export function changes(repo, previous, sha, file) {
  if (!previous) return ['database', 'api', 'worker', 'web', 'mobile']
  const out = openSync(file, 'w')
  try {
    execFileSync('git', ['diff', '--name-only', previous, sha, '--'], {
      cwd: repo,
      stdio: ['ignore', out, 'inherit'],
    })
  } finally {
    closeSync(out)
  }
  const paths = readFileSync(file, 'utf8').split(/\r?\n/)
  const components = {
    database: /^db\//,
    api: /^(apps\/api|packages\/|infra\/)/,
    worker: /^(apps\/(api|worker)|packages\/|infra\/|tools\/)/,
    web: /^(apps\/admin|packages\/shared|infra\/)/,
    mobile: /^(apps\/staff|packages\/shared)/,
  }
  return Object.entries(components)
    .filter(([, p]) => paths.some((f) => p.test(f) || /^(pnpm-|package.json)/.test(f)))
    .map(([name]) => name)
}
export function eligible({ event, ref, mode, env, branch = 'main', staged }) {
  return (
    event === 'push' &&
    ref === 'refs/heads/' + branch &&
    ['staging', 'enabled'].includes(mode) &&
    (env === 'staging' || (env === 'production' && mode === 'enabled' && staged === true))
  )
}
export async function manage(cfg, cmd = 'preview', installation, checksum) {
  if (cmd === 'apply-website') return applyWebsite(cfg, installation)
  if (cmd === 'apply-affiliates') return applyAffiliates(cfg, installation)
  if (cmd === 'apply-bill-corrections') return applyBillCorrections(cfg, installation, checksum)
  if (cmd === 'apply-shop-settings') return applyShopSettings(cfg, installation, checksum)
  if (cmd === 'bootstrap') return bootstrap(cfg)
  if (cmd === 'operator') return locked(cfg, issueOperator)
  if (cmd === 'status')
    return using(
      privileged(cfg),
      async (c) =>
        (
          await c.query(
            'select id,host,dbname,status,version,last_release from registry order by created',
          )
        ).rows,
    )
  if (cmd === 'preview') return release(cfg)
  if (cmd === 'apply') {
    requireThat(/^[a-f0-9]{40}$/.test(cfg.sha) && (!cfg.disposable || cfg.env === 'local'))
    await locked(cfg, (c) => migrate(c, manifest('control'), cfg, null, cfg.sha))
    return release(cfg, { preview: false })
  }
  throw Error('Unknown maintenance action')
}
if (import.meta.main)
  console.log(JSON.stringify(await manage(settings(), ...process.argv.slice(2)), null, 2))
