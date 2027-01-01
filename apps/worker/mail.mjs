import { appName } from '../../packages/shared/src/brand.ts'
import net from 'node:net'
import tls from 'node:tls'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { one, tx, open, requireThat, binding, using, hash } from '../../packages/db/runtime.mjs'
import { salonOrigin } from '../api/mail.mjs'
import { accountEmail } from './account-email.mjs'
import { privileged } from './migrate.mjs'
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
  if (s.awaiting_invite || result) {
    const owner = await using(privileged(cfg, s.dbname), async (c) => {
      await binding(c, cfg, s)
      return one(c, 'select delivered_at from identity.outbox where dedup=$1', ['owner-' + s.id])
    })
    if (owner?.delivered_at)
      await using(privileged(cfg), (c) =>
        c.query('update jobs set invitation_sent=$2 where shop=$1 and invitation_sent is null', [
          s.id,
          owner.delivered_at,
        ]),
      )
  }
  return result
}
