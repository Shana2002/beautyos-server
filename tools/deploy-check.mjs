import { X509Certificate, createPrivateKey } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { smsMode } from '../packages/db/sms.mjs'

// The host scripts source .env as Bash. Inspect a conservative subset without executing it.
export function checkConfig(text, target, phase) {
  const config = Object.create(null)
  const errors = []
  for (const [n, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const match = /^([A-Z][A-Z0-9_]*)=([a-zA-Z0-9_/.@:+,-]*)$/.exec(line)
    if (!match || Object.hasOwn(config, match[1])) {
      errors.push('Use one plain, unique NAME=value assignment on .env line ' + (n + 1))
      continue
    }
    config[match[1]] = match[2]
  }
  const requireValue = (key, pattern) => {
    if (!pattern.test(config[key] ?? '')) errors.push('Check ' + key + ' in .env')
  }
  if (!['staging', 'production'].includes(target) || !['bootstrap', 'release'].includes(phase)) {
    errors.push('Use node tools/deploy-check.mjs staging|production bootstrap|release')
    return { errors }
  }
  if (config.BOS_ENV !== target) errors.push('BOS_ENV must match the selected server')
  const domain = config.BOS_DOMAIN || ''
  if (
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) ||
    /(?:^|\.)(?:example\.(?:org|net|com)|invalid|localhost|test|example)$/.test(domain)
  ) {
    errors.push('Set BOS_DOMAIN to your new base domain without a scheme or wildcard')
  }
  requireValue('COMPOSE_PROJECT_NAME', /^[a-z0-9][a-z0-9_-]*$/)
  requireValue('BOS_IMAGE', /^[a-z0-9][a-z0-9_.:/@-]*$/)
  requireValue('RELEASE_SHA', /^(local|[0-9a-f]{40})$/)
  requireValue('SMTP_HOST', /^[a-zA-Z0-9.-]+$/)
  requireValue('SMTP_FROM', /^[^@]+@[^@]+$/)
  requireValue('SMTP_USER', /.+/)
  if (config.BOS_WEBSITE_HOST) {
    requireValue('BOS_WEBSITE_HOST', /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
    if (
      config.BOS_WEBSITE_HOST.endsWith('.' + domain) &&
      config.BOS_WEBSITE_HOST !== 'www.' + domain
    )
      errors.push('Use a separate website host or the reserved www host')
    requireValue('BOS_CONTACT_EMAIL', /^[^@]+@[^@]+$/)
    requireValue('BOS_AFFILIATE_EMAIL', /^[^@]+@[^@]+$/)
    if (config.BOS_SIGNUP_DAILY_LIMIT) requireValue('BOS_SIGNUP_DAILY_LIMIT', /^\d{1,6}$/)
  }
  if (config.SMS_GATEWAY_URL && smsMode({ env: target }, config.SMS_GATEWAY_URL) !== 'live')
    errors.push('Use an HTTPS SMS_GATEWAY_URL without credentials, query parameters or fragments')
  requireValue('MIGRATION_BATCH_SIZE', /^1$/)
  if (phase === 'bootstrap') {
    requireValue('BEAUTYOS_AUTO_DEPLOY', /^off$/)
  } else {
    requireValue('BOS_REPOSITORY', /^[\w.-]+\/[\w.-]+$/)
    requireValue('BOS_REPOSITORY_ID', /^[1-9]\d*$/)
    requireValue('BEAUTYOS_RELEASE_BRANCH', /^main$/)
    requireValue(
      'BEAUTYOS_AUTO_DEPLOY',
      target === 'production' ? /^enabled$/ : /^(staging|enabled)$/,
    )
    if (config.CANARY_SHOP_ID) requireValue('CANARY_SHOP_ID', /^shop_[a-f0-9]{24}$/)
  }
  return { errors, domain, sms: !!config.SMS_GATEWAY_URL }
}

export function inspectHost(root, target, phase) {
  const path = (name) => join(root, name)
  const read = (name) => {
    try {
      return readFileSync(path(name), 'utf8')
    } catch {
      return ''
    }
  }
  const text = read('.env')
  if (!text)
    return ['Run from the BeautyLedger server checkout and prepare .env as described in step 4']
  const { errors, domain, sms } = checkConfig(text, target, phase)
  if (errors.length) return errors
  for (const name of ['.env', '.local/keys', '.local/certs']) {
    try {
      if (process.platform !== 'win32' && statSync(path(name)).mode & 0o077)
        errors.push('Restrict group and other access to ' + name)
    } catch {
      errors.push('Missing ' + name)
    }
  }
  const keys = new Set()
  for (const name of ['postgres', 'runtime-1', 'backup']) {
    const value = read('.local/keys/' + name).trim()
    if (!/^[A-Za-z0-9_-]{43}$/.test(value) || keys.has(value))
      errors.push('Check the independent key file .local/keys/' + name)
    keys.add(value)
  }
  if (!read('.local/keys/smtp').trim()) errors.push('Set the SMTP password in .local/keys/smtp')
  if (sms && !read('.local/keys/sms').trim())
    errors.push('Set the gateway token in .local/keys/sms')
  try {
    const cert = new X509Certificate(read('.local/certs/fullchain.pem'))
    const key = createPrivateKey(read('.local/certs/privkey.pem'))
    if (!cert.checkPrivateKey(key)) errors.push('Certificate and private key do not match')
    if (Date.now() < cert.validFromDate.getTime() || Date.now() >= cert.validToDate.getTime())
      errors.push('Certificate is outside its validity period')
    if (
      !['admin', 'api', 'beautyos-probe'].every(
        (label) => cert.checkHost(label + '.' + domain, { subject: 'never' }) === '*.' + domain,
      )
    )
      errors.push('Certificate requires wildcard coverage for BOS_DOMAIN')
  } catch {
    errors.push('Check fullchain.pem and privkey.pem under .local/certs')
  }
  const edge = read('.local/edge/active.caddy').trim()
  if (!/^reverse_proxy (blue|green):4810$/.test(edge)) errors.push('Check .local/edge/active.caddy')
  if (phase === 'bootstrap') {
    if (
      edge.includes('green') ||
      ['current', 'desired', 'verified', 'sequence'].some((n) => existsSync(path('.local/' + n)))
    )
      errors.push('Deployment state exists. Check the active slot and use the release procedure')
  } else if (!read('.local/current').trim())
    errors.push('Missing .local/current. Verify the initial installation')
  return errors
}

if (import.meta.main) {
  const [target, phase, ...extra] = process.argv.slice(2)
  if (
    extra.length ||
    !['staging', 'production'].includes(target) ||
    !['bootstrap', 'release'].includes(phase)
  ) {
    console.error('Usage: node tools/deploy-check.mjs staging|production bootstrap|release')
    process.exitCode = 2
  } else {
    const errors = inspectHost(process.cwd(), target, phase)
    for (const error of errors) console.error('CHECK  ' + error)
    if (errors.length) process.exitCode = 1
    else
      console.log(
        'PASS  ' + target + ' ' + phase + ' local file checks. Verify live services separately.',
      )
  }
}
