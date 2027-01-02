import Fastify from 'fastify'
import { z } from 'zod'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises'
import { one, pools, settings, requireThat, hash, id } from '../../packages/db/runtime.mjs'
import { logoFile, selector } from '../../packages/shared/src/shop.ts'
import ops from '../../packages/db/operations.json' with { type: 'json' }
import { auth, principal, employeeMail } from './auth.mjs'
import { operator, config, shopActivation } from './operator.mjs'
import { manageSms } from './sms.mjs'
import { website } from './website.mjs'
const max = 5 * 1024 * 1024
function mime(bytes) {
  if (bytes.length < 10) return ''
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png'
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg'
  if (bytes.subarray(0, 5).toString() === '%PDF-') return 'application/pdf'
  return ''
}
async function evidence(c, cfg, s, a, req, reply) {
  const upload = req.url.startsWith('/api/v1/evidence/upload')
  const key = upload ? req.query.key : req.body.key
  requireThat(typeof key === 'string' && /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(key))
  requireThat(key.startsWith(a.user_id + '/') || (!upload && a.member.role === 'admin'), 403)
  const path = join(cfg.root, 'objects', cfg.env, s.installation)
  if (upload) {
    const bytes = req.body,
      type = mime(bytes)
    requireThat(
      Buffer.isBuffer(bytes) && bytes.length <= max && type && type === req.headers['content-type'],
      415,
    )
    const digest = hash(bytes)
    const tmp = join(path, '.' + id())
    await mkdir(path, { recursive: true, mode: 0o700 })
    await writeFile(tmp, bytes, { mode: 0o600, flag: 'wx' })
    await rename(tmp, join(path, digest))
    await c.query(
      "insert into files.objects(bucket_id,name,digest,mime) values('receipts',$1,$2,$3) on conflict do nothing",
      [key, digest, type],
    )
    const existing = await one(
      c,
      "select digest from files.objects where bucket_id='receipts' and name=$1",
      [key],
    )
    requireThat(existing?.digest === digest, 422)
    return { key }
  }
  const file = await one(
    c,
    "select digest,mime from files.objects where bucket_id='receipts' and name=$1",
    [key],
  )
  requireThat(file && /^[a-f0-9]{64}$/.test(file.digest), 404)
  const bytes = await readFile(join(path, file.digest))
  requireThat(hash(bytes) === file.digest, 503)
  reply.type(file.mime).header('Content-Disposition', 'attachment')
  return bytes
}
export function server(cfg = settings()) {
  const app = Fastify({
    logger: false,
    trustProxy: false,
    requestTimeout: 25000,
    bodyLimit: max,
    connectionTimeout: 30000,
  })
  const db = pools(cfg),
    limits = new Map()
  app.decorate('lookupHost', (host) =>
    one(db.control, 'select status from registry where host=$1 and environment=$2', [
      host,
      cfg.env,
    ]),
  )
  app.addHook('onClose', async () => db.close())
  app.setErrorHandler((err, req, reply) => {
    const sql = typeof err.code === 'string' && /^[A-Z0-9]{5}$/.test(err.code)
    const status =
      err instanceof z.ZodError
        ? 400
        : err.statusCode ||
          (sql
            ? err.code === '42501'
              ? 403
              : err.code === '23505'
                ? 409
                : /^(22|23|40|55|P0)/.test(err.code)
                  ? 422
                  : 503
            : 500)
    if (cfg.disposable && status >= 500)
      console.error('Fixture failure', err.code, err.message, err.where)
    if (status === 402)
      return reply.code(402).send({
        code: 'TRIAL_EXPIRED',
        message: 'Salon access has expired. Contact BeautyLedger to activate or renew a plan.',
      })
    reply.code(Number(status)).send({
      code: sql ? err.code : status === 401 ? 'SESSION' : 'DENIED',
      message: sql && err.code === 'P0001' ? err.message : 'Request unavailable',
    })
  })
  app.addContentTypeParser(
    ['application/pdf', 'image/png', 'image/jpeg'],
    { parseAs: 'buffer', bodyLimit: max },
    (_req, body, done) => done(null, body),
  )
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
    const host = req.headers.host || ''
    requireThat(
      /^[a-z0-9.-]+(:\d{1,5})?$/.test(host) && (!host.includes(':') || cfg.env === 'local'),
      404,
    )
    if (req.headers.origin)
      requireThat(req.headers.origin === (cfg.env === 'local' ? 'http://' : 'https://') + host, 403)
    const publicRoute = req.routeOptions.config?.website === true
    requireThat(publicRoute === (!!websiteHost && req.hostname === websiteHost), 404)
    if (publicRoute && req.method === 'POST') {
      requireThat(req.headers.origin, 403)
      requireThat(/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''), 400)
    }
    if (req.method === 'POST' && !req.url.startsWith('/api/mobile/'))
      requireThat(req.headers['x-beautyos'] === '1', 403)
    const sensitive =
      (publicRoute && req.method === 'POST') ||
      /auth\/(login|link|recover|verify)|mobile\/resolve/.test(req.url) ||
      (req.url.startsWith('/api/operator') &&
        (req.headers.authorization ||
          req.routeOptions.url === '/api/operator/login' ||
          req.routeOptions.url === '/api/operator/account'))
    if (sensitive) {
      const now = Date.now()
      if (limits.size > 2000) for (const [k, v] of limits) if (v.expires <= now) limits.delete(k)
      const key = [
        req.ip,
        host,
        req.url.split('?')[0],
        host === 'api.' + cfg.base && req.url.includes('/auth/')
          ? String(req.headers['x-installation'] || '').slice(0, 90)
          : '',
      ].join('|')
      let b = limits.get(key)
      if (!b || b.expires <= now) {
        requireThat(limits.size < 5000, 429)
        b = { expires: now + 60000, count: 0 }
        limits.set(key, b)
      }
      requireThat(++b.count <= 15, 429)
    }
  })
  const websiteHost = website(app, cfg, db)
  const api = (req) =>
    req.hostname === 'api.' + cfg.base ||
    (cfg.env === 'local' && /^(127\.0\.0\.1|10\.0\.2\.2|192\.168\.\d+\.\d+)$/.test(req.hostname))
  async function find(req, mobile = false) {
    const selector = req.headers['x-installation']
    const s = await one(
      db.control,
      `select r.*, w.details->'owner'->>'email' as trial_email,w.trial_started_at,
       w.trial_ends_at, w.paid_until, w.subscription_state='expired' as trial_expired,
       w.plan, w.amount_cents
       from registry r left join web_subscription_status w on w.shop=r.id where r.environment=$1 and ` +
        (mobile ? "r.environment||'.'||r.id||'.'||r.installation=$2" : 'r.host=$2'),
      [cfg.env, mobile ? selector : req.hostname],
    )
    requireThat(s, 404)
    requireThat(s.status === 'active', 403)
    if (selector) requireThat(selector === [cfg.env, s.id, s.installation].join('.'), 403)
    return s
  }
  app.get('/api/ready', async (req) => {
    if (!api(req) && req.hostname !== 'admin.' + cfg.base) await find(req)
    const worker = await one(
      db.control,
      "select sha from worker_status where name='main' and heartbeat>now()-interval '1 minute'",
    )
    return { ok: true, sha: cfg.sha, worker: worker?.sha || null, protocol: 1 }
  })
  app.get('/api/shop-config', async (req) => config(cfg, await find(req)))
  app.post('/api/mobile/resolve', async (req) => {
    requireThat(api(req), 404)
    const code = selector.parse(req.body.code)
    const s = await one(db.control, 'select * from registry where environment=$1 and code=$2', [
      cfg.env,
      code,
    ])
    requireThat(s, 404)
    requireThat(s.status === 'active', 403)
    return config(cfg, s)
  })
  app.get('/api/branding/:installation/:file', async (req, reply) => {
    const { installation, file } = req.params
    requireThat(api(req) && /^[a-f0-9]{24}$/.test(installation) && logoFile.test(file), 404)
    const shop = await one(
      db.control,
      "select branding from registry where installation=$1 and environment=$2 and status='active'",
      [installation, cfg.env],
    )
    requireThat(shop, 404)
    // Keep previews of preinstalled files working, but only publish the current uploaded logo.
    if (/^logo-[a-f0-9]{64}\.png$/i.test(file))
      requireThat(shop.branding.logoUrl?.endsWith('/' + file), 404)
    const bytes = await readFile(join(cfg.root, 'branding', installation, file)).catch((e) => {
      if (e.code === 'ENOENT') requireThat(false, 404)
      throw e
    })
    reply.type('image/' + (file.endsWith('jpg') ? 'jpeg' : file.split('.').pop()))
    return bytes
  })
  if (cfg.env === 'local')
    app.get('/api/operator-demo/available', async (req) => {
      requireThat(req.hostname === 'admin.' + cfg.base, 403)
      return { available: !(await one(db.control, "select 1 from operators where kind='account'")) }
    })
  for (const url of [
    '/api/operator',
    '/api/operator-demo',
    '/api/operator/login',
    '/api/operator/account',
  ])
    app.route({
      method: url.startsWith('/api/operator/') ? 'POST' : ['GET', 'POST'],
      url,
      handler: async (req, reply) => {
        requireThat(req.hostname === 'admin.' + cfg.base, 403)
        return operator(cfg, db.control, req, reply)
      },
    })
  async function dispatch(req, reply) {
    const mobile = api(req)
    let s = await find(req, mobile)
    const [group, op] = req.url.split('?')[0].slice(8).split('/')
    let verifiedAt
    const run = async () =>
      db.run(s, async (c) => {
        if (group === 'auth')
          return auth(c, cfg, s, req, reply, mobile, op, (at) => {
            verifiedAt = at
          })
        const a = await principal(c, cfg, s, req, mobile)
        if (s.trial_email && !(group === 'operations' && op === 'my_access')) {
          requireThat(!s.trial_expired, 402)
          requireThat(s.trial_started_at, 403)
        }
        requireThat(a.member.role !== 'mfa' || (group === 'operations' && op === 'my_access'), 403)
        // Receipt uploads use the account ID, not the employee ID returned by my_access.
        if (!mobile && group === 'operations' && op === 'my_access' && a.member.role !== 'mfa')
          reply.header('X-Account-Id', a.user_id)
        if (group === 'employees') return employeeMail(c, cfg, s, a, req.body)
        if (group === 'sms') return manageSms(c, cfg, s, a, req.body)
        if (group === 'evidence') return evidence(c, cfg, s, a, req, reply)
        if (group === 'calendar') return one(c, 'select revision from public.calendar_revision')
        requireThat(group === 'operations' && Object.hasOwn(ops, op), 404)
        const keys = ops[op],
          args = req.body
        requireThat(
          args &&
            typeof args === 'object' &&
            !Array.isArray(args) &&
            Object.keys(args).length === keys.length &&
            keys.every((k) => Object.hasOwn(args, k)),
        )
        if (keys.includes('request_key')) z.uuid().parse(args.request_key)
        const params = keys.map((k) =>
          args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k],
        )
        const result = await one(
          c,
          'select public.' + op + '(' + keys.map((_, i) => '$' + (i + 1)).join(',') + ') as data',
          params,
        )
        const webAdmin = !mobile && a.member.role === 'admin'
        if (op === 'shop_settings' && webAdmin)
          return { ...result.data, activation: await shopActivation(s.code) }
        if (op === 'my_access' && s.trial_started_at && a.member.role !== 'mfa') {
          return {
            ...result.data,
            ...(webAdmin && { paymentPlan: { cycle: s.plan, amountCents: s.amount_cents } }),
            ...(s.paid_until ? { paidUntil: s.paid_until } : { trialEndsAt: s.trial_ends_at }),
            trialExpired: s.trial_expired,
          }
        }
        return result.data
      })
    let result = await run()
    // Only a committed owner verification starts the trial. The worker can replay this event.
    if (verifiedAt)
      await db.control.query(
        'update web_subscriptions set trial_started_at=$2 where shop=$1 and trial_started_at is null',
        [s.id, verifiedAt],
      )
    if (group === 'calendar') {
      for (let i = 0; i < 5 && result?.revision === req.body.revision; i++) {
        await delay(2000)
        if (reply.raw.destroyed) return
        const fresh = await find(req, mobile)
        requireThat(fresh.epoch === s.epoch, 401)
        s = fresh
        result = await run()
      }
    }
    if (group === 'evidence' && op === 'download') return result
    if (reply.statusCode >= 400) return result
    return reply.type('application/json').send(JSON.stringify(result ?? null))
  }
  for (const op of Object.keys(ops)) app.post('/api/v1/operations/' + op, dispatch)
  for (const op of [
    'login',
    'logout',
    'refresh',
    'link',
    'recover',
    'password',
    'factors',
    'enroll',
    'verify',
  ])
    app.post('/api/v1/auth/' + op, dispatch)
  for (const path of [
    'employees/mail',
    'sms/manage',
    'evidence/upload',
    'evidence/download',
    'calendar/subscribe',
  ])
    app.post('/api/v1/' + path, dispatch)
  return app
}
if (import.meta.main) {
  const app = server()
  await app.listen({ host: process.env.LISTEN_HOST || '127.0.0.1', port: 4810 })
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void app.close())
}
