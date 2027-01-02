import { appName } from '../../packages/shared/src/brand.ts'
import { randomBytes, scrypt, timingSafeEqual, createHmac } from 'node:crypto'
import { promisify } from 'node:util'
import { SignJWT, jwtVerify } from 'jose'
import QRCode from 'qrcode'
import { z } from 'zod'
import { hash, open, seal, one, requireThat, token } from '../../packages/db/runtime.mjs'
import { password } from '../../packages/db/contract.ts'
import { queueInvite, queuePasswordNotice } from './mail.mjs'
const derive = promisify(scrypt)
let hashing = 0
export async function encode(value, salt = token()) {
  // Bound concurrent scrypt memory inside the small VPS API container.
  requireThat(hashing < 2, 503)
  hashing++
  let key
  try {
    key = await derive(value, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 })
  } finally {
    hashing--
  }
  return salt + ':' + key.toString('hex')
}
export async function matches(value, encoded) {
  const result = await encode(value, encoded?.split(':')[0])
  return (
    !!encoded &&
    result.length === encoded.length &&
    timingSafeEqual(Buffer.from(result), Buffer.from(encoded))
  )
}
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export const secret = () => Array.from(randomBytes(32), (b) => alphabet[b & 31]).join('')
export function totp(key, counter = Math.floor(Date.now() / 30000)) {
  const bits = [...key].map((x) => alphabet.indexOf(x).toString(2).padStart(5, '0')).join('')
  const seed = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const data = Buffer.alloc(8)
  data.writeBigUInt64BE(BigInt(counter))
  const h = createHmac('sha1', seed).update(data).digest()
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0')
}
export function cookie(cfg, reply, kind, value, age) {
  const secure = cfg.env !== 'local'
  reply.header(
    'Set-Cookie',
    (secure ? '__Host-' : '') +
      'bos_' +
      kind +
      '=' +
      value +
      '; HttpOnly; Path=/; SameSite=Strict; Max-Age=' +
      age +
      (secure ? '; Secure' : ''),
  )
}
export function readCookie(cfg, req, kind) {
  const name = (cfg.env === 'local' ? '' : '__Host-') + 'bos_' + kind + '='
  return (
    req.headers.cookie
      ?.split(/; */)
      .find((s) => s.startsWith(name))
      ?.slice(name.length) || ''
  )
}
const jwtKey = (cfg) =>
  Buffer.from(cfg.readSecret('runtime-' + (process.env.BOS_KEY_VERSION || '1')), 'base64url')
const audience = (cfg, s) => [cfg.env, s.id, s.installation].join('.')
async function issue(c, cfg, s, reply, user, mobile, purpose = null) {
  const access = token(),
    refresh = mobile ? token() : null
  await c.query(
    `insert into identity.sessions(user_id,digest,refresh_digest,epoch,purpose,not_after,expires) values($1,$2,$3,$4,$5,now()+interval '12 hours',now()+interval '5 minutes')`,
    [user, hash(access), refresh ? hash(refresh) : null, s.epoch, purpose],
  )
  if (!mobile) cookie(cfg, reply, 'account', access, 43200)
  const session = { user: { id: user } }
  if (mobile)
    Object.assign(session, {
      refresh_token: refresh,
      expires: Date.now() + 300000,
      access_token: await new SignJWT({ access })
        .setProtectedHeader({ alg: 'HS256' })
        .setAudience(audience(cfg, s))
        .setExpirationTime('5m')
        .sign(jwtKey(cfg)),
    })
  return { session }
}
export async function principal(c, cfg, s, req, mobile, allowSetup = false) {
  let access = readCookie(cfg, req, 'account')
  if (mobile) {
    try {
      access = (
        await jwtVerify((req.headers.authorization || '').replace(/^Bearer /, ''), jwtKey(cfg), {
          algorithms: ['HS256'],
          audience: audience(cfg, s),
        })
      ).payload.access
    } catch {
      requireThat(false, 401)
    }
  }
  const a = await one(
    c,
    `select se.*,u.email,u.password_hash,u.totp,u.last_counter from identity.sessions se join identity.users u on u.id=se.user_id where se.digest=$1 and se.epoch=$2 and se.not_after>now() and (se.purpose is null or se.expires>now())`,
    [hash(access), s.epoch],
  )
  requireThat(a && (allowSetup || !a.purpose), 401)
  await c.query("select set_config('beautyos.claims',$1,true)", [
    JSON.stringify({ sub: a.user_id, session_id: a.id }),
  ])
  if (!a.purpose) {
    a.member = (await one(c, 'select public.my_access() member')).member
    requireThat(a.member, 401)
    if (a.member.role === 'mfa') requireThat(a.expires > Date.now(), 401)
    else if (!req.url.endsWith('calendar/subscribe') && !req.url.endsWith('operations/my_access'))
      await c.query(
        "update identity.sessions set not_after=now()+interval '12 hours' where id=$1 and not_after<now()+interval '11 hours 55 minutes'",
        [a.id],
      )
  }
  return a
}
const factors = (totp) => ({ totp: totp ? [{ id: 'totp' }] : [], all: [] })
const audit = (c, action, actor, subject) =>
  c.query('insert into identity.events(action,actor,subject) values($1,$2,$3)', [
    action,
    actor,
    subject,
  ])
export async function auth(c, cfg, s, req, reply, mobile, action, onTrial) {
  const body = req.body
  if (action === 'login') {
    const input = z
      .strictObject({ email: z.email().max(254), password: z.string().max(256) })
      .parse(body)
    const user = await one(c, 'select * from identity.users where email=$1', [
      input.email.toLowerCase(),
    ])
    if (!(await matches(input.password, user?.password_hash))) {
      await audit(c, 'login.denied', user?.id)
      reply.code(401)
      return { code: 'DENIED' }
    }
    await audit(c, 'login', user.id)
    return issue(c, cfg, s, reply, user.id, mobile)
  }
  if (action === 'refresh' && mobile) {
    const row = await one(
      c,
      'delete from identity.sessions where refresh_digest=$1 and epoch=$2 and not_after>now() and purpose is null returning user_id',
      [hash(z.string().length(43).parse(body.refresh_token)), s.epoch],
    )
    requireThat(row, 401)
    return issue(c, cfg, s, reply, row.user_id, true)
  }
  if (action === 'recover' && !mobile) {
    const email = z.email().parse(body.email).toLowerCase()
    const user = await one(c, 'select id from identity.users where email=$1', [email])
    if (user)
      await queueInvite(
        c,
        cfg,
        s,
        email,
        'recovery',
        'recover-' + user.id + '-' + Math.floor(Date.now() / 60000),
      )
    return { ok: true }
  }
  if (action === 'link' && !mobile) {
    const row = await one(
      c,
      'update identity.links set used=true where digest=$1 and not used and expires>now() returning *',
      [hash(z.string().length(43).parse(body.token))],
    )
    requireThat(row, 403)
    let user = await one(c, 'select id,totp from identity.users where email=$1', [row.email])
    if (row.purpose === 'invite') {
      requireThat(!user, 403)
      user = await one(
        c,
        'insert into identity.users(email,invited_at) values($1,now()) returning id',
        [row.email],
      )
    }
    requireThat(user, 403)
    await issue(c, cfg, s, reply, user.id, false, row.purpose)
    return factors(user.totp)
  }
  const a = await principal(c, cfg, s, req, mobile, true)
  if (action === 'logout') {
    await c.query('delete from identity.sessions where id=$1', [a.id])
    cookie(cfg, reply, 'account', '', 0)
    return { ok: true }
  }
  requireThat(!mobile, 403)
  if (action === 'factors') return factors(a.totp)
  if (action === 'password') {
    requireThat(a.purpose && (!a.totp || a.verified), 403)
    const value = password.parse(body.password)
    requireThat(!(await matches(value, a.password_hash)), 400)
    await c.query(
      'update identity.users set password_hash=$2,email_confirmed_at=now() where id=$1',
      [a.user_id, await encode(value)],
    )
    await c.query('delete from identity.sessions where user_id=$1', [a.user_id])
    await c.query('update identity.links set used=true where email=$1', [a.email])
    await audit(c, 'password.changed', a.user_id)
    await queuePasswordNotice(c, cfg, s, a)
    return { ok: true }
  }
  const label = s.installation + '/' + a.user_id
  if (action === 'enroll') {
    requireThat(a.member?.role === 'mfa' && !a.totp, 403)
    const seed = secret()
    await c.query('update identity.sessions set pending_factor=$1 where id=$2', [
      seal(cfg, label, seed),
      a.id,
    ])
    const uri =
      `otpauth://totp/${appName}:` +
      encodeURIComponent(s.name + ' ' + a.email) +
      '?secret=' +
      seed +
      `&issuer=${appName}`
    return { id: 'totp', totp: { secret: seed, qr_code: await QRCode.toDataURL(uri) } }
  }
  if (action === 'verify') {
    const encrypted = a.totp || a.pending_factor
    requireThat(encrypted, 403)
    const seed = open(cfg, label, encrypted)
    const now = Math.floor(Date.now() / 30000)
    const counter = [now, now - 1, now + 1].find((n) => totp(seed, n) === body.code)
    requireThat(counter, 403)
    const r = await c.query(
      'update identity.users set totp=$1,last_counter=$2 where id=$3 and coalesce(last_counter,0)<$2 and (totp is null or totp=$1)',
      [encrypted, counter, a.user_id],
    )
    requireThat(r.rowCount, 403)
    await c.query('update identity.sessions set verified=true,pending_factor=null where id=$1', [
      a.id,
    ])
    await audit(c, 'totp.verified', a.user_id)
    if (
      !a.purpose &&
      !a.totp &&
      a.member?.role === 'mfa' &&
      a.email === s.trial_email &&
      !s.trial_started_at
    ) {
      const { at } = await one(c, 'select clock_timestamp() as at')
      await c.query("insert into identity.events(at,action,actor) values($1,'trial.verified',$2)", [
        at,
        a.user_id,
      ])
      onTrial(at)
    }
    return { ok: true }
  }
  requireThat(false, 404)
}
export async function employeeMail(c, cfg, s, a, body) {
  requireThat(a.member.role === 'admin', 403)
  const { employee, action } = z
    .strictObject({ employee: z.uuid(), action: z.literal('reset-password').optional() })
    .parse(body)
  const target = (await one(c, 'select public.list_employees() roster')).roster.find(
    (x) => x.id === employee,
  )
  requireThat(
    target?.active &&
      target.email &&
      (action ? target.role === 'staff' && target.linked : !target.linked),
    403,
  )
  requireThat(
    !(await one(
      c,
      "select 1 from identity.links where email=$1 and issued>now()-interval '1 minute'",
      [target.email],
    )),
    429,
  )
  const purpose = action ? 'recovery' : 'invite'
  await queueInvite(
    c,
    cfg,
    s,
    target.email,
    purpose,
    purpose + '-' + employee + '-' + Math.floor(Date.now() / 60000),
  )
  await audit(c, purpose + '.requested', a.user_id, employee)
  return { sent: true }
}
