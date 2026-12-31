import { appName } from '../../packages/shared/src/brand.ts'
import net from 'node:net'
import tls from 'node:tls'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { one, tx, open, requireThat, binding, using } from '../../packages/db/runtime.mjs'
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
        message.push(line)
        return
      }
      if (message) {
        const id = message.join('\n').match(/Message-ID: <([0-9a-f-]+)@/)?.[1]
        if (id) writeFileSync(join(inbox, id + '.eml'), message.join('\n'), { mode: 0o600 })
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
async function send(cfg, row, url) {
  const local = cfg.env === 'local'
  const from = local ? 'beautyledger@example.test' : process.env.SMTP_FROM
  requireThat(!cfg.disposable || local)
  requireThat(/^[^\s<>@]+@[^\s<>@]+$/.test(from) && !/[\r\n<>]/.test(row.recipient))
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
    await expect(
      [
        'Message-ID: <' + row.id + '@' + cfg.base + '>',
        `From: ${appName} <${from}>`,
        'To: ' + row.recipient,
        `Subject: ${appName} account access`,
        '',
        'Open this one-time link within one hour.',
        url,
        '.',
      ].join('\r\n'),
    )
  } finally {
    socket.end('QUIT\r\n')
  }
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
        await send(cfg, row, open(cfg, s.installation, row.envelope))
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
