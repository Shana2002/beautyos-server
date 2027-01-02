import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { one, using } from '../packages/db/runtime.mjs'
import { privileged } from '../apps/worker/migrate.mjs'
import { deliverSms } from '../apps/worker/sms.mjs'
import { defaultSms } from '../packages/shared/src/sms.ts'

export async function shopSettings(cfg, call, a, b, ca, cb, staff, cookie) {
  const uuid = () => crypto.randomUUID()
  const owner = async (op, args = {}, status = 200) =>
    (await call(a.host, 'v1/operations/' + op, args, ca, status)).data
  const mobile = async (op, args = {}, status = 200) =>
    (await call('api.localhost', 'v1/operations/' + op, args, '', status, staff.auth)).data
  const settings = (enabled, revision) => ({
    request_key: uuid(),
    payload: { staff_deposits: enabled, revision },
  })
  const current = async () => (await mobile('drawer_status')).session
  const start = await current()
  assert.equal(start.staff_deposits, false)
  const deposit = {
    request_key: uuid(),
    payload: { session_id: start.id, amount_cents: 100000, slip: 'Staff slip A' },
  }
  await mobile('dispatch_deposit', deposit, 403)
  await mobile('shop_settings', {}, 403)
  await call(a.host, 'v1/operations/shop_settings', {}, cb, 401)
  assert.equal((await owner('my_access')).paymentPlan, undefined)
  const { activation } = await owner('shop_settings')
  const operator = (await call('admin.localhost', 'operator', { activation: a.id }, cookie)).data
  assert.deepEqual(activation, operator)
  const resolved = (await call('api.localhost', 'mobile/resolve', { code: activation.code })).data
  assert.equal(resolved.installationId, a.installation)
  assert.equal(resolved.activation, undefined)
  assert.equal(resolved.code, undefined)
  assert.equal((await call(a.host, 'shop-config')).data.activation, undefined)
  const change = settings(true, 1)
  await mobile('save_shop_settings', change, 403)
  assert.equal(await owner('save_shop_settings', change), await owner('save_shop_settings', change))
  await owner('save_shop_settings', settings(false, 1), 422)
  assert.equal((await current()).staff_deposits, true)
  const otherShop = (await call(b.host, 'v1/operations/shop_settings', {}, cb)).data
  assert.equal(otherShop.staff_deposits, false)
  assert.notEqual(otherShop.activation.code, activation.code)
  assert.notEqual(otherShop.activation.qr, activation.qr)
  const id = await mobile('dispatch_deposit', deposit)
  assert.equal((await current()).expected_cents, start.expected_cents - 100000)
  const confirm = {
    request_key: uuid(),
    payload: { deposit_id: id, amount_cents: 100000, bank_entry: 'Bank A' },
  }
  await mobile('confirm_deposit', confirm, 403)
  await owner('save_shop_settings', settings(false, 2))
  assert.equal(await mobile('dispatch_deposit', deposit), id)
  await mobile(
    'dispatch_deposit',
    { request_key: uuid(), payload: { ...deposit.payload, slip: 'Staff slip B' } },
    403,
  )
  await owner('confirm_deposit', confirm)

  const sms = async (body, status = 200) =>
    (await call(a.host, 'v1/sms/manage', body, ca, status)).data
  const read = () => sms({ action: 'read' })
  const review = async (body, status = 200) =>
    (
      await call(
        'admin.localhost',
        'operator',
        { smsReview: { shopId: a.id, ...body } },
        cookie,
        status,
      )
    ).data
  const db = (fn) => using(privileged(cfg, a.dbname), fn)
  const state = await read()
  assert.equal(state.enabled, false)
  assert.equal(state.status, 'off')
  assert.equal(state.mode, 'preview')
  assert.deepEqual(state.config, defaultSms)
  await call('api.localhost', 'v1/sms/manage', { action: 'read' }, '', 403, staff.auth)
  const application = {
    business: 'Registered Salon',
    registration: 'RC987',
    address: 'Main Rd',
    contact: 'Ani',
    email: 'ani@example.test',
    phone: '0771234567',
    requested: 'SalonID',
    authorized: true,
    certificate:
      'data:application/pdf;base64,' +
      Buffer.from('%PDF-1.4\nTest document\n%%EOF').toString('base64'),
  }
  const apply = (revision, fields = application, status = 200) =>
    sms({ action: 'apply', revision, application: fields }, status)
  const config = structuredClone(defaultSms)
  for (const channel of Object.values(config)) channel.on = true
  const save = (revision, enabled = true, status = 200) =>
    sms({ action: 'save', revision, enabled, config }, status)
  await save(1, true, 403)
  await apply(1, { ...application, certificate: 'data:application/pdf;base64,YmFk' }, 400)
  await apply(1)
  await apply(1, application, 409)
  const pending = await read()
  assert.equal(pending.status, 'pending')
  assert(!('application' in pending))
  const stored = async () =>
    (await db((c) => one(c, 'select application from identity.sms_settings'))).application
  assert(!(await stored()).includes(application.registration))
  await save(2, true, 403)
  await call(
    'admin.localhost',
    'operator',
    { smsReview: { action: 'read', shopId: a.id } },
    ca,
    403,
  )
  assert.deepEqual((await review({ action: 'read' })).application, application)
  await review({ action: 'changes', revision: 2, feedback: 'Reattach certificate' })
  assert.equal(await stored(), null)
  assert.equal((await read()).feedback, 'Reattach certificate')
  await apply(3)
  await review({ action: 'approve', sender: 'SalonID', revision: 2 }, 409)
  await review({ action: 'approve', sender: 'SalonID', revision: 4 })
  assert.equal(await stored(), null)
  assert.equal((await read()).enabled, false)
  assert.equal((await call(b.host, 'v1/sms/manage', { action: 'read' }, cb)).data.status, 'off')
  const birthday = (await owner('checkout_settings')).today
  const person = {
    name: 'Amali',
    mobile: '0771112222',
    birthday,
    marketing: true,
    allow_shared: false,
  }
  const customer = (profile) => owner('save_customer', { request_key: uuid(), profile })
  const customer_id = await customer(person)
  await customer({ ...person, mobile: '0771112223', marketing: false })
  await customer({ ...person, mobile: '0771112224' })
  await customer({ ...person, mobile: '0771112224', allow_shared: true })
  const item = (await owner('catalog_snapshot')).items.find((i) => i.code === 'OIL')
  const sell = (payment = { tendered_cents: 180000 }) =>
    mobile('issue_invoice', {
      request_key: uuid(),
      payload: {
        bill: {
          session_id: start.id,
          customer_id,
          version: uuid(),
          lines: [{ item_id: item.id, quantity: 1, list_cents: 180000, unit_cents: 180000 }],
        },
        ...payment,
      },
    })
  const bill = String((await sell()).number)
  await save(5)
  const revision = 6
  const preview = (kind, bill) => sms({ action: 'preview', kind, bill, revision })
  const send = (kind, digest, bill, status) =>
    sms({ action: 'send', kind, bill, digest, revision }, status)
  const manual = await preview('bill', bill)
  assert.equal(manual.count, 1)
  assert.match(manual.example, /1800\.00/)
  await send('bill', manual.digest, bill)
  await send('bill', manual.digest, bill, 409)
  const auto = String((await sell()).number)
  assert.equal((await preview('bill', auto)).count, 0)
  const queue = () => db(async (c) => (await c.query('select * from identity.sms_queue')).rows)
  const transfer = await sell({
    transfer: { reference: 'SMS 101', time: '10:45', amount_cents: 180000 },
  })
  assert.equal((await preview('bill', String(transfer.number))).count, 0)
  assert.equal((await queue()).length, 2)
  const verified = {
    request_key: uuid(),
    payload: {
      action: 'verify',
      invoice_id: transfer.id,
      transfer_id: transfer.transfer.id,
      amount_cents: 180000,
      bank_entry: 'SMS 101 bank',
    },
  }
  await owner('verify_transfer', verified)
  await owner('verify_transfer', verified)
  assert.equal((await queue()).filter((q) => q.source === transfer.id).length, 1)
  const old = await preview('marketing')
  assert.equal(old.count, 1)
  const second = { ...person, name: 'Kamal', mobile: '0771112225' }
  const other = await customer(second)
  await send('marketing', old.digest, undefined, 409)
  const campaign = await preview('marketing')
  assert.equal(campaign.count, 2)
  assert.equal((await send('marketing', campaign.digest)).count, 2)
  assert.equal((await preview('marketing')).count, 0)
  await customer({ ...second, id: other, revision: 1, marketing: false })
  const run = (hour) => deliverSms(cfg, a, new Date(birthday + 'T' + hour + ':00:00+05:30'))
  await run('08')
  assert.equal((await queue()).length, 5)
  await Promise.all([run('09'), run('10')])
  const jobs = await queue()
  assert.equal(jobs.length, 6)
  assert.equal(jobs.filter((j) => j.state === 'cancelled' && j.customer_id === other).length, 1)
  assert.equal(jobs.filter((j) => j.kind === 'birthday').length, 1)
  for (const job of jobs.filter((j) => j.state !== 'cancelled')) {
    assert.equal(job.state, 'preview')
    const file = JSON.parse(readFileSync(join(cfg.root, 'sms', a.installation, job.id + '.json')))
    assert.equal(file.sender, 'SalonID')
    assert.equal(file.to, '+94771112222')
    assert.match(file.text, /Amali/)
    if (job.kind === 'bill') assert(file.text.includes('#FS-' + job.bill_number))
  }
  await sell()
  await save(6, false)
  assert.equal((await queue()).filter((j) => j.state === 'cancelled').length, 2)
  assert((await read()).history.some((j) => j.state === 'preview'))
  console.log(
    'Shop settings, staff deposits, sender review, paid SMS, consent, campaigns and birthday previews passed.',
  )
}
