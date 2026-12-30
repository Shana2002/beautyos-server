import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { localCluster } from '../tools/cluster.mjs'
import { bootstrap, provision, issueOperator } from '../apps/worker/provision.mjs'
import { locked, privileged, manifest, release, verify } from '../apps/worker/migrate.mjs'
import { catcher, deliver } from '../apps/worker/mail.mjs'
import { server } from '../apps/api/server.mjs'
import { totp } from '../apps/api/auth.mjs'
import { one, using, runtime, hash } from '../packages/db/runtime.mjs'
import { business } from './business.mjs'
const mode = process.argv[2] || 'db'
const { cfg, stop } = await localCluster()
assert(cfg.disposable && cfg.env === 'local' && cfg.host === '127.0.0.1')
let app, mail
const uuid = () => crypto.randomUUID()
const admin = 'admin.localhost'
async function call(host, path, body, cookie = '', expected = 200, extra = {}) {
  const response = await app.inject({
    method: body === undefined ? 'GET' : 'POST',
    url: '/api/' + path,
    headers: { host, cookie, 'x-beautyos': '1', ...extra },
    payload: body,
  })
  assert.equal(
    response.statusCode,
    expected,
    host +
      ' ' +
      path +
      ' ' +
      response.statusCode +
      ' ' +
      (response.statusCode >= 400 ? response.body : ''),
  )
  return {
    data: response.headers['content-type']?.includes('json')
      ? response.json()
      : response.rawPayload,
    cookie: response.headers['set-cookie']?.split(';')[0],
  }
}
const readShop = (id) =>
  using(privileged(cfg), (c) => one(c, 'select * from registry where id=$1', [id]))
async function main() {
  await bootstrap(cfg)
  mail = await catcher(cfg)
  app = server(cfg)
  if (mode === 'browser') (await import('../tools/local-web.mjs')).staticWeb(app, cfg)
  const operator = await locked(cfg, issueOperator)
  const header = { authorization: 'Bearer ' + operator }
  const { cookie } = await call(admin, 'operator', undefined, '', 200, header)
  await call(admin, 'operator', undefined, '', 403, header)
  const post = async (body) => (await call(admin, 'operator', body, cookie)).data
  async function add(name, slug, files = manifest(), crash = false) {
    const request = {
      name,
      slug,
      host: slug + '.localhost',
      requestId: uuid(),
      action: 'create',
      region: 'primary',
      environment: 'local',
      owner: 'owner@example.test',
    }
    await post({ request })
    const submit = () => post({ request, confirm: request.host })
    const { shopId } = await submit()
    assert.equal((await submit()).shopId, shopId)
    if (crash) {
      await assert.rejects(
        provision(cfg, request.requestId, files, (step) => {
          if (step === 'database') throw Error('interruption')
        }),
        /interruption/,
      )
      if (mode === 'release') {
        await assert.rejects(
          provision(cfg, request.requestId, files.slice(0, 2), (step) => {
            if (step === 'schema') throw Error('interrupted before corrections')
          }),
          /interrupted before corrections/,
        )
      }
    }
    const s = await provision(cfg, request.requestId, files)
    assert.equal((await provision(cfg, request.requestId, files)).id, s.id)
    const activation = await post({ activation: shopId })
    assert(activation.qr.startsWith('data:image/png;base64,'))
    const { data: meta } = await call('api.localhost', 'mobile/resolve', { code: activation.code })
    assert.equal(meta.installationId, s.installation)
    assert(!JSON.stringify(meta).includes(s.dbname))
    return s
  }
  if (mode === 'browser') {
    await (await import('./browser.mjs')).browser(cfg, app, await locked(cfg, issueOperator))
    return
  }
  const cancelled = {
    requestId: uuid(),
    name: 'Flash Studio',
    owner: 'owner@example.test',
    region: 'primary',
    slug: 'flash',
    host: 'flash.localhost',
    environment: 'local',
    action: 'create',
  }
  const pending = { request: cancelled, confirm: cancelled.host }
  const reservation = await post(pending)
  await post({ cancel: cancelled.requestId })
  assert.equal((await readShop(reservation.shopId)).status, 'deleted')
  await call(admin, 'operator', pending, cookie, 409)
  const a = await add('Flash Studio', 'flash', manifest(), true)
  const b = await add(
    'Neshe Beauty',
    'neshe',
    mode === 'release' ? manifest().filter((m) => m.version < '20261230000001') : manifest(),
  )
  assert.notEqual(a.dbname, b.dbname)
  assert.notEqual(a.code, b.code)
  for (const database of [b.dbname, 'bos_control'])
    await assert.rejects(
      using({ ...runtime(cfg, a), database }, (c) => c.query('select 1')),
      (e) => e.code === '42501',
    )
  await call('unknown.localhost', 'shop-config', undefined, '', 404)
  await call(a.host, 'v1/operations/owner_report', { day: '2024-01-01', monthly: false }, '', 401)
  const tokenFor = async (s) => {
    const message = await deliver(cfg, s)
    assert(message)
    const raw = readFileSync(join(cfg.root, 'inbox', message + '.eml'), 'utf8')
    const url = new URL(raw.trim().split('\n').at(-1))
    assert.equal(url.host, s.host + ':5173')
    return new URLSearchParams(url.hash.slice(1)).get('token')
  }
  async function signIn(s, suffix) {
    const token = await tokenFor(s)
    const invite = await call(s.host, 'v1/auth/link', { token })
    await call(s.host, 'v1/auth/link', { token }, '', 403)
    const password = '!BeautyOS-Test-' + suffix
    await call(s.host, 'v1/auth/password', { password }, invite.cookie)
    const { cookie } = await call(s.host, 'v1/auth/login', {
      email: 'owner@example.test',
      password,
    })
    await call(s.host, 'v1/operations/list_employees', {}, cookie, 403)
    const factor = await call(s.host, 'v1/auth/enroll', {}, cookie)
    await call(s.host, 'v1/auth/verify', { code: totp(factor.data.totp.secret) }, cookie)
    const roster = await call(s.host, 'v1/operations/list_employees', {}, cookie)
    assert.equal(roster.data.length, 1)
    return cookie
  }
  const ca = await signIn(a, 'a'),
    cb = await signIn(b, 'b')
  const info = (await call(admin, 'operator', undefined, cookie)).data
  assert.equal(info.jobs.filter((j) => j.invitationSent).length, 2)
  await call(admin, 'operator', { cancel: info.jobs[0].id }, cookie, 409)
  await call(a.host, 'v1/operations/list_employees', {}, cb, 401)
  await call(b.host, 'v1/calendar/subscribe', {}, ca, 401)
  await call(b.host, 'v1/evidence/download', { key: 'none' }, ca, 401)
  await call(
    a.host,
    'v1/auth/login',
    { email: 'owner@example.test', password: '!BeautyOS-Test-b' },
    '',
    401,
  )
  const key = uuid()
  const profile = {
    name: 'Anu',
    role: 'staff',
    start: '09:00',
    end: '18:00',
    job: 'Stylist',
    email: 'anu@example.test',
    active: true,
  }
  const staff = async (s, adminCookie) => {
    const save = async () =>
      (
        await call(
          s.host,
          'v1/operations/save_employee',
          { request_key: key, profile },
          adminCookie,
        )
      ).data
    const employee = await save()
    assert.equal(await save(), employee)
    await call(s.host, 'v1/employees/mail', { employee }, adminCookie)
    const invite = await call(s.host, 'v1/auth/link', { token: await tokenFor(s) })
    const password = 'Anu-Testing!' + s.slug
    await call(s.host, 'v1/auth/password', { password }, invite.cookie)
    const headers = { 'x-installation': [cfg.env, s.id, s.installation].join('.') }
    const login = await call(
      'api.localhost',
      'v1/auth/login',
      { email: profile.email, password },
      '',
      200,
      headers,
    )
    const refresh_token = login.data.session.refresh_token
    const refreshed = await call(
      'api.localhost',
      'v1/auth/refresh',
      { refresh_token },
      '',
      200,
      headers,
    )
    await call('api.localhost', 'v1/auth/refresh', { refresh_token }, '', 401, headers)
    const session = refreshed.data.session
    const auth = { ...headers, authorization: 'Bearer ' + session.access_token }
    await call('api.localhost', 'v1/operations/list_employees', {}, '', 403, auth)
    await call('api.localhost', 'v1/calendar/subscribe', { revision: '' }, '', 200, auth)
    const path = session.user.id + '/' + key
    const bytes = Buffer.from('%PDF-1.4\nBeautyOS ' + s.slug + '\n%%EOF')
    await call(
      'api.localhost',
      'v1/evidence/upload?key=' + encodeURIComponent(path),
      bytes,
      '',
      200,
      { ...auth, 'content-type': 'application/pdf' },
    )
    assert.deepEqual(
      (await call(s.host, 'v1/evidence/download', { key: path }, adminCookie)).data,
      bytes,
    )
    return { employee, path, auth }
  }
  const alice = await staff(a, ca),
    bob = await staff(b, cb)
  await call('api.localhost', 'v1/operations/my_access', {}, '', 401, {
    ...bob.auth,
    authorization: alice.auth.authorization,
  })
  await call('api.localhost', 'v1/evidence/download', { key: alice.path }, '', 403, bob.auth)
  await call(b.host, 'v1/evidence/download', { key: alice.path }, cb, 404)
  await (await import('./sale.mjs')).sale(a, ca, alice, call)
  await using(privileged(cfg, a.dbname), (c) =>
    c.query("update identity.links set issued=now()-interval '2 minutes'"),
  )
  await call(
    a.host,
    'v1/employees/mail',
    { employee: alice.employee, action: 'reset-password' },
    ca,
  )
  await call(
    a.host,
    'v1/employees/mail',
    { employee: alice.employee, action: 'reset-password' },
    ca,
    429,
  )
  const reset = await call(a.host, 'v1/auth/link', { token: await tokenFor(a) })
  await call(a.host, 'v1/auth/password', { password: 'Anu-Recovered!2026' }, reset.cookie)
  await call('api.localhost', 'v1/operations/my_access', {}, '', 401, alice.auth)
  await call(
    b.host,
    'v1/operations/save_employee',
    { request_key: uuid(), profile: { ...profile, active: false, id: bob.employee, revision: 1 } },
    cb,
  )
  await call('api.localhost', 'v1/operations/my_access', {}, '', 401, bob.auth)
  console.log(
    'Two physical databases, restart, SMTP, invitations, TOTP, independent passwords, files, calendar, rotation and revocation passed',
  )
  if (mode === 'release') {
    await (await import('./release.mjs')).rehearse(cfg, a, b, add)
  } else {
    await post({ manage: 'Suspend', shopId: b.id, version: b.revision })
    await call(b.host, 'shop-config', undefined, '', 403)
    await (await import('../tools/rotate.mjs')).rotate(cfg, b.id)
    const rotated = await readShop(b.id)
    await post({ manage: 'Reactivate', shopId: b.id, version: rotated.revision })
    await (await import('../apps/worker/main.mjs')).tick(cfg)
    await call(b.host, 'shop-config')
    await call(b.host, 'v1/operations/my_access', {}, cb, 401)
    const fixture = await add('Orchid Salon', 'orchid')
    await using(privileged(cfg, fixture.dbname), (c) =>
      c.query("update salon.staff_accounts set email='replace-with-owner@example.invalid'"),
    )
    await business(cfg, fixture)
    if (mode === 'restore') {
      await (await import('../tools/backup.mjs')).drill(cfg, fixture, a)
      await (await import('./import.mjs')).legacy(cfg, a)
    }
  }
}
try {
  await main()
} finally {
  await app?.close()
  mail?.close()
  stop()
}
