import pg from 'pg'
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
export const token = () => randomBytes(32).toString('base64url')
export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const id = () => randomBytes(12).toString('hex')
export function requireThat(ok, status = 400, message = 'Invalid request') {
  if (!ok) throw Object.assign(Error(message), { statusCode: status })
}
export function settings() {
  const env = process.env.BOS_ENV || 'local',
    base = process.env.BOS_DOMAIN || 'localhost'
  requireThat(
    ['local', 'staging', 'production'].includes(env) &&
      /^[a-z0-9.-]+$/.test(base) &&
      (env === 'local' || base.includes('.')),
  )
  const root = process.env.BOS_DATA || (env === 'local' ? '.local/dev' : '.local/' + env)
  const readSecret = (name) =>
    readFileSync(join(process.env.BOS_KEYS || root + '/keys', name), 'utf8').trim()
  return {
    env,
    base,
    websiteHost: process.env.BOS_WEBSITE_HOST || undefined,
    signupDailyLimit: Number(process.env.BOS_SIGNUP_DAILY_LIMIT || 20),
    contactInbox: process.env.BOS_CONTACT_EMAIL || undefined,
    affiliateInbox: process.env.BOS_AFFILIATE_EMAIL || undefined,
    root,
    readSecret,
    sha: process.env.RELEASE_SHA || 'local',
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(
      process.env.PGPORT ||
        (env === 'local' && existsSync(root + '/port')
          ? readFileSync(root + '/port', 'utf8')
          : 5432),
    ),
    webPort: process.env.WEB_PORT || '5173',
  }
}
export function seal(cfg, label, data) {
  const iv = randomBytes(12),
    version = process.env.BOS_KEY_VERSION || '1'
  const cipher = createCipheriv(
    'aes-256-gcm',
    Buffer.from(cfg.readSecret('runtime-' + version), 'base64url'),
    iv,
  )
  cipher.setAAD(Buffer.from(cfg.env + '/' + label))
  const bytes = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()])
  return [
    version,
    iv.toString('base64url'),
    bytes.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
  ].join('.')
}
export function open(cfg, label, value) {
  const [v, iv, body, tag] = value.split('.')
  requireThat(/^\d+$/.test(v))
  const cipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(cfg.readSecret('runtime-' + v), 'base64url'),
    Buffer.from(iv, 'base64url'),
  )
  cipher.setAAD(Buffer.from(cfg.env + '/' + label))
  cipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return JSON.parse(
    Buffer.concat([cipher.update(Buffer.from(body, 'base64url')), cipher.final()]).toString(),
  )
}
export function vault(cfg, key, create = false) {
  requireThat(/^[a-z0-9_]{1,64}$/.test(key))
  const dir = join(cfg.root, 'vault'),
    file = join(dir, key)
  if (create && !existsSync(file)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const tmp = file + '.' + id()
    writeFileSync(tmp, seal(cfg, key, token()), { mode: 0o600 })
    renameSync(tmp, file)
  }
  return open(cfg, key, readFileSync(file, 'utf8'))
}
export function connection(cfg, user, database, password) {
  return {
    host: cfg.host,
    port: cfg.port,
    user,
    password,
    database,
    connectionTimeoutMillis: 4000,
    statement_timeout: 12000,
    idle_in_transaction_session_timeout: 15000,
    application_name: 'beautyos',
  }
}
export async function using(options, fn) {
  const c = new pg.Client(options)
  await c.connect()
  try {
    return await fn(c)
  } finally {
    await c.end()
  }
}
export async function tx(c, fn) {
  await c.query('begin')
  try {
    const result = await fn(c)
    await c.query('commit')
    return result
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  }
}
export async function one(c, sql, values = []) {
  return (await c.query(sql, values)).rows[0]
}
export function names(s) {
  requireThat(/^[a-f0-9]{24}$/.test(s.installation) && s.dbname === 'bos_s_' + s.installation)
  return { owner: 'bos_o_' + s.installation, login: 'bos_a_' + s.installation, db: s.dbname }
}
export function runtime(cfg, s) {
  const { login, db } = names(s)
  return connection(cfg, login, db, vault(cfg, s.secret_ref))
}
export async function binding(c, cfg, s) {
  const row = await one(c, 'select *,current_database() as db from identity.installation')
  requireThat(
    row &&
      row.environment === cfg.env &&
      s.environment === cfg.env &&
      row.shop_id === s.id &&
      row.installation_id === s.installation &&
      row.db === s.dbname,
    403,
    'Installation mismatch',
  )
}
export function pools(cfg) {
  const map = new Map()
  const control = new pg.Pool({
    ...connection(cfg, 'bos_control_api', 'bos_control', vault(cfg, 'control')),
    max: 4,
  })
  control.on('error', () => {})
  async function evict(all = false) {
    for (const [k, x] of map)
      if (all || (!x.busy && Date.now() - x.time > 30000)) {
        map.delete(k)
        await x.pool.end()
      }
  }
  const timer = setInterval(() => void evict(), 15000)
  timer.unref()
  return {
    control,
    async close() {
      clearInterval(timer)
      await evict(true)
      await control.end()
    },
    async run(s, fn) {
      const key = s.installation + '-' + s.secret_ref
      if (!map.has(key)) {
        if (map.size >= 12) {
          const old = [...map.entries()]
            .filter(([, x]) => !x.busy)
            .sort((a, b) => a[1].time - b[1].time)[0]
          requireThat(old, 503)
          map.delete(old[0])
          void old[1].pool.end()
        }
        const pool = new pg.Pool({ ...runtime(cfg, s), max: 3, idleTimeoutMillis: 20000 })
        pool.on('error', () => {})
        map.set(key, { pool, busy: 0, time: Date.now() })
      }
      const x = map.get(key)
      requireThat(x.busy < 12, 503)
      x.busy++
      try {
        const c = await x.pool.connect()
        try {
          return await tx(c, async () => {
            await binding(c, cfg, s)
            return fn(c)
          })
        } finally {
          c.release()
        }
      } finally {
        x.busy--
        x.time = Date.now()
      }
    },
  }
}
