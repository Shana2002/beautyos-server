import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { database, readBinding, verify } from '../apps/staff/binding.ts'
import { connect, signIn } from '../packages/shared/src/index.ts'

const shop = {
  environment: 'staging',
  apiOrigin: 'https://api.stage.beautyos.bytelooptechnologies.com',
  shopId: 'shop_test',
  installationId: 'a'.repeat(24),
  slug: 'test-salon',
  displayName: 'Test Salon',
  configVersion: 1,
  branding: { logoUrl: null, accentColor: '#765432' },
}

test('Expo Go preview keeps staging work in a disposable database', () => {
  const preview = database(shop, true)
  assert.equal(preview.file, ':memory:')
  assert.equal(preview.encrypted, false)
  assert.equal(preview.prefix, database(shop).prefix)
  const first = new DatabaseSync(preview.file)
  first.exec('create table work(owner text)')
  first.close()
  const next = new DatabaseSync(preview.file)
  assert.equal(next.prepare("select name from sqlite_master where name='work'").get(), undefined)
  next.close()
})

test('only local development and the staging preview can run without SQLCipher', () => {
  for (const environment of ['development', 'staging', 'production']) {
    const native = database({ ...shop, environment })
    assert.equal(native.encrypted, true)
    assert.equal(native.file, environment + '.' + shop.shopId + '.' + shop.installationId + '.db')
    if (environment !== 'staging')
      assert.deepEqual(database({ ...shop, environment }, true), native)
  }
  assert.equal(database({ ...shop, environment: 'local' }).encrypted, false)
})

test('a logo revision keeps staff data bound to the same salon and rejects unrelated files', () => {
  const saved = (logoUrl) =>
    readBinding(
      JSON.stringify({
        code: 'TEST-01',
        shop: { ...shop, configVersion: 2, branding: { ...shop.branding, logoUrl } },
      }),
      'staging',
    )
  const prefix = shop.apiOrigin + '/api/branding/' + shop.installationId + '/'
  const logoUrl = prefix + 'logo-' + 'a'.repeat(64) + '.png'
  const next = verify({ code: 'TEST-01', shop }, saved(logoUrl).shop)
  assert.equal(next.shop.branding.logoUrl, logoUrl)
  assert.deepEqual(database(next.shop), database(shop))
  assert.equal(saved(prefix + 'Salon_1.webp').shop.branding.logoUrl, prefix + 'Salon_1.webp')
  assert.throws(() => saved(logoUrl.replace(shop.installationId, 'b'.repeat(24))))
  assert.throws(() => saved(prefix + '../another/logo.png'))
  assert.throws(() => saved(prefix + 'logo.svg'))
  assert.throws(() => saved(prefix + 'logo.png?other=1'))
})

test('staging activation and staff requests stay bound to the selected installation', async (t) => {
  const raw = JSON.stringify({ code: 'TEST-01', shop })
  const selected = readBinding(raw, 'staging')
  assert.throws(() => readBinding(raw, 'production'))
  assert.throws(() => verify(selected, { ...shop, apiOrigin: 'https://api.other.test' }))
  const id = '00000000-0000-4000-8000-000000000002'
  const member = { id, name: 'Test', job: 'Stylist', start: '09:00', end: '17:00', role: 'staff' }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.headers['X-Installation'], options.headers.Authorization])
    return Response.json(
      calls.length === 1
        ? { session: { user: { id }, access_token: 'sample', refresh_token: 'sample' } }
        : member,
    )
  })
  assert.deepEqual(await signIn(connect(selected.shop), 'test@example.test', 'example'), member)
  const prefix = database(shop).prefix
  assert.deepEqual(calls, [
    [shop.apiOrigin + '/api/v1/auth/login', prefix, undefined],
    [shop.apiOrigin + '/api/v1/operations/my_access', prefix, 'Bearer sample'],
  ])
})
