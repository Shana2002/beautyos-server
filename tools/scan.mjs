import { readFileSync, readdirSync, existsSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { manifest } from '../apps/worker/migrate.mjs'
import ops from '../packages/db/operations.json' with { type: 'json' }
import assert from 'node:assert/strict'
const errors = []
function scan(dir) {
  for (const f of readdirSync(dir)) {
    if (
      ['.git', '.local', '.pnpm-store', 'node_modules', 'dist', '.expo', 'android', 'ios'].includes(
        f,
      ) ||
      f === '.env'
    )
      continue
    const file = join(dir, f)
    if (lstatSync(file).isSymbolicLink()) {
      errors.push(file)
      continue
    }
    if (lstatSync(file).isDirectory()) {
      scan(file)
      continue
    }
    if (/\.(pem|jks|key|p12|dump|keystore)$/.test(file)) errors.push(file)
    if (!/\.(ts|tsx|mjs|js|json|sql|ya?ml|sh|html|css)$/.test(file)) continue
    const text = readFileSync(file, 'utf8')
    if (
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[a-zA-Z0-9]{32,}|postgres(?:ql)?:\/\/[^\s/]+:[^\s/]+@/.test(
        text,
      )
    )
      errors.push(file)
    if (
      /^(?:apps|packages|db|scripts)[\\/]/.test(file) &&
      /supabase|vercel|upstash|\.\.\/BeautyOS\/|lk\.flashsalon|service_role/i.test(text)
    )
      errors.push(file)
    if (
      /^apps[\\/](?:staff|admin)/.test(file) &&
      /PGPASSWORD|BOS_KEYS|postgresql:\/\/|process\.env\.SMTP/.test(text)
    )
      errors.push(file)
    if (file.includes('workflows'))
      for (const [, ref] of text.matchAll(/uses:\s+[^@\s]+@(\S+)/g))
        if (!/^[a-f0-9]{40}$/.test(ref)) errors.push(file)
  }
}
scan('.')
assert.deepEqual(errors, [])
const sql = manifest()
  .map((f) => f.sql)
  .join('\n')
manifest('control')
const current = new Set()
for (const [, verb, name] of sql.matchAll(
  /(create(?: or replace)?|drop) function public\.(\w+)\(/gi,
)) {
  if (verb.toLowerCase() === 'drop') current.delete(name)
  else current.add(name)
}
const names = [...current]
assert.deepEqual(names.sort(), Object.keys(ops).sort())
console.log(
  'Local source scan passed. Checked workflow pins, credentials, client boundaries and ' +
    names.length +
    ' SQL contracts.',
)
