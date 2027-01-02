import { appName } from '../../packages/shared/src/brand.ts'
import net from 'node:net'
import tls from 'node:tls'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { one, tx, open, requireThat, binding, using, hash } from '../../packages/db/runtime.mjs'
import { salonOrigin } from '../api/mail.mjs'
import { websiteOrigin } from '../api/affiliates.mjs'
import { accountEmail } from './account-email.mjs'
import { privileged } from './migrate.mjs'
import { z } from 'zod'
export async function catcher(cfg) {
  requireThat(cfg.env === 'local', 403)
  const inbox = join(cfg.root, 'inbox')
  mkdirSync(inbox, { recursive: true, mode: 0o700 })
  const service = net.createServer((socket) => {
    socket.setTimeout(15000, () => socket.destroy())
    socket.write('220 localhost\r\n')
    let message
    createInterface({ input: socket }).on('line', (line) => {
      if (message && line !== '.') {
        message.push(line.startsWith('..') ? line.slice(1) : line)
        return
      }
      if (message) {
        const id = message.join('\n').match(/Message-ID: <([0-9a-f-]+)@/)?.[1]
        if (id)
          writeFileSync(join(inbox, id + '.eml'), message.join('\r\n') + '\r\n', { mode: 0o600 })
        message = null
      }
      if (line === 'DATA') {
        message = []
        socket.write('354 data\r\n')
      } else if (line === 'QUIT') socket.end('221 bye\r\n')
      else socket.write('250 OK\r\n')
    })
  })
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  cfg.mailPort = service.address().port
  return service
}
function part(type, value) {
  const body = value.replace(/\r?\n/g, '\r\n')
  const plain = type === 'plain' && /^[\x20-\x7e\r\n]+$/.test(body)
  return [
    'Content-Type: text/' + type + '; charset=UTF-8',
    'Content-Transfer-Encoding: ' + (plain ? '7bit' : 'base64'),
    '',
    plain
      ? body
      : Buffer.from(body)
          .toString('base64')
          .match(/.{1,76}/g)
          .join('\r\n'),
  ].join('\r\n')
}

export function messageData(cfg, row, from, { subject, text, html }) {
  requireThat([from, row.recipient].every((address) => /^[^\s<>@,]+@[^\s<>@,]+$/.test(address)))
  requireThat(!/[\r\n]/.test(subject + row.id + cfg.base))
  const boundary = 'bl_' + row.id
  return [
    'Message-ID: <' + row.id + '@' + cfg.base + '>',
    'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
    `From: ${appName} <${from}>`,
    'To: ' + row.recipient,
    'Subject: ' + subject,
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
    '',
    '--' + boundary,
    part('plain', text),
    '--' + boundary,
    part('html', html),
    '--' + boundary + '--',
  ]
    .join('\r\n')
    .replace(/^\./gm, '..')
}

async function send(cfg, row, message) {
  const local = cfg.env === 'local'
  const from = local ? 'beautyledger@example.test' : process.env.SMTP_FROM
  requireThat(!cfg.disposable || local)
  const data = messageData(cfg, row, from, message)
  const socket = local
    ? net.connect(cfg.mailPort, '127.0.0.1')
    : tls.connect({
        host: process.env.SMTP_HOST,
        port: 465,
        servername: process.env.SMTP_HOST,
        minVersion: 'TLSv1.2',
      })
  socket.setTimeout(12000, () => socket.destroy())
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]()
  const expect = async (command, code = 250) => {
    if (command) socket.write(command + '\r\n')
    let line
    do {
      line = (await lines.next()).value
      requireThat(Number(line?.slice(0, 3)) === code, 503)
    } while (line[3] === '-')
  }
  try {
    await expect(null, 220)
    await expect('EHLO ' + cfg.base)
    if (!local)
      await expect(
        'AUTH PLAIN ' +
          Buffer.from('\0' + process.env.SMTP_USER + '\0' + cfg.readSecret('smtp')).toString(
            'base64',
          ),
        235,
      )
    await expect('MAIL FROM:<' + from + '>')
    await expect('RCPT TO:<' + row.recipient + '>')
    await expect('DATA', 354)
    await expect(data + '\r\n.')
  } finally {
    socket.end('QUIT\r\n')
  }
}

// The original outbox already distinguishes the sender and purpose in its dedup keys.
async function prepare(c, cfg, s, row) {
  const [kind] = row.dedup.split('-')
  const url = open(cfg, s.installation, row.envelope)
  const origin = salonOrigin(cfg, s)
  if (kind === 'ready' || kind === 'changed') {
    requireThat(url === origin + '/')
    return accountEmail(cfg, s, kind, url)
  }
  const purpose = kind === 'owner' || kind === 'invite' ? 'invite' : 'recovery'
  const token = new URL(url).hash.split('&token=')[1]
  requireThat(
    /^[\w-]{43}$/.test(token) && url === origin + '/welcome#type=' + purpose + '&token=' + token,
  )
  const link = await one(
    c,
    'select expires from identity.links where digest=$1 and email=$2 and purpose=$3 and not used and expires>now()',
    [hash(token), row.recipient, purpose],
  )
  if (link) return accountEmail(cfg, s, kind, url, link.expires)
}

export async function deliver(cfg, s) {
  const result = await using(privileged(cfg, s.dbname), (c) =>
    tx(c, async () => {
      await binding(c, cfg, s)
      const row = await one(
        c,
        'select * from identity.outbox where delivered_at is null and next_try<=now() order by next_try limit 1 for update skip locked',
      )
      if (!row) return
      try {
        const message = await prepare(c, cfg, s, row)
        if (!message) {
          // A retry may outlive the link or a later password change may have invalidated it.
          await c.query("update identity.outbox set next_try=null,envelope='' where id=$1", [
            row.id,
          ])
          return
        }
        await send(cfg, row, message)
        await c.query("update identity.outbox set delivered_at=now(),envelope='' where id=$1", [
          row.id,
        ])
        return row.id
      } catch (e) {
        await c.query(
          "update identity.outbox set attempts=attempts+1,next_try=now()+interval '1 minute'*least(60,attempts+1) where id=$1",
          [row.id],
        )
        console.error(JSON.stringify({ event: 'mail_retry', installation: s.installation }))
      }
    }),
  )
  // Reconcile the control copy even after an acknowledgement was interrupted.
  if (s.awaiting_invite || s.pending_resend || s.pending_trial || result) {
    const owner = await using(privileged(cfg, s.dbname), async (c) => {
      await binding(c, cfg, s)
      const key = 'owner-' + s.id
      return one(
        c,
        `select
        (select delivered_at from identity.outbox where dedup=$1) as delivered_at,
        (select delivered_at from identity.outbox where dedup=$2) as resent,
        case when $3 then (select min(at) from identity.events where action='trial.verified') end as verified`,
        [key, s.pending_resend ? key + '-' + s.pending_resend : null, !!s.pending_trial],
      )
    })
    if (owner.delivered_at || owner.resent || owner.verified)
      await using(privileged(cfg), async (c) => {
        if (owner.delivered_at && (s.awaiting_invite || result))
          await c.query(
            'update jobs set invitation_sent=$2 where shop=$1 and invitation_sent is null',
            [s.id, owner.delivered_at],
          )
        if (owner.resent)
          await c.query(
            'update web_subscriptions set resend_sent_at=$3 where shop=$1 and resend_key=$2 and resend_sent_at is null',
            [s.id, s.pending_resend, owner.resent],
          )
        if (owner.verified)
          await c.query(
            'update web_subscriptions set trial_started_at=$2 where shop=$1 and trial_started_at is null',
            [s.id, owner.verified],
          )
      })
  }
  return result
}

export async function deliverAffiliateLogin(cfg) {
  return using(privileged(cfg), (c) =>
    tx(c, async () => {
      await c.query(
        'delete from affiliate_logins where expires_at<=now() and (session_expires is null or session_expires<=now())',
      )
      const row = await one(
        c,
        `select l.*,a.email as recipient from affiliate_logins l
      join affiliate_reviews a on a.application=l.affiliate where l.envelope is not null
      and a.decision='approved' and l.next_try<=now() and l.expires_at>now()
      order by l.next_try limit 1 for update of l skip locked`,
      )
      if (!row) return
      try {
        const secret = open(cfg, 'affiliate-' + row.affiliate, row.envelope)
        requireThat(hash(secret) === row.digest && /^[\w-]{43}$/.test(secret))
        const url = websiteOrigin(cfg) + '/affiliate/dashboard#token=' + secret
        const notice =
          'This single-use link expires 15 minutes after the request. If you did not request access, you can ignore this email.'
        await send(cfg, row, {
          subject: 'Sign in to your BeautyLedger affiliate dashboard',
          text: 'Open your affiliate dashboard\n' + url + '\n\n' + notice,
          html:
            '<p><a href="' +
            url +
            '">Open your BeautyLedger affiliate dashboard</a></p><p>' +
            notice +
            '</p>',
        })
      } catch {
        await c.query(
          "update affiliate_logins set attempts=attempts+1,next_try=now()+interval '1 minute' where id=$1",
          [row.id],
        )
        console.error(JSON.stringify({ event: 'affiliate_login_retry' }))
        return
      }
      await c.query(
        'update affiliate_logins set sent_at=now(),envelope=null,next_try=null where id=$1',
        [row.id],
      )
      return row.id
    }),
  )
}

export async function deliverEnquiry(cfg) {
  const inboxes = {
    contact: cfg.env === 'local' ? 'contact@example.test' : cfg.contactInbox,
    affiliate: cfg.env === 'local' ? 'affiliate@example.test' : cfg.affiliateInbox,
  }
  const kinds = Object.keys(inboxes).filter((k) => z.email().safeParse(inboxes[k]).success)
  if (!kinds.length) return
  return using(privileged(cfg), (c) =>
    tx(c, async () => {
      const row = await one(
        c,
        `select * from web_enquiries where delivered_at is null and next_try<=now()
      and kind=any($1) order by next_try limit 1 for update skip locked`,
        [kinds],
      )
      if (!row) return
      const subject =
        row.kind === 'contact'
          ? 'BeautyLedger website enquiry'
          : 'BeautyLedger affiliate application'
      const text = Object.entries(row.details)
        .map(([field, value]) => field + '\n' + value)
        .join('\n\n')
      const html =
        '<pre>' +
        text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') +
        '</pre>'
      try {
        await send(cfg, { id: row.id, recipient: inboxes[row.kind] }, { subject, text, html })
      } catch {
        await c.query(
          `update web_enquiries set attempts=attempts+1,
       next_try=now()+interval '1 minute'*least(60,attempts+1) where id=$1`,
          [row.id],
        )
        console.error(JSON.stringify({ event: 'website_mail_retry', kind: row.kind }))
        return
      }
      await c.query('update web_enquiries set delivered_at=now(),next_try=null where id=$1', [
        row.id,
      ])
      return row.id
    }),
  )
}
