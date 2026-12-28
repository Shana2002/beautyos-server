import { hash, token, seal } from '../../packages/db/runtime.mjs'
export async function queueInvite(c, cfg, s, email, purpose, dedup) {
  const raw = token(),
    digest = hash(raw)
  const url =
    (cfg.env === 'local' ? 'http://' + s.host + ':' + cfg.webPort : 'https://' + s.host) +
    '/welcome#type=' +
    purpose +
    '&token=' +
    raw
  const r = await c.query(
    'insert into identity.outbox(dedup,recipient,envelope) values($1,$2,$3) on conflict do nothing',
    [dedup, email, seal(cfg, s.installation, url)],
  )
  if (r.rowCount)
    await c.query(
      "insert into identity.links(digest,email,purpose,expires) values($1,$2,$3,now()+interval '1 hour')",
      [digest, email, purpose],
    )
}
