import { hash, token, seal, requireThat } from '../../packages/db/runtime.mjs'

export function salonOrigin(cfg, s) {
  requireThat(s.host === s.slug + '.' + cfg.base && /^[a-z0-9.-]+$/.test(s.host))
  return cfg.env === 'local' ? 'http://' + s.host + ':' + cfg.webPort : 'https://' + s.host
}

function enqueue(c, cfg, s, dedup, email, url) {
  return c.query(
    'insert into identity.outbox(dedup,recipient,envelope) values($1,$2,$3) on conflict do nothing',
    [dedup, email, seal(cfg, s.installation, url)],
  )
}

// The setup session identifies a single successful password save. Never resend its token.
export function queuePasswordNotice(c, cfg, s, session) {
  const kind = session.purpose === 'invite' ? 'ready' : 'changed'
  return enqueue(c, cfg, s, kind + '-' + session.id, session.email, salonOrigin(cfg, s) + '/')
}

export async function queueInvite(c, cfg, s, email, purpose, dedup, replace = false) {
  const raw = token(),
    digest = hash(raw)
  const url = salonOrigin(cfg, s) + '/welcome#type=' + purpose + '&token=' + raw
  const r = await enqueue(c, cfg, s, dedup, email, url)
  if (r.rowCount) {
    if (replace)
      await c.query(
        'update identity.links set used=true where email=$1 and purpose=$2 and not used',
        [email, purpose],
      )
    await c.query(
      "insert into identity.links(digest,email,purpose,expires) values($1,$2,$3,now()+interval '1 hour')",
      [digest, email, purpose],
    )
  }
  return r.rowCount > 0
}
