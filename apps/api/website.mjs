import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { hash, one, tx, requireThat, seal, open } from '../../packages/db/runtime.mjs'
import { shopName, slug } from '../../packages/shared/src/shop.ts'
import { cookie, readCookie } from './auth.mjs'
import { queueInvite } from './mail.mjs'
import { reserve } from './registration.mjs'
import {
  affiliateRoutes,
  affiliateCommand,
  affiliateSession,
  dashboard,
  prices,
  program,
  referralCode,
  validateReferral,
} from './affiliates.mjs'

const terms = 'demo-v1'
const email = z.string().trim().toLowerCase().pipe(z.email().max(254))
const line = (size) =>
  z
    .string()
    .trim()
    .min(1)
    .max(size)
    .regex(/^[^\x00-\x1f<>]+$/)
const message = z
  .string()
  .trim()
  .min(1)
  .max(2500)
  .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f]+$/)
const signup = z.strictObject({
  owner: z.strictObject({
    fullName: line(100),
    email,
    mobile: z
      .string()
      .trim()
      .max(24)
      .regex(/^\+?[0-9][0-9 ()-]+$/)
      .refine((v) => /^\d{7,15}$/.test(v.replace(/\D/g, ''))),
  }),
  company: z.strictObject({
    name: shopName,
    slug,
    city: line(100),
    address: line(240).optional(),
    legalName: line(160).optional(),
  }),
  billing: z.strictObject({ plan: z.enum(['monthly', 'annual']), name: line(120), email }),
  acceptedTermsVersion: z.literal(terms),
  referralCode: referralCode.optional(),
})
const contact = z.strictObject({ name: line(100), email, topic: line(100), message })
const affiliate = z.strictObject({
  fullName: line(100),
  email,
  country: line(80),
  profileUrl: z
    .url({ protocol: /^https?$/ })
    .max(500)
    .optional(),
  message,
})
export const websiteRoutes = [
  ['GET', '/api/plans', 'plans'],
  ['POST', '/api/registrations', 'registerSalon', signup],
  ['GET', '/api/registrations/current', 'registrationStatus'],
  ['POST', '/api/registrations/current/resend', 'resendInvitation', z.strictObject({})],
  ['POST', '/api/contact', 'contact', contact],
  ['POST', '/api/affiliate-applications', 'affiliate', affiliate],
  ...affiliateRoutes,
]
const statusLifetime = 86400

// Keep the browser capability separate from operator and salon credentials.
function currentShop(cfg, req) {
  try {
    const ticket = open(cfg, 'website-status', readCookie(cfg, req, 'registration'))
    if (ticket.expires > Date.now()) return ticket.shop
  } catch {
    // Invalid, expired and missing capabilities all get the same response.
  }
  requireThat(false, 401)
}

async function register(c, cfg, key, input) {
  await c.query('select pg_advisory_xact_lock(280012)')
  const existing = await one(
    c,
    'select shop,accepted_at,details=$2::jsonb as same from web_subscriptions where request_hash=$1',
    [key, input],
  )
  if (existing) {
    requireThat(existing.same, 409)
    return existing
  }
  const capacity = await one(
    c,
    `select count(*)::int as total,
    count(*) filter (where details->'owner'->>'email'=$1 and accepted_at>now()-interval '1 hour')::int as recent
    from web_subscriptions where accepted_at>now()-interval '24 hours'`,
    [input.owner.email],
  )
  requireThat(capacity.total < (cfg.signupDailyLimit ?? 20) && capacity.recent < 3, 429)
  await validateReferral(c, input)
  const job = randomUUID()
  const shop = await reserve(c, cfg, job, {
    name: input.company.name,
    slug: input.company.slug,
    owner: input.owner.email,
    environment: cfg.env,
    region: 'primary',
    action: 'create',
  })
  const plan = input.billing.plan
  await c.query("insert into audit(action,shop) values('website.queued',$1)", [shop])
  return one(
    c,
    `insert into web_subscriptions(shop,job,request_hash,details,plan,amount_cents,affiliate_code)
    values($1,$2,$3,$4,$5,$6,$7) returning shop,accepted_at`,
    [shop, job, key, input, plan, prices[plan], input.referralCode],
  )
}

async function enquiry(c, kind, key, input) {
  const result = await c.query(
    `insert into web_enquiries(kind,request_hash,details)
    values($1,$2,$3) on conflict(request_hash) do nothing`,
    [kind, key, input],
  )
  if (!result.rowCount)
    requireThat(
      await one(
        c,
        'select 1 from web_enquiries where kind=$1 and request_hash=$2 and details=$3::jsonb',
        [kind, key, input],
      ),
      409,
    )
  return { status: 'received' }
}

async function status(c, cfg, shop, lock) {
  const s = await one(
    c,
    `select r.*, j.step,j.failure,j.invitation_sent,w.details->'owner'->>'email' as owner_email,
    w.trial_started_at,w.resend_key,w.resend_requested_at,w.resend_sent_at,
    coalesce(w.resend_requested_at,j.invitation_sent,w.accepted_at) <= now()-interval '1 minute' as cooled
    from web_subscriptions w join registry r on r.id=w.shop join jobs j on j.id=w.job
    where w.shop=$1 and r.environment=$2` + (lock ? ' for update of w' : ''),
    [shop, cfg.env],
  )
  requireThat(s && s.status !== 'deleted', 404)
  return s
}
function progress(s) {
  const sent = s.resend_key ? s.resend_sent_at : s.invitation_sent
  const state =
    s.failure || !['active', 'incomplete'].includes(s.status)
      ? 'needs_attention'
      : s.trial_started_at
        ? 'activated'
        : s.step !== 'complete'
          ? 'setting_up'
          : sent
            ? 'invitation_sent'
            : 'sending_invitation'
  return {
    status: state,
    salon: s.name,
    recipient: s.owner_email.slice(0, 1) + '***@' + s.owner_email.split('@')[1],
    canResend: s.cooled && ['invitation_sent', 'sending_invitation'].includes(state),
  }
}

async function resend(c, cfg, db, s, key) {
  if (s.resend_key === key) return progress(s)
  requireThat(
    s.status === 'active' && s.step === 'complete' && !s.failure && !s.trial_started_at,
    409,
  )
  requireThat(s.cooled, 429)
  const queued = await db.run(s, async (d) => {
    if (await one(d, 'select 1 from identity.users where email=$1', [s.owner_email])) return null
    return queueInvite(d, cfg, s, s.owner_email, 'invite', 'owner-' + s.id + '-' + key, true)
  })
  if (queued === null) return { status: 'use_account_recovery', canResend: false }
  // A late retry of a superseded request must not replace the newest delivery status.
  if (!queued) return progress(s)
  await c.query(
    `update web_subscriptions set resend_key=$2,resend_requested_at=now(),resend_sent_at=null
    where shop=$1`,
    [s.id, key],
  )
  return { status: 'sending_invitation', canResend: false }
}

export function website(app, cfg, db) {
  const host = cfg.websiteHost || (cfg.env === 'local' ? 'www.' + cfg.base : '')
  requireThat(
    !host ||
      (/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(host) &&
        (!host.endsWith('.' + cfg.base) || host === 'www.' + cfg.base)),
    400,
    'Invalid website host',
  )
  for (const [method, url, action, schema] of websiteRoutes) {
    app.route({
      method,
      url,
      bodyLimit: 16384,
      exposeHeadRoute: false,
      config: { website: true },
      handler: async (req, reply) => {
        if (action === 'plans')
          return {
            currency: 'LKR',
            plans: Object.entries(prices).map(([id, amountCents]) => ({ id, amountCents })),
            trialDays: 7,
            smsIncluded: false,
            paymentMode: 'demo',
            dueTodayCents: 0,
            salonDomain: cfg.base,
            termsVersion: terms,
          }
        if (action === 'registrationStatus')
          return progress(await status(db.control, cfg, currentShop(cfg, req), false))
        if (action === 'affiliateProgram') return program
        if (action === 'affiliateDashboard') return dashboard(db.control, cfg, req)
        const input = schema.parse(req.body)
        const requestId = z.uuidv4().parse(req.headers['idempotency-key']).toLowerCase()
        const key = hash(requestId)
        const c = await db.control.connect()
        try {
          const result = await tx(c, async () => {
            if (action === 'registerSalon') return register(c, cfg, key, input)
            if (url.startsWith('/api/affiliate/'))
              return affiliateCommand(c, cfg, req, action, input, key)
            if (action === 'resendInvitation')
              return resend(
                c,
                cfg,
                db,
                await status(c, cfg, currentShop(cfg, req), true),
                requestId,
              )
            return enquiry(c, action, key, input)
          })
          if (action !== 'registerSalon') {
            reply.code(202)
            if ('credential' in result) return affiliateSession(cfg, reply, result.credential)
            return result
          }
          const expires = result.accepted_at.getTime() + statusLifetime * 1000
          requireThat(expires > Date.now(), 409)
          cookie(
            cfg,
            reply,
            'registration',
            seal(cfg, 'website-status', { shop: result.shop, expires }),
            Math.ceil((expires - Date.now()) / 1000),
          )
          reply.code(202)
          return { status: 'pending' }
        } finally {
          c.release()
        }
      },
    })
  }
  return host
}
