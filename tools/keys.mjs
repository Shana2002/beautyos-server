import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { token } from '../packages/db/runtime.mjs'
for (const dir of ['keys', 'edge', 'certs'])
  mkdirSync('.local/' + dir, { recursive: true, mode: 0o700 })
for (const name of ['runtime-1', 'postgres', 'backup', 'smtp', 'sms']) {
  const f = '.local/keys/' + name
  if (!existsSync(f))
    writeFileSync(f, ['smtp', 'sms'].includes(name) ? '' : token(), { flag: 'wx', mode: 0o600 })
}
if (!existsSync('.local/edge/active.caddy'))
  writeFileSync('.local/edge/active.caddy', 'reverse_proxy blue:4810\n')
