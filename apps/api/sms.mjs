import { z } from 'zod'
import { smsMode as mode } from '../../packages/db/sms.mjs'
import {
  binding,
  hash,
  one,
  open,
  requireThat,
  runtime,
  seal,
  tx,
  using,
} from '../../packages/db/runtime.mjs'
import {
  defaultSms,
  renderSms,
  senderId,
  smsApplication,
  smsConfig,
} from '../../packages/shared/src/sms.ts'

const revision = z.int().positive()
const stateFields = 'revision,status,sender,feedback,submitted_at'
function checkDocument(value) {
  const match =
    /^data:(application\/pdf|image\/jpeg|image\/png);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  requireThat(match)
  const bytes = Buffer.from(match[2], 'base64')
  requireThat(
    bytes.length >= 10 && bytes.length <= 1572864 && bytes.toString('base64') === match[2],
  )
  const signature = {
    'application/pdf': '255044462d',
    'image/jpeg': 'ffd8ff',
    'image/png': '89504e470d0a1a0a',
  }[match[1]]
  requireThat(bytes.subarray(0, 8).toString('hex').startsWith(signature))
}
export const smsRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('apply'), revision, application: smsApplication }),
  z.strictObject({ action: z.literal('withdraw'), revision }),
  z.strictObject({ action: z.literal('save'), revision, enabled: z.boolean(), config: smsConfig }),
  z.strictObject({
    action: z.literal('preview'),
    revision,
    kind: z.enum(['bill', 'marketing']),
    bill: z
      .string()
      .regex(/^[1-9]\d{0,15}$/)
      .optional(),
  }),
  z.strictObject({
    action: z.literal('send'),
    revision,
    kind: z.enum(['bill', 'marketing']),
    bill: z
      .string()
      .regex(/^[1-9]\d{0,15}$/)
      .optional(),
    digest: z.string().length(64),
  }),
])
const label = (s) => 'sms-application-' + s.installation

// Authenticated salon API. Never accept a sender ID, recipient or message body on a send request.
export async function manageSms(c, cfg, s, a, body) {
  requireThat(a.member.role === 'admin', 403)
  const input = smsRequest.parse(body)
  const state = await one(
    c,
    'select ' +
      stateFields +
      ',enabled,config from identity.sms_settings' +
      (input.action === 'read' ? '' : ' for update'),
  )
  if (!state.config.bill) state.config = defaultSms
  if (input.action === 'read') {
    const history = (
      await c.query(
        'select kind,state,count(*)::int as count,max(created_at) as created_at from identity.sms_queue group by kind,source,state order by max(created_at) desc limit 30',
      )
    ).rows
    return { ...state, history, mode: mode(cfg) }
  }
  requireThat(state.revision === input.revision, 409)
  const audit = (event) =>
    c.query('insert into identity.events(actor,action) values($1,$2)', [a.user_id, 'sms.' + event])
  if (input.action === 'apply') {
    requireThat(['off', 'changes'].includes(state.status), 409)
    checkDocument(input.application.certificate)
    if (input.application.supporting) checkDocument(input.application.supporting)
    await c.query(
      "update identity.sms_settings set revision=revision+1,status='pending',application=$1,feedback=null,submitted_at=now()",
      [seal(cfg, label(s), input.application)],
    )
  } else if (input.action === 'withdraw') {
    requireThat(['pending', 'changes'].includes(state.status), 409)
    await c.query(
      "update identity.sms_settings set revision=revision+1,status='off',application=null,feedback=null,submitted_at=null",
    )
  } else if (input.action === 'save') {
    requireThat(state.status === 'approved', 403)
    requireThat(!input.enabled || mode(cfg) !== 'unavailable', 409)
    await c.query('update identity.sms_settings set revision=revision+1,enabled=$1,config=$2', [
      input.enabled,
      input.config,
    ])
    await c.query(
      "update identity.sms_queue set state='cancelled' where state='queued' and (not $1 or (kind='birthday' and not $2) or (kind='marketing' and not $3) or (kind='bill' and $4))",
      [
        input.enabled,
        input.config.birthday.on,
        input.config.marketing.on,
        state.config.bill.on && !input.config.bill.on,
      ],
    )
  } else {
    const { kind, bill } = input
    requireThat(state.enabled && state.status === 'approved' && mode(cfg) !== 'unavailable', 403)
    requireThat(kind === 'bill' ? !!bill : !bill && state.config.marketing.on, 403)
    const template = state.config[kind].text
    const rows = (
      await c.query('select * from salon.sms_audience($1,$2) order by customer_id', [
        kind,
        bill ?? null,
      ])
    ).rows
    const first = rows[0]
    const day = (await one(c, "select (now() at time zone 'Asia/Colombo')::date::text as day")).day
    const source = kind === 'bill' ? first?.invoice : hash(day + '|' + template)
    const duplicate =
      !!source &&
      (await one(c, 'select 1 from identity.sms_queue where kind=$1 and source=$2 limit 1', [
        kind,
        source,
      ]))
    const digest = hash(
      JSON.stringify([s.installation, s.name, state.revision, kind, source, rows]),
    )
    if (input.action === 'preview') {
      return {
        count: duplicate ? 0 : rows.length,
        digest,
        example: duplicate
          ? 'This receipt or campaign is already recorded.'
          : first
            ? renderSms(template, s.name, first.name, first.number, first.total_cents)
            : kind === 'bill'
              ? 'Choose a paid bill with a customer and a unique mobile number.'
              : 'No eligible customers have opted in.',
        mobile: kind === 'bill' && first ? '•••• ' + first.mobile.slice(-4) : undefined,
      }
    }
    requireThat(first && !duplicate && digest === input.digest, 409)
    await c.query(
      'insert into identity.sms_queue(kind,source,customer_id,mobile,template,bill_number,total_cents) select $1,$2,customer_id,mobile,$3,$4,$5 from unnest($6::uuid[],$7::text[]) as recipients(customer_id,mobile)',
      [
        kind,
        source,
        template,
        first.number,
        first.total_cents,
        rows.map((x) => x.customer_id),
        rows.map((x) => x.mobile),
      ],
    )
    await audit('queue.' + kind)
    return { count: rows.length }
  }
  await audit(input.action)
  return { ok: true }
}

const operatorRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read'), shopId: z.string() }),
  z.strictObject({ action: z.literal('approve'), shopId: z.string(), revision, sender: senderId }),
  z.strictObject({
    action: z.literal('changes'),
    shopId: z.string(),
    revision,
    feedback: z.string().trim().min(1).max(300),
  }),
])
// Only accessible inside the existing authenticated operator session.
export async function reviewSms(cfg, control, body) {
  const input = operatorRequest.parse(body)
  const shop = await one(
    control,
    "select * from registry where id=$1 and environment=$2 and status='active' for share",
    [input.shopId, cfg.env],
  )
  requireThat(shop, 404)
  const result = await using(runtime(cfg, shop), (c) =>
    tx(c, async () => {
      await binding(c, cfg, shop)
      const state = await one(
        c,
        'select ' + stateFields + ',application from identity.sms_settings for update',
      )
      if (input.action === 'read') {
        return {
          ...state,
          application: state.application ? open(cfg, label(shop), state.application) : undefined,
        }
      }
      requireThat(state.status === 'pending' && input.revision === state.revision, 409)
      await c.query(
        'update identity.sms_settings set revision=revision+1,status=$1,sender=$2,feedback=$3,application=null',
        [
          input.action === 'approve' ? 'approved' : 'changes',
          input.sender ?? null,
          input.feedback ?? null,
        ],
      )
      return { ok: true }
    }),
  )
  await control.query('insert into audit(action,shop) values($1,$2)', [
    'sms.' + input.action,
    shop.id,
  ])
  return result
}
