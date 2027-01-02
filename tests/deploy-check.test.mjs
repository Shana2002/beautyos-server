import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkConfig, inspectHost } from '../tools/deploy-check.mjs'

const env = readFileSync('.env.example', 'utf8')
  .replace('stage.beautyos.example.com', 'stage.salon-demo.dev')
  .replace('SMTP_HOST=', 'SMTP_HOST=mail.salon-demo.dev')
  .replace('SMTP_USER=', 'SMTP_USER=dev')
  .replace('SMTP_FROM=', 'SMTP_FROM=dev@salon-demo.dev')
const release = env
  .replace('BOS_REPOSITORY=', 'BOS_REPOSITORY=studio/new')
  .replace('BOS_REPOSITORY_ID=', 'BOS_REPOSITORY_ID=123')
  .replace('AUTO_DEPLOY=off', 'AUTO_DEPLOY=staging')
test('First installation and automatic delivery have separate environment checks', () => {
  assert.deepEqual(checkConfig(env, 'staging', 'bootstrap').errors, [])
  assert.deepEqual(checkConfig(release, 'staging', 'release').errors, [])
  assert.ok(checkConfig(env, 'staging', 'release').errors.length)
  assert.ok(checkConfig(release, 'staging', 'bootstrap').errors.length)
  assert.ok(checkConfig(release, 'production', 'release').errors.length)
  const live = release.replace('BOS_ENV=staging', 'BOS_ENV=production')
  assert.ok(checkConfig(live, 'production', 'release').errors.length)
  assert.deepEqual(
    checkConfig(live.replace('AUTO_DEPLOY=staging', 'AUTO_DEPLOY=enabled'), 'production', 'release')
      .errors,
    [],
  )
  assert.ok(
    checkConfig(
      env.replace('stage.salon-demo.dev', 'stage.beautyos.example.com'),
      'staging',
      'bootstrap',
    ).errors.length,
  )
})

test('Public website hosting requires a dedicated origin and both notification inboxes', () => {
  const site = env.replace('BOS_WEBSITE_HOST=', 'BOS_WEBSITE_HOST=site.salon-demo.dev')
  assert.equal(checkConfig(site, 'staging', 'bootstrap').errors.length, 2)
  const ready = site
    .replace('BOS_CONTACT_EMAIL=', 'BOS_CONTACT_EMAIL=contact@example.test')
    .replace('BOS_AFFILIATE_EMAIL=', 'BOS_AFFILIATE_EMAIL=affiliate@example.test')
  assert.deepEqual(checkConfig(ready, 'staging', 'bootstrap').errors, [])
  const bad = ready.replace('site.salon-demo.dev', 'admin.stage.salon-demo.dev')
  assert.ok(checkConfig(bad, 'staging', 'bootstrap').errors.length)
})
test('Host inspection never executes or prints values from a malformed environment file', () => {
  const input = env + '\nSMTP_USER=redacted-value\nFOO=$(echo redacted-value)\n'
  const { errors } = checkConfig(input, 'staging', 'bootstrap')
  assert.equal(errors.length, 2)
  assert.doesNotMatch(errors.join(' '), /redacted-value/)
})

test('Host inspection detects missing secrets, invalid TLS and prior deployment state without changing them', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bos-deploy-check-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, '.local', 'edge'), { recursive: true })
  writeFileSync(join(root, '.env'), env, { mode: 0o600 })
  writeFileSync(join(root, '.local', 'edge', 'active.caddy'), 'reverse_proxy green:4810')
  writeFileSync(join(root, '.local', 'current'), 'previous-image')
  const result = inspectHost(root, 'staging', 'bootstrap').join(' ')
  assert.match(result, /Deployment state exists/)
  assert.match(result, /fullchain.pem/)
  assert.match(result, /keys\/smtp/)
  assert.equal(readFileSync(join(root, '.local', 'current'), 'utf8'), 'previous-image')
})
