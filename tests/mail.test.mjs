import test from 'node:test'
import assert from 'node:assert/strict'
import { accountEmail } from '../apps/worker/account-email.mjs'
import { messageData } from '../apps/worker/mail.mjs'
import { salonOrigin } from '../apps/api/mail.mjs'
import { parseMail } from './account-mail.mjs'

const cfg = { env: 'production', base: 'example.test' }
const shop = {
  name: 'Rose & Lily',
  installation: 'a'.repeat(24),
  slug: 'rose',
  host: 'rose.example.test',
}
const row = { id: crypto.randomUUID(), recipient: 'user@example.test' }
const sender = 'hello@example.test'
const origin = salonOrigin(cfg, shop)
const expires = new Date('2027-01-01T10:00:00Z')
const link = (type) => origin + '/welcome#type=' + type + '&token=' + 'a'.repeat(43)

test('all six account messages use the same action in HTML and plain text', () => {
  const subjects = new Set()
  for (const [kind, purpose, action] of [
    ['owner', 'invite', 'Set up my account'],
    ['invite', 'invite', 'Accept invitation'],
    ['recover', 'recovery', 'Reset password'],
    ['recovery', 'recovery', 'Reset password'],
    ['ready', null, 'Sign in'],
    ['changed', null, 'Sign in'],
  ]) {
    const url = purpose ? link(purpose) : origin + '/'
    const message = accountEmail(cfg, shop, kind, url, purpose && expires)
    subjects.add(message.subject)
    const raw = messageData(cfg, row, sender, message)
    assert.ok(raw.split('\r\n').every((line) => line.length <= 998))
    assert.doesNotMatch(raw, /[^\x20-\x7e\r\n]/)
    assert.ok(raw.includes('\r\n' + url + '\r\n'))
    const mail = parseMail(raw)
    assert.equal(mail.action, action)
    assert.equal(mail.url.href, url)
    assert.match(mail.html, /Rose &amp; Lily/)
    assert.doesNotMatch(mail.html, /<(script|form|iframe)\b/i)
    assert.doesNotMatch(mail.headers, /token=/)
    if (purpose) {
      assert.match(mail.html, /&amp;token=/)
      assert.match(mail.text, /1 Jan 2027, 15:30 \(Sri Lanka time\)/)
      assert.equal(mail.html.match(/<a /g).length, 2)
    } else {
      assert.doesNotMatch(mail.text + mail.html, /token=|within one hour|expires/)
    }
  }
  assert.equal(subjects.size, 6)
})

test('UTF-8, HTML escaping and salon-specific branding survive SMTP encoding', () => {
  const logoUrl = 'https://api.example.test/api/branding/' + shop.installation + '/logo.png'
  const render = (url) =>
    accountEmail(
      cfg,
      {
        ...shop,
        name: 'මල් & "Lily" <script>',
        branding: { logoUrl: url, accentColor: '#118855' },
      },
      'invite',
      link('invite'),
      expires,
    )
  const { html, text } = parseMail(messageData(cfg, row, sender, render(logoUrl)))
  assert.match(html, /මල් &amp; &quot;Lily&quot; &lt;script&gt;/)
  assert.match(text, /මල් & "Lily" <script>/)
  assert.ok(html.includes('src="' + logoUrl + '"'))
  assert.match(html, /#118855/)
  for (const url of [
    logoUrl.replace(shop.installation, 'b'.repeat(24)),
    logoUrl.replace('api.example.test', 'other.example.test'),
    logoUrl + '?tracker=1',
    logoUrl + '" onerror="alert(1)',
  ])
    assert.doesNotMatch(render(url).html, /<img/)
})

test('account mail refuses header injection and mismatched salon domains', () => {
  const mail = accountEmail(cfg, shop, 'ready', origin + '/')
  const injected = 'example@test.com\r\nBcc: other@example.test'
  assert.throws(() => messageData(cfg, { ...row, recipient: injected }, sender, mail))
  assert.throws(() => messageData(cfg, row, injected, mail))
  assert.throws(() => messageData(cfg, row, sender, { ...mail, subject: injected }))
  assert.throws(() => salonOrigin(cfg, { ...shop, host: 'other.example.test' }))
})
