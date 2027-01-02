import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { privileged, manifest, locked, migrate } from '../apps/worker/migrate.mjs'
import { bootstrap, provision } from '../apps/worker/provision.mjs'
import { manage } from '../tools/manage.mjs'
import { deliverEnquiry, deliverAffiliateLogin } from '../apps/worker/mail.mjs'
import { tick } from '../apps/worker/main.mjs'
import { totp } from '../apps/api/auth.mjs'
import { one, using } from '../packages/db/runtime.mjs'
import { nextMail } from './account-mail.mjs'

const uuid = () => crypto.randomUUID()
export async function checkWebsiteUpgrade(cfg) {
  assert(cfg.disposable)
  const files = manifest('control')
  const index = files.findIndex((m) => m.filename === '20270102000001_website.sql')
  assert(index > 0)
  await bootstrap(cfg, files.slice(0, index))
  await assert.rejects(
    locked(cfg, (c) => migrate(c, files, cfg, null)),
    /Offline review required/,
  )
  await assert.rejects(manage(cfg, 'apply-website', 'bad'), /checksum/)
  const target = files[index]
  const apply = () => manage(cfg, 'apply-website', target.checksum)
  assert.equal((await apply()).version, target.version)
  assert.equal((await apply()).version, target.version)
  const partners = files[index + 1]
  await assert.rejects(
    locked(cfg, (c) => migrate(c, files, cfg, null)),
    /Offline review required/,
  )
  await assert.rejects(manage(cfg, 'apply-affiliates', target.checksum), /checksum/)
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await manage(cfg, 'apply-affiliates', partners.checksum)).version,
      partners.version,
    )
}
const baseSignup = {
  owner: { fullName: 'Anu Silva', email: 'anu.silva@example.test', mobile: '+94700000000' },
  company: { name: 'Lotus Studio', city: 'Colombo', slug: 'lotus' },
  billing: { name: 'Lotus Studio', email: 'accounts@example.test', plan: 'annual' },
  acceptedTermsVersion: 'demo-v1',
}
export { baseSignup as signup }
export async function checkWebsite(cfg, call, operatorCookie, staff) {
  assert(cfg.disposable)
  const host = 'www.localhost',
    url = 'registrations/current',
    admin = 'admin.localhost'
  const headers = (key = uuid()) => ({ origin: 'http://' + host, 'idempotency-key': key })
  const query = (sql, args = []) => using(privileged(cfg), (c) => one(c, sql, args))
  const readDirectory = async () =>
    (await call(admin, 'operator', undefined, operatorCookie)).data.shops
  const subscription = async () =>
    (await readDirectory()).find((s) => s.slug === 'lotus').subscription
  const plans = (await call(host, 'plans')).data
  assert.deepEqual(plans.plans, [
    { id: 'monthly', amountCents: 400000 },
    { id: 'annual', amountCents: 3600000 },
  ])
  assert.equal(plans.trialDays, 7)
  assert.equal(plans.smsIncluded, false)
  assert.equal(plans.dueTodayCents, 0)
  for (const other of [admin, 'api.localhost', 'flash.localhost', 'unknown.localhost'])
    await call(other, 'plans', undefined, '', 404)
  for (const path of ['operator', 'ready', 'shop-config'])
    await call(host, path, undefined, operatorCookie, 404)
  const partners = await checkAffiliateAccess(cfg, call, operatorCookie, headers)
  const signup = { ...baseSignup, referralCode: partners.code }
  await call(host, url, undefined, '', 401)
  await call(host, 'registrations', signup, '', 403, {
    ...headers(),
    origin: 'http://flash.localhost',
  })
  await call(host, 'registrations', signup, '', 400, { origin: 'http://' + host })
  const submit = (body, key, expected = 202) =>
    call(host, 'registrations', body, '', expected, headers(key))
  for (const body of [
    { ...signup, action: 'adopt' },
    { ...signup, billing: { ...signup.billing, amount: 0 } },
    { ...signup, acceptedTermsVersion: 'old' },
    { ...signup, company: { ...signup.company, slug: 'admin' } },
  ])
    await submit(body, uuid(), 400)
  const key = uuid()
  const [initial, second] = await Promise.all([submit(signup, key), submit(signup, key)])
  assert.deepEqual(initial.data, { status: 'pending' })
  const state = async (cookie = initial.cookie) => (await call(host, url, undefined, cookie)).data
  assert.equal((await state(second.cookie)).status, 'setting_up')
  assert.equal((await state()).recipient, 'a***@example.test')
  await call(host, url, undefined, initial.cookie + 'xx', 401)
  await submit({ ...signup, billing: { ...signup.billing, plan: 'monthly' } }, key, 409)
  await submit(signup, uuid(), 409)
  assert.equal((await query('select count(*)::int as n from web_subscriptions')).n, 1)
  const record = await query('select * from web_subscriptions')
  const monthly = {
    ...signup,
    company: { ...signup.company, name: 'Lotus East', slug: 'lotus-east' },
    billing: { ...signup.billing, plan: 'monthly' },
  }
  cfg.signupDailyLimit = 1
  await submit(monthly, uuid(), 429)
  delete cfg.signupDailyLimit
  const other = await submit(monthly, uuid())
  assert.equal((await state(other.cookie)).salon, 'Lotus East')
  assert.equal((await state()).salon, 'Lotus Studio')
  assert.equal(
    (await readDirectory()).find((row) => row.slug === 'lotus-east').subscription.amountCents,
    400000,
  )
  const otherRecord = await query('select job from web_subscriptions where shop<>$1', [record.shop])
  await call(admin, 'operator', { cancel: otherRecord.job }, operatorCookie)
  await call(host, url, undefined, other.cookie, 404)
  assert.equal(record.amount_cents, 3600000)
  assert.equal(record.affiliate_code, partners.code)
  assert.equal((await partners.dashboard()).referrals.pending, 1)
  await partners.confirm(record.shop, 1, 3600000, uuid(), 409)
  assert.equal(record.payment_mode, 'demo')
  assert.equal(record.trial_started_at, null)
  const pending = await subscription()
  assert.equal(pending.owner.fullName, signup.owner.fullName)
  assert.equal(pending.status, 'pending')
  assert.equal(pending.billing.email, signup.billing.email)
  assert.equal((await readDirectory()).find((s) => s.slug === 'flash').subscription, null)
  const s = await provision(cfg, record.job)
  assert.equal((await state()).status, 'sending_invitation')
  assert(!JSON.stringify((await call(s.host, 'shop-config')).data).includes('example.test'))
  const invite = async (shop) => {
    const { url } = await nextMail(cfg, shop, 'Set up my account')
    return new URLSearchParams(url.hash.slice(1)).get('token')
  }
  const first = await invite(s)
  assert.equal((await state()).status, 'invitation_sent')
  const again = (id, expected = 202) =>
    call(host, url + '/resend', {}, initial.cookie, expected, headers(id))
  await again(uuid(), 429)
  await query("update jobs set invitation_sent=now()-interval '2 minutes' where shop=$1", [s.id])
  const resend = uuid()
  await again(resend)
  await again(resend)
  await call(s.host, 'v1/auth/link', { token: first }, '', 403)
  const fresh = await invite({ ...s, pending_resend: resend })
  assert.equal((await state()).status, 'invitation_sent')
  const setup = await call(s.host, 'v1/auth/link', { token: fresh })
  await query(
    "update web_subscriptions set resend_requested_at=now()-interval '2 minutes', accepted_at=now()-interval '2 days' where shop=$1",
    [s.id],
  )
  assert.equal((await again(uuid())).data.status, 'use_account_recovery')
  const password = 'Test-' + uuid()
  await call(s.host, 'v1/auth/password', { password }, setup.cookie)
  await nextMail(cfg, s, 'Sign in')
  const login = async (shop = s) =>
    (await call(shop.host, 'v1/auth/login', { email: signup.owner.email, password })).cookie
  const session = await login()
  const factor = (await call(s.host, 'v1/auth/enroll', {}, session)).data.totp
  await call(s.host, 'v1/auth/verify', { code: 'bad' }, session, 403)
  await call(s.host, 'v1/operations/shop_settings', {}, session, 403)
  assert.deepEqual((await call(s.host, 'v1/operations/my_access', {}, session)).data, {
    role: 'mfa',
  })
  assert.equal((await subscription()).trialStartedAt, null)
  await call(s.host, 'v1/auth/verify', { code: totp(factor.secret) }, session)
  const active = await subscription()
  assert.equal(active.status, 'trial')
  assert(Date.parse(active.trialStartedAt) - Date.parse(active.registeredAt) >= 48 * 3600000)
  const access = (await call(s.host, 'v1/operations/my_access', {}, session)).data
  assert.deepEqual(access.paymentPlan, { cycle: 'annual', amountCents: 3600000 })
  assert.equal(access.activation, undefined)
  assert.equal(access.trialEndsAt, active.trialEndsAt)
  assert.equal(access.trialExpired, false)
  assert.equal(Date.parse(active.trialEndsAt) - Date.parse(active.trialStartedAt), 168 * 3600000)
  assert.equal((await state()).status, 'activated')
  await again(uuid(), 409)
  assert.equal(
    (await call(s.host, 'v1/operations/list_employees', {}, session)).data[0].name,
    signup.owner.fullName,
  )
  // A committed salon verification can be recovered after a failed control update.
  await query('update web_subscriptions set trial_started_at=null where shop=$1', [s.id])
  await call(s.host, 'v1/operations/list_employees', {}, session, 403)
  await tick(cfg)
  assert.deepEqual(await subscription(), active)
  const later = await login()
  await call(
    s.host,
    'v1/auth/verify',
    { code: totp(factor.secret, Math.floor(Date.now() / 30000) + 1) },
    later,
  )
  assert.deepEqual(await subscription(), active)
  const mobile = await staff(s, session)
  const staffAccess = (
    await call('api.localhost', 'v1/operations/my_access', {}, '', 200, mobile.auth)
  ).data
  assert.equal(staffAccess.paymentPlan, undefined)
  const staffWeb = (await call(s.host, 'v1/auth/login', mobile.credentials)).cookie
  assert.equal(
    (await call(s.host, 'v1/operations/my_access', {}, staffWeb)).data.paymentPlan,
    undefined,
  )
  await call(s.host, 'v1/operations/shop_settings', {}, staffWeb, 403)
  await query(
    "update web_subscriptions set trial_started_at=now()-interval '168 hours' where shop=$1",
    [s.id],
  )
  assert.equal((await subscription()).status, 'expired')
  const expired = (await call(s.host, 'v1/operations/my_access', {}, session)).data
  assert.equal(expired.trialExpired, true)
  assert.deepEqual(expired.paymentPlan, access.paymentPlan)
  await call(s.host, 'v1/operations/shop_settings', {}, session, 402)
  await call(s.host, 'v1/operations/list_employees', {}, session, 402)
  await call('api.localhost', 'v1/calendar/subscribe', { revision: '' }, '', 402, mobile.auth)
  assert.equal((await partners.dashboard()).totals.earnedCents, 0)
  const reference = uuid()
  const [annual, retry] = await Promise.all([
    partners.confirm(s.id, 1, 3600000, reference),
    partners.confirm(s.id, 1, 3600000, reference),
  ])
  assert.equal(annual.commissionCents, 450000)
  assert.deepEqual(retry, annual)
  await partners.confirm(s.id, 1, 3600000, uuid(), 409)
  await partners.confirm(s.id, 2, 3000000, uuid(), 409)
  await partners.confirm(s.id, 2, 3600000, reference, 409)
  assert.equal((await subscription()).status, 'paid')
  const restored = (await call(s.host, 'v1/operations/my_access', {}, session)).data
  assert.equal(restored.trialExpired, false)
  assert.deepEqual(restored.paymentPlan, access.paymentPlan)
  assert.equal(restored.paidUntil, (await subscription()).paidUntil)
  await call(s.host, 'v1/operations/list_employees', {}, session)
  await call('api.localhost', 'v1/calendar/subscribe', { revision: '' }, '', 200, mobile.auth)
  await call(s.host, 'v1/auth/logout', {}, session)
  await submit({ ...monthly, referralCode: 'BL-000000000000' }, uuid(), 400)
  await submit({ ...monthly, owner: { ...monthly.owner, email: partners.email } }, uuid(), 400)
  const secondPlan = { ...monthly, company: { ...monthly.company, slug: 'lotus-west' } }
  await submit(secondPlan, uuid())
  const secondRecord = await query(
    "select job from web_subscriptions where details->'company'->>'slug'='lotus-west'",
  )
  const west = await provision(cfg, secondRecord.job)
  // The same owner has a different plan at the second salon.
  const westSetup = await call(west.host, 'v1/auth/link', { token: await invite(west) })
  await call(west.host, 'v1/auth/password', { password }, westSetup.cookie)
  const westSession = await login(west)
  const westFactor = (await call(west.host, 'v1/auth/enroll', {}, westSession)).data.totp
  await call(west.host, 'v1/auth/verify', { code: totp(westFactor.secret) }, westSession)
  await partners.verifyRenewals(west.id, annual.id)
  const renewed = (await call(west.host, 'v1/operations/my_access', {}, westSession)).data
  assert.deepEqual(renewed.paymentPlan, { cycle: 'monthly', amountCents: 400000 })
  assert.equal(
    renewed.paidUntil,
    (await readDirectory()).find((r) => r.shopId === west.id).subscription.paidUntil,
  )
  for (const [path, data, to] of [
    [
      'contact',
      { name: 'Sam', topic: 'Plans', email: 'sam@example.test', message: 'Question about pricing' },
      'contact',
    ],
    [
      'affiliate-applications',
      {
        fullName: 'Lee',
        email: 'lee@example.test',
        country: 'Sri Lanka',
        message: 'I work with studios',
        profileUrl: 'https://example.test',
      },
      'affiliate',
    ],
  ]) {
    const h = headers()
    await call(host, path, data, '', 202, h)
    await call(host, path, data, '', 202, h)
    await call(host, path, { ...data, message: 'different' }, '', 409, h)
    const id = await deliverEnquiry(cfg)
    const mail = readFileSync(join(cfg.root, 'inbox', id + '.eml'), 'utf8')
    assert(mail.includes('To: ' + to + '@example.test'))
    assert(mail.includes(data.message))
    assert.equal(await deliverEnquiry(cfg), undefined)
  }
  assert.equal(
    (await query('select count(*)::int as n from web_enquiries where delivered_at is not null')).n,
    4,
  )
  console.log(
    'Website routes, isolated status, invitations, subscription details, trial recovery, web/mobile expiry and notifications passed',
  )
}

async function checkAffiliateAccess(cfg, call, operatorCookie, headers) {
  const host = 'www.localhost'
  const post = async (path, body, cookie = '', status = 202, h = headers()) =>
    call(host, path, body, cookie, status, h)
  const operator = async (body, status = 200) =>
    (await call('admin.localhost', 'operator', body, operatorCookie, status)).data
  const program = (await call(host, 'affiliate/program')).data
  assert.equal(program.rateBps, 1250)
  assert.deepEqual(
    program.plans.map((p) => p.commissionCents),
    [50000, 450000],
  )
  const path = 'affiliate/dashboard'
  await call(host, path, undefined, operatorCookie, 401)
  await call('admin.localhost', path, undefined, operatorCookie, 404)
  const login = async (email) => {
    const application = {
      email,
      fullName: 'Partner',
      message: 'Salon referrals',
      country: 'Sri Lanka',
    }
    await post('affiliate-applications', application)
    await deliverEnquiry(cfg)
    const pending = (await operator()).affiliates.applications.find(
      (a) => a.details.email === email,
    )
    assert.equal(pending.status, 'pending')
    assert.equal((await post('affiliate/login', { email })).data.status, 'received')
    assert.equal(await deliverAffiliateLogin(cfg), undefined)
    const approval = { affiliateReview: { application: pending.id, decision: 'approved' } }
    await call('admin.localhost', 'operator', approval, '', 403)
    const { code } = await operator(approval)
    await operator(approval, 409)
    const id = await deliverAffiliateLogin(cfg)
    const mail = readFileSync(join(cfg.root, 'inbox', id + '.eml'), 'utf8')
    assert(mail.includes('To: ' + email))
    const token = mail.match(/\/affiliate\/dashboard#token=([\w-]{43})/)[1]
    const { cookie, data } = await post('affiliate/session', { token })
    assert.deepEqual(data, { status: 'signed_in' })
    await post('affiliate/session', { token }, '', 401)
    await post('affiliate/login', { email })
    assert.equal(await deliverAffiliateLogin(cfg), undefined)
    const dashboard = async () => (await call(host, path, undefined, cookie)).data
    const view = await dashboard()
    assert.equal(view.referralUrl, 'http://www.localhost:5173/register?ref=' + code)
    assert.equal(view.profile.email, email)
    assert.equal(view.referrals.total, 0)
    return { email, code, cookie, dashboard }
  }
  const first = await login('first@example.test'),
    other = await login('second@example.test')
  const confirm = (shopId, cycle, amountCents, reference = uuid(), status = 200) =>
    operator({ subscriptionPayment: { shopId, cycle, amountCents, reference } }, status)
  async function verifyRenewals(shopId, annual) {
    for (const cycle of [1, 2]) {
      const result = await confirm(shopId, cycle, 400000)
      assert.equal(result.commissionCents, 50000)
    }
    const payout = { affiliatePayout: { paymentId: annual, reference: 'transfer-01' } }
    await operator(payout)
    await operator(payout, 409)
    const view = await first.dashboard()
    assert.deepEqual(view.totals, {
      payments: 3,
      earnedCents: 550000,
      outstandingCents: 100000,
      paidOutCents: 450000,
    })
    assert.equal(view.referrals.paid, 2)
    assert.equal(view.history.length, 3)
    assert.equal(view.history.filter((p) => p.paidOutAt).length, 1)
    assert(!JSON.stringify(view).includes('transfer-01'))
    assert(!JSON.stringify(view).includes(baseSignup.owner.email))
    assert.equal((await other.dashboard()).totals.earnedCents, 0)
    assert.deepEqual((await other.dashboard()).history, [])
    await post('affiliate/logout', {}, first.cookie)
    await call(host, path, undefined, first.cookie, 401)
    const adjust = (sql, args) => using(privileged(cfg), (c) => c.query(sql, args))
    const signInLink = async () => {
      await adjust(
        "update affiliate_logins set created_at=now()-interval '2 minutes' where affiliate=(select application from affiliate_reviews where code=$1)",
        [first.code],
      )
      const h = headers()
      await post('affiliate/login', { email: first.email }, '', 202, h)
      await post('affiliate/login', { email: first.email }, '', 202, h)
      const id = await deliverAffiliateLogin(cfg)
      const mail = readFileSync(join(cfg.root, 'inbox', id + '.eml'), 'utf8')
      return { id, token: mail.match(/#token=([\w-]{43})/)[1] }
    }
    const expired = await signInLink()
    await adjust('update affiliate_logins set expires_at=now() where id=$1', [expired.id])
    await post('affiliate/session', { token: expired.token }, '', 401)
    const fresh = await signInLink()
    const { cookie } = await post('affiliate/session', { token: fresh.token })
    assert.equal((await call(host, path, undefined, cookie)).data.profile.code, first.code)
    assert.deepEqual((await call(host, path + '?page=2', undefined, cookie)).data.history, [])
    await call(host, path + '?code=' + other.code, undefined, cookie, 400)
    await adjust('update affiliate_logins set session_expires=now() where id=$1', [fresh.id])
    await call(host, path, undefined, cookie, 401)
    console.log(
      'Affiliate sign-in, attribution, repeat monthly commissions, annual payment, payout and isolation passed',
    )
  }
  return { ...first, confirm, verifyRenewals }
}
