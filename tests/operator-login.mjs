import assert from 'node:assert/strict'
import { issueOperator } from '../apps/worker/provision.mjs'
import { locked } from '../apps/worker/migrate.mjs'
import { hash, one } from '../packages/db/runtime.mjs'

export async function checkOperatorLogin(cfg, call) {
  assert(cfg.disposable)
  const host = 'admin.localhost'
  const email = 'operator@example.test'
  const password = crypto.randomUUID()
  const input = { email, password }
  const setup = { ...input, replace: false }
  const demo = { 'x-beautyos-preview': 'fixtures' }
  const startupToken = () => locked(cfg, (c) => issueOperator(c, { initialOnly: true }))
  const issue = async () => ({ authorization: 'Bearer ' + (await locked(cfg, issueOperator)) })
  const exchange = async () =>
    (await call(host, 'operator', undefined, '', 200, await issue())).cookie
  const signIn = (credentials, status = 200) =>
    call(host, 'operator/login', credentials, '', status)
  const save = (body, cookie, status = 200) => call(host, 'operator/account', body, cookie, status)
  await signIn(input, 401)
  await call('flash.localhost', 'operator/login', input, '', 403)
  await call(host, 'operator/login', input, '', 403, { origin: 'http://flash.localhost' })
  await call(host, 'operator/login', input, '', 403, { 'x-beautyos': '' })
  await save(setup, '', 403)
  const preview = await call(host, 'operator-demo', undefined, '', 200, demo)
  assert(!Object.hasOwn(preview.data, 'affiliates'))
  for (const action of ['affiliateReview', 'subscriptionPayment', 'affiliatePayout'])
    await call(host, 'operator-demo', { [action]: {} }, '', 403, demo)
  assert.equal((await call(host, 'operator-demo/available')).data.available, true)
  await call(host, 'operator/account', setup, '', 403, demo)
  const first = (
    await call(host, 'operator', undefined, '', 200, {
      authorization: 'Bearer ' + (await startupToken()),
    })
  ).cookie
  const second = await exchange()
  const unused = await issue()
  await save({ ...setup, password: 'abc1234' }, first, 400)
  await save({ ...setup, password: 'aaaaaaaa' }, first, 400)
  await save({ ...setup, email: 'invalid' }, first, 400)
  await save(setup, first)
  assert.equal(await startupToken(), null)
  await save(setup, second, 403)
  await call(host, 'operator', undefined, first, 403)
  await call(host, 'operator', undefined, '', 403, unused)
  await call(host, 'operator-demo', undefined, '', 403, demo)
  assert.equal((await call(host, 'operator-demo/available')).data.available, false)
  const stored = await locked(cfg, (c) =>
    one(c, "select login_email,password_hash from operators where kind='account'"),
  )
  assert.equal(stored.login_email, email)
  assert.ok(stored.password_hash && !stored.password_hash.includes(password))
  await signIn({ ...input, password: 'wrong' }, 401)
  const { cookie, data } = await signIn({ email: ' Operator@Example.Test ', password })
  assert.equal(data.operatorEmail, email)
  assert.equal(data.tokenAccess, false)
  assert(!JSON.stringify(data).includes(stored.password_hash))
  await call(host, 'operator', undefined, cookie)
  const next = { email: 'new@example.test', password: crypto.randomUUID(), replace: true }
  await save(setup, cookie, 409)
  await save(next, cookie, 401)
  await save({ ...next, currentPassword: 'wrong' }, cookie, 401)
  await save({ ...next, currentPassword: password }, cookie)
  await call(host, 'operator', undefined, cookie, 403)
  await signIn(input, 401)
  const updated = await signIn({ email: next.email, password: next.password })
  const rescue = await exchange()
  await save({ ...setup, replace: true }, rescue)
  await call(host, 'operator', undefined, updated.cookie, 403)
  const recovered = await signIn(input)
  await call(host, 'operator', { logout: true }, recovered.cookie)
  await call(host, 'operator', undefined, recovered.cookie, 403)
  const expired = await signIn(input)
  await locked(cfg, (c) =>
    c.query('update operators set expires=now() where digest=$1', [
      hash(expired.cookie.split('=')[1]),
    ]),
  )
  await call(host, 'operator', undefined, expired.cookie, 403)
  console.log(
    'Operator setup, password sign-in, demo exclusion, credential change, recovery, expiry and session revocation passed',
  )
}
