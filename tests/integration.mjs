import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { localCluster } from '../tools/cluster.mjs'
import { bootstrap, provision, issueOperator } from '../apps/worker/provision.mjs'
import { locked, privileged, manifest, release, verify } from '../apps/worker/migrate.mjs'
import { catcher, deliver } from '../apps/worker/mail.mjs'
import { nextMail } from './account-mail.mjs'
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
async function checkBranding(a, b, cookie) {
  const pixels = Buffer.from([12, 85, 54, 255, 0, 0, 0, 0])
  const logoUpload = { width: 2, height: 1, rgba: pixels.toString('base64') }
  const brand = {
    shopId: a.id,
    version: a.revision,
    displayName: a.name,
    branding: { ...a.branding, receiptFooter: 'Thank you' },
    logoUpload,
  }
  const save = (changes, status = 200) =>
    call(admin, 'operator', { brand: { ...brand, ...changes } }, cookie, status)
  await call(admin, 'operator', { brand }, '', 403)
  await call(a.host, 'operator', { brand }, cookie, 403)
  for (const bad of [{ width: 513 }, { height: 0 }, { rgba: 'bad' }, { rgba: '!!!!!!!!!!!!' }])
    await save({ logoUpload: { ...logoUpload, ...bad } }, 400)
  await save({})
  await save({}, 409)
  const { data: web } = await call(a.host, 'shop-config')
  const { data: mobile } = await call('api.localhost', 'mobile/resolve', { code: a.code })
  assert.deepEqual(web, mobile)
  assert.equal(web.configVersion, a.revision + 1)
  assert.equal(web.branding.receiptFooter, 'Thank you')
  const { logoUrl } = web.branding
  const path = new URL(logoUrl).pathname.slice('/api/'.length)
  assert(path.startsWith('branding/' + a.installation + '/'))
  const { data: bytes } = await call('api.localhost', path)
  const decoded = PNG.sync.read(bytes)
  assert.equal(decoded.width, 2)
  assert.deepEqual(decoded.data, pixels)
  assert.equal(
    logoUrl,
    web.apiOrigin + '/api/branding/' + a.installation + '/logo-' + hash(bytes) + '.png',
  )
  await call('api.localhost', path.replace(a.installation, b.installation), undefined, '', 404)
  await call(a.host, path, undefined, '', 404)
  await save(
    { shopId: b.id, version: b.revision, logoUpload: undefined, branding: web.branding },
    400,
  )
  assert.deepEqual((await call(b.host, 'shop-config')).data.branding, b.branding)
  await save({ version: web.configVersion, branding: web.branding }, 400)
  await save({ version: web.configVersion, logoUpload: undefined, branding: web.branding })
  await save({ version: web.configVersion + 1, logoUpload: undefined, branding: a.branding })
  assert.equal((await call(a.host, 'shop-config')).data.branding.logoUrl, null)
  await call('api.localhost', path, undefined, '', 404)
  await call('api.localhost', path.replace('logo-', 'LOGO-'), undefined, '', 404)

  // Existing server files can still be previewed before selection and restored with uploads.
  writeFileSync(join(cfg.root, 'branding', a.installation, 'salon.png'), bytes)
  const manual = 'branding/' + a.installation + '/salon.png'
  assert.deepEqual((await call('api.localhost', manual)).data, bytes)
  const branding = { ...a.branding, logoUrl: web.apiOrigin + '/api/' + manual }
  await save({ version: web.configVersion + 2, logoUpload: undefined, branding })
  assert.deepEqual((await call(a.host, 'shop-config')).data.branding, branding)
  console.log(
    'Operator logos, web and mobile config, installation isolation, reset and server files passed',
  )
}
async function main() {
  if (mode === 'db') await (await import('./website.mjs')).checkWebsiteUpgrade(cfg)
  await bootstrap(cfg)
  mail = await catcher(cfg)
  app = server(cfg)
  if (mode === 'db') await (await import('./operator-login.mjs')).checkOperatorLogin(cfg, call)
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
  if (mode !== 'release') await checkBranding(a, b, cookie)
  for (const database of [b.dbname, 'bos_control'])
    await assert.rejects(
      using({ ...runtime(cfg, a), database }, (c) => c.query('select 1')),
      (e) => e.code === '42501',
    )
  await call('unknown.localhost', 'shop-config', undefined, '', 404)
  await call(a.host, 'v1/operations/owner_report', { day: '2024-01-01', monthly: false }, '', 401)
  const tokenFor = async (s, action) => {
    const { url, text, headers } = await nextMail(cfg, s, action)
    assert.equal(url.host, s.host + ':5173')
    assert.equal(url.pathname, '/welcome')
    assert.match(text, /within one hour/)
    if (action === 'Reset password') assert.match(headers, /Subject: Your administrator requested/)
    return new URLSearchParams(url.hash.slice(1)).get('token')
  }
  const checkNotice = async (s, subject) => {
    const mail = await nextMail(cfg, s, 'Sign in')
    assert.ok(mail.headers.includes('Subject: ' + subject))
    assert.equal(mail.url.href, 'http://' + s.host + ':5173/')
    assert.doesNotMatch(mail.text + mail.html, /token=|welcome#/)
    assert.equal(await deliver(cfg, s), undefined)
  }
  async function signIn(s, suffix) {
    const token = await tokenFor(s, 'Set up my account')
    const invite = await call(s.host, 'v1/auth/link', { token })
    await call(s.host, 'v1/auth/link', { token }, '', 403)
    const password = '!BeautyLedger-Test-' + suffix
    await call(s.host, 'v1/auth/password', { password }, invite.cookie)
    await checkNotice(s, 'Your BeautyLedger account is ready')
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
    { email: 'owner@example.test', password: '!BeautyLedger-Test-b' },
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
    const invite = await call(s.host, 'v1/auth/link', {
      token: await tokenFor(s, 'Accept invitation'),
    })
    const password = 'Anu-Testing!' + s.slug
    await call(s.host, 'v1/auth/password', { password }, invite.cookie)
    await checkNotice(s, 'Your BeautyLedger account is ready')
    const headers = { 'x-installation': [cfg.env, s.id, s.installation].join('.') }
    const credentials = { email: profile.email, password }
    const login = await call('api.localhost', 'v1/auth/login', credentials, '', 200, headers)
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
    const bytes = Buffer.from('%PDF-1.4\nBeautyLedger ' + s.slug + '\n%%EOF')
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
    return { employee, path, auth, credentials }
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
  if (mode !== 'release')
    await (await import('./shop-settings.mjs')).shopSettings(cfg, call, a, b, ca, cb, alice, cookie)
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
  const reset = await call(a.host, 'v1/auth/link', { token: await tokenFor(a, 'Reset password') })
  const replacement = 'Test!7' + uuid().slice(-2)
  await call(a.host, 'v1/auth/password', { password: replacement.slice(0, 7) }, reset.cookie, 400)
  assert.equal(await deliver(cfg, a), undefined)
  await call(a.host, 'v1/auth/password', { password: replacement }, reset.cookie)
  await checkNotice(a, 'Your BeautyLedger password was changed')
  await call(a.host, 'v1/auth/recover', { email: 'owner@example.test' })
  await call(a.host, 'v1/auth/recover', { email: 'owner@example.test' })
  await using(privileged(cfg, a.dbname), (c) =>
    c.query("update identity.links set expires=now()-interval '1 second' where not used"),
  )
  assert.equal(await deliver(cfg, a), undefined)
  const expired = await using(privileged(cfg, a.dbname), (c) =>
    one(
      c,
      "select next_try,envelope,delivered_at from identity.outbox where dedup like 'recover-%'",
    ),
  )
  assert.deepEqual(expired, { next_try: null, envelope: '', delivered_at: null })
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
    await post({
      brand: {
        shopId: b.id,
        version: b.revision,
        displayName: b.name,
        branding: b.branding,
        logoUpload: {
          width: 512,
          height: 512,
          rgba: Buffer.alloc(512 * 512 * 4, 255).toString('base64'),
        },
      },
    })
    const branded = (await call(b.host, 'shop-config')).data
    const logoPath = new URL(branded.branding.logoUrl).pathname.slice('/api/'.length)
    const logoBytes = (await call('api.localhost', logoPath)).data
    assert.equal(PNG.sync.read(logoBytes).width, 512)
    await post({ manage: 'Suspend', shopId: b.id, version: branded.configVersion })
    await call(b.host, 'shop-config', undefined, '', 403)
    await call('api.localhost', logoPath, undefined, '', 404)
    await (await import('../tools/rotate.mjs')).rotate(cfg, b.id)
    const rotated = await readShop(b.id)
    await post({ manage: 'Reactivate', shopId: b.id, version: rotated.revision })
    await (await import('../apps/worker/main.mjs')).tick(cfg)
    await call(b.host, 'shop-config')
    assert.deepEqual((await call('api.localhost', logoPath)).data, logoBytes)
    await call(b.host, 'v1/operations/my_access', {}, cb, 401)
    const fixture = await add('Orchid Salon', 'orchid')
    await using(privileged(cfg, fixture.dbname), (c) =>
      c.query("update salon.staff_accounts set email='replace-with-owner@example.invalid'"),
    )
    await business(cfg, fixture)
    if (mode === 'db') await (await import('./website.mjs')).checkWebsite(cfg, call, cookie, staff)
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
