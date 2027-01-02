import { z } from 'zod'
import { hash, id, one, requireThat, seal, token } from '../../packages/db/runtime.mjs'
import { cookie, readCookie } from './auth.mjs'

export const prices = { monthly: 400000, annual: 3600000 }
const rateBps = 1250
export const program = {
  currency: 'LKR',
  rateBps,
  smsIncluded: false,
  plans: Object.entries(prices).map(([id, amountCents]) => ({
    id,
    amountCents,
    commissionCents: Math.round((amountCents * rateBps) / 10000),
  })),
}
export const referralCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^BL-[A-F0-9]{12}$/)
const login = z.strictObject({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) })
const session = z.strictObject({ token: z.string().regex(/^[\w-]{43}$/) })
export const affiliateRoutes = [
  ['GET', '/api/affiliate/program', 'affiliateProgram'],
  ['POST', '/api/affiliate/login', 'affiliateLogin', login],
  ['POST', '/api/affiliate/session', 'affiliateSession', session],
  ['GET', '/api/affiliate/dashboard', 'affiliateDashboard'],
  ['POST', '/api/affiliate/logout', 'affiliateLogout', z.strictObject({})],
]

export function websiteOrigin(cfg) {
  if (cfg.env === 'local')
    return 'http://' + (cfg.websiteHost || 'www.' + cfg.base) + ':' + cfg.webPort
  requireThat(cfg.websiteHost && /^[a-z0-9.-]+$/.test(cfg.websiteHost), 503)
  return 'https://' + cfg.websiteHost
}

export async function validateReferral(c, input) {
  if (!input.referralCode) return
  const a = await one(
    c,
    "select email from affiliate_reviews where code=$1 and decision='approved'",
    [input.referralCode],
  )
  requireThat(a && ![input.owner.email, input.billing.email].includes(a.email))
}

async function queueLogin(c, cfg, email, key) {
  const a = await one(
    c,
    "select application from affiliate_reviews where email=$1 and decision='approved'",
    [email],
  )
  if (!a) return
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,1))', [a.application])
  const secret = token()
  await c.query(
    `insert into affiliate_logins(affiliate,request_hash,digest,envelope)
    select $1,$2,$3,$4 where not exists
    (select from affiliate_logins where affiliate=$1 and created_at>now()-interval '1 minute')
    on conflict(request_hash) do nothing`,
    [a.application, key, hash(secret), seal(cfg, 'affiliate-' + a.application, secret)],
  )
}

export async function affiliateCommand(c, cfg, req, action, input, key) {
  if (action === 'affiliateLogin') {
    await queueLogin(c, cfg, input.email, key)
    return { status: 'received' }
  }
  if (action === 'affiliateSession') {
    const credential = token()
    const result = await c.query(
      `update affiliate_logins l set used_at=now(),session_hash=$2,
      session_expires=now()+interval '12 hours'
      from affiliate_reviews a where l.affiliate=a.application and a.decision='approved'
      and l.digest=$1 and l.sent_at is not null and l.used_at is null and l.expires_at>now()`,
      [hash(input.token), hash(credential)],
    )
    requireThat(result.rowCount === 1, 401)
    return { credential }
  }
  requireThat(action === 'affiliateLogout')
  await c.query(
    'update affiliate_logins set session_hash=null,session_expires=null where session_hash=$1',
    [hash(readCookie(cfg, req, 'affiliate'))],
  )
  return { credential: '' }
}

export function affiliateSession(cfg, reply, credential) {
  cookie(cfg, reply, 'affiliate', credential, credential ? 43200 : 0)
  return { status: credential ? 'signed_in' : 'signed_out' }
}

const pageQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(1000000).default(1) })
export async function dashboard(c, cfg, req) {
  const a = await one(
    c,
    `select a.code,a.email,e.details->>'fullName' as name
    from affiliate_logins l join affiliate_reviews a on a.application=l.affiliate
    join web_enquiries e on e.id=a.application where l.session_hash=$1 and l.session_expires>now()
    and a.decision='approved'`,
    [hash(readCookie(cfg, req, 'affiliate'))],
  )
  requireThat(a, 401)
  const { page } = pageQuery.parse(req.query)
  const referrals = await one(
    c,
    `select count(*)::int as total,
    count(*) filter(where subscription_state='pending')::int as pending,
    count(*) filter(where subscription_state='trial')::int as trial,
    count(*) filter(where subscription_state='paid')::int as paid,
    count(*) filter(where subscription_state='expired')::int as expired
    from web_subscription_status w join registry r on r.id=w.shop
    where w.affiliate_code=$1 and r.environment=$2 and r.status<>'deleted'`,
    [a.code, cfg.env],
  )
  const totals = await one(
    c,
    `select count(*)::int as payments,
    coalesce(sum(commission_cents),0)::float8 as "earnedCents",
    coalesce(sum(commission_cents) filter(where paid_out_at is null),0)::float8 as "outstandingCents",
    coalesce(sum(commission_cents) filter(where paid_out_at is not null),0)::float8 as "paidOutCents"
    from subscription_payments p join web_subscriptions w using(shop) where affiliate_code=$1`,
    [a.code],
  )
  const history = (
    await c.query(
      `select w.referral_id as "referralId",w.plan,p.cycle,
    p.recorded_at as "recordedAt",p.amount_cents as "amountCents",p.rate_bps as "rateBps",
    p.commission_cents as "commissionCents",p.paid_out_at as "paidOutAt"
    from subscription_payments p join web_subscriptions w using(shop) where affiliate_code=$1
    order by p.recorded_at desc,p.id desc limit 25 offset $2`,
      [a.code, (page - 1) * 25],
    )
  ).rows
  return {
    profile: a,
    referralUrl: websiteOrigin(cfg) + '/register?ref=' + a.code,
    program,
    referrals,
    totals,
    history,
    page,
    pageSize: 25,
  }
}

// The following commands run only inside a private operator transaction.
const review = z.strictObject({ application: z.uuid(), decision: z.enum(['approved', 'declined']) })
export async function reviewAffiliate(c, cfg, body) {
  const { application, decision } = review.parse(body)
  const applicant = await one(
    c,
    "select details->>'email' as email from web_enquiries where id=$1 and kind='affiliate'",
    [application],
  )
  requireThat(applicant, 404)
  const code = decision === 'approved' ? 'BL-' + id().slice(0, 12).toUpperCase() : null
  await c.query(
    'insert into affiliate_reviews(application,email,decision,code) values($1,$2,$3,$4)',
    [application, applicant.email, decision, code],
  )
  if (code) {
    websiteOrigin(cfg)
    await queueLogin(c, cfg, applicant.email, hash('approve:' + application))
  }
  await c.query('insert into audit(action,subject) values($1,$2)', [
    'affiliate.' + decision,
    application,
  ])
  return { decision, code }
}

const reference = z
  .string()
  .trim()
  .min(3)
  .max(100)
  .regex(/^[a-zA-Z0-9._/-]+$/)
const receipt = z.strictObject({
  shopId: z.string().min(1).max(100),
  reference,
  cycle: z.int().positive(),
  amountCents: z.int().positive(),
})
export async function recordPayment(c, cfg, body) {
  const input = receipt.parse(body)
  // Lock the existing subscription before looking up the next cycle. A second
  // operator using an old screen must never advance it a second time.
  requireThat(
    await one(
      c,
      `select w.shop from web_subscriptions w join registry r on w.shop=r.id
    where w.shop=$1 and r.environment=$2 and r.status='active' and w.trial_started_at is not null
    for update of w`,
      [input.shopId, cfg.env],
    ),
    409,
  )
  const prior = await one(c, 'select * from subscription_payments where reference=$1', [
    input.reference,
  ])
  if (prior) {
    requireThat(
      prior.shop === input.shopId &&
        prior.cycle === input.cycle &&
        prior.amount_cents === input.amountCents,
      409,
    )
    return { id: prior.id, commissionCents: prior.commission_cents }
  }
  const payment = await one(
    c,
    `insert into subscription_payments(shop,reference,cycle,starts_at,ends_at,amount_cents,rate_bps)
    select shop,$2,$3,start_time,
      ((start_time at time zone 'Asia/Colombo') +
      case plan when 'monthly' then interval '1 month' else interval '1 year' end) at time zone 'Asia/Colombo',
      amount_cents,case when affiliate_code is null then 0 else $5::int end
    from (select *,greatest(now(),trial_ends_at,paid_until) as start_time
      from web_subscription_status where shop=$1 and payments+1=$3 and amount_cents=$4) w
    returning id,commission_cents as "commissionCents"`,
    [input.shopId, input.reference, input.cycle, input.amountCents, rateBps],
  )
  requireThat(payment, 409)
  await c.query("insert into audit(action,shop,subject) values('subscription.confirmed',$1,$2)", [
    input.shopId,
    payment.id,
  ])
  return payment
}

export async function recordPayout(c, body) {
  const input = z.strictObject({ paymentId: z.uuid(), reference }).parse(body)
  const row = await one(
    c,
    `update subscription_payments set payout_reference=$2,paid_out_at=now()
    where id=$1 and commission_cents>0 and paid_out_at is null returning shop`,
    [input.paymentId, input.reference],
  )
  requireThat(row, 409)
  await c.query("insert into audit(action,shop,subject) values('affiliate.paid',$1,$2)", [
    row.shop,
    input.paymentId,
  ])
  return { ok: true }
}

export async function affiliateDirectory(c) {
  const applications = (
    await c.query(`select e.id,e.details,e.submitted_at as "submittedAt",
    coalesce(a.decision,'pending') as status,a.code
    from web_enquiries e left join affiliate_reviews a on a.application=e.id
    where e.kind='affiliate' order by a.decision is null desc,e.submitted_at desc`)
  ).rows
  const commissions = (
    await c.query(`select p.id,w.affiliate_code as code,w.shop,w.plan,p.cycle,
    p.commission_cents as "commissionCents",p.recorded_at as "recordedAt",
    p.paid_out_at as "paidOutAt",p.payout_reference as "payoutReference",p.reference
    from subscription_payments p join web_subscriptions w using(shop)
    where p.commission_cents>0 order by p.recorded_at desc,p.id desc`)
  ).rows
  return { program, applications, commissions }
}
