import { z } from 'zod'
import { password } from '../../packages/db/contract.ts'
import { hash, one, requireThat, token } from '../../packages/db/runtime.mjs'
import { cookie, encode, matches, readCookie } from './auth.mjs'

const email = z.string().trim().toLowerCase().pipe(z.email().max(254))
const login = z.strictObject({ email, password: z.string().min(1).max(256) })
const account = z.strictObject({
  email,
  password,
  currentPassword: z.string().min(1).max(256).optional(),
  replace: z.boolean(),
})

async function startSession(c, cfg, reply, kind) {
  const key = token()
  await c.query(
    "insert into operators(digest,kind,expires) values($1,$2,now()+interval '20 minutes')",
    [hash(key), kind],
  )
  cookie(cfg, reply, 'operator', key, 1200)
  await c.query("insert into audit(action) values('operator.login')")
}

export async function operatorAccess(c, cfg, req, reply) {
  const route = req.routeOptions.url
  const demo = route === '/api/operator-demo'
  const signingIn = route === '/api/operator/login'
  const editing = route === '/api/operator/account'
  const digest = hash(readCookie(cfg, req, 'operator'))
  // Serialize credential replacement with session issuance and one-time token exchange.
  if (editing || signingIn || req.headers.authorization)
    await c.query('select pg_advisory_xact_lock(280013)')
  let kind
  if (demo) {
    requireThat(cfg.env === 'local' && req.headers['x-beautyos-preview'] === 'fixtures', 403)
    requireThat(!(await one(c, "select 1 from operators where kind='account'")), 403)
  } else if (signingIn) {
    const input = login.parse(req.body)
    const row = await one(
      c,
      "select password_hash from operators where kind='account' and login_email=$1",
      [input.email],
    )
    // Run the same password derivation for an unknown email.
    requireThat(await matches(input.password, row?.password_hash), 401)
    kind = 'password-session'
    await startSession(c, cfg, reply, kind)
  } else if (req.headers.authorization) {
    requireThat(req.method === 'GET' && /^Bearer [\w-]{43}$/.test(req.headers.authorization), 403)
    const exchange = hash(req.headers.authorization.slice(7))
    requireThat(
      await one(
        c,
        "delete from operators where digest=$1 and kind='exchange' and expires>now() returning kind",
        [exchange],
      ),
      403,
    )
    kind = 'session'
    await startSession(c, cfg, reply, kind)
  } else {
    const session = await one(
      c,
      "select kind from operators where digest=$1 and kind in ('session','password-session') and expires>now()",
      [digest],
    )
    requireThat(session, 403)
    kind = session.kind
  }
  if (editing) {
    const input = account.parse(req.body)
    const existing = await one(c, "select password_hash from operators where kind='account'")
    requireThat(input.replace === !!existing, 409)
    // A maintenance token authorizes setup or recovery. A password session must reauthenticate.
    if (kind === 'password-session')
      requireThat(
        existing && (await matches(input.currentPassword ?? '', existing.password_hash)),
        401,
      )
    const passwordHash = await encode(input.password)
    // 'account' is outside the namespace of hex token digests. Only one login can exist.
    await c.query(
      "delete from operators where kind in ('account','session','password-session','exchange')",
    )
    await c.query(
      "insert into operators(digest,kind,expires,login_email,password_hash) values('account','account','infinity',$1,$2)",
      [input.email, passwordHash],
    )
    await c.query('insert into audit(action) values($1)', [
      existing ? 'operator.login.changed' : 'operator.login.created',
    ])
    cookie(cfg, reply, 'operator', '', 0)
  }
  return { demo, digest, editing, signingIn, tokenAccess: kind === 'session' }
}
