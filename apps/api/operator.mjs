import QRCode from 'qrcode'
import { PNG } from 'pngjs'
import { z } from 'zod'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hash, id, one, requireThat, tx } from '../../packages/db/runtime.mjs'
import { registration } from '../../packages/db/contract.ts'
import { branding, logoFile, logoMaxEdge, shopName } from '../../packages/shared/src/shop.ts'
import { cookie } from './auth.mjs'
import { operatorAccess } from './operatorAuth.mjs'
import { reserve, code } from './registration.mjs'
import { reviewSms } from './sms.mjs'
import { affiliateDirectory, reviewAffiliate, recordPayment, recordPayout } from './affiliates.mjs'
export const apiOrigin = (cfg) =>
  cfg.env === 'local' ? 'http://api.localhost:' + cfg.webPort : 'https://api.' + cfg.base

// Encode only bounded pixels. Client filenames, metadata and original file bytes stay off the server.
const edge = z.int().min(1).max(logoMaxEdge)
const logoUpload = z.object({ width: edge, height: edge, rgba: z.string() }).strict()
async function saveLogo(cfg, installation, upload) {
  const { width, height, rgba } = logoUpload.parse(upload)
  const size = width * height * 4
  requireThat(rgba.length === Math.ceil(size / 3) * 4)
  const data = Buffer.from(rgba, 'base64')
  requireThat(data.length === size && data.toString('base64') === rgba)
  const bytes = PNG.sync.write({ width, height, data }, { deflateLevel: 6 })
  const directory = join(cfg.root, 'branding', installation)
  const file = 'logo-' + hash(bytes) + '.png'
  const tmp = join(directory, '.' + id())
  await mkdir(directory, { recursive: true, mode: 0o700 })
  try {
    await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 })
    await rename(tmp, join(directory, file))
  } finally {
    await rm(tmp, { force: true })
  }
  return apiOrigin(cfg) + '/api/branding/' + installation + '/' + file
}

export function config(cfg, s) {
  return {
    environment: cfg.env,
    displayName: s.name,
    shopId: s.id,
    installationId: s.installation,
    slug: s.slug,
    configVersion: s.revision,
    branding: s.branding,
    apiOrigin: apiOrigin(cfg),
  }
}
export async function shopActivation(code) {
  return { code, qr: await QRCode.toDataURL(code, { scale: 12 }) }
}
async function directory(c, cfg, demo) {
  const shops = (
    await c.query(
      `select r.*,w.plan,w.amount_cents,w.details,w.payment_mode,w.accepted_at,w.trial_started_at,
      w.trial_ends_at,w.subscription_state,w.affiliate_code,w.payments,w.paid_until
      from registry r left join web_subscription_status w on w.shop=r.id
      where r.environment=$1 and r.status<>$2 order by r.created`,
      [cfg.env, 'deleted'],
    )
  ).rows
  const releases = (await c.query('select report from releases order by started')).rows.map(
    (x) => x.report,
  )
  const jobs = (await c.query("select * from jobs where step<>'cancelled' order by updated")).rows
  const q = await one(
    c,
    'select action,created+interval \'20 minutes\' as "expiresAt" from release_queue where finished is null',
  )
  return {
    base: cfg.base,
    environment: cfg.env,
    ...(!demo && { affiliates: await affiliateDirectory(c) }),
    shops: shops.map((s) => ({
      ...config(cfg, s),
      region: s.region,
      host: s.host,
      status: s.status,
      subscription: s.plan
        ? {
            plan: s.plan,
            amountCents: s.amount_cents,
            currency: 'LKR',
            smsIncluded: false,
            status: s.subscription_state,
            paymentMode: s.payments ? 'manual' : s.payment_mode,
            paidUntil: s.paid_until,
            payments: s.payments,
            registeredAt: s.accepted_at,
            trialStartedAt: s.trial_started_at,
            trialEndsAt: s.trial_ends_at,
            termsVersion: s.details.acceptedTermsVersion,
            ...(!demo && {
              affiliateCode: s.affiliate_code,
              owner: s.details.owner,
              billing: { name: s.details.billing.name, email: s.details.billing.email },
            }),
          }
        : null,
      schema: s.version,
      smsPending: s.status === 'active' && !!s.sms_pending,
      version: s.revision,
      lastRelease: s.last_release,
    })),
    jobs: jobs.map((j) => {
      const s = shops.find((s) => s.id === j.shop)
      return {
        id: j.id,
        shopId: j.shop,
        name: s.name,
        host: s.host,
        installationId: s.installation,
        region: s.region,
        action: j.request.action,
        step: j.step,
        done: j.done,
        failed: j.failure ? j.step : undefined,
        reason: j.failure || undefined,
        invitationSent: j.invitation_sent ?? undefined,
      }
    }),
    releases: releases.filter((r) => !r.preview),
    preview: releases.filter((r) => r.preview).at(-1),
    migrationRequest: q,
    lastDeployment: (await one(c, "select verified from cursors where component='web'"))?.verified,
  }
}
export async function operator(cfg, pool, req, reply) {
  const c = await pool.connect()
  try {
    return await tx(c, async () => {
      const { demo, digest, editing, signingIn, tokenAccess } = await operatorAccess(
        c,
        cfg,
        req,
        reply,
      )
      if (editing) return { ok: true }
      if (req.method === 'GET' || signingIn) {
        const account = await one(c, "select login_email from operators where kind='account'")
        return {
          ...(await directory(c, cfg, demo)),
          operatorEmail: account?.login_email,
          tokenAccess,
        }
      }
      const b = req.body
      if (b.affiliateReview || b.subscriptionPayment || b.affiliatePayout) {
        requireThat(!demo, 403)
        if (b.affiliateReview) return reviewAffiliate(c, cfg, b.affiliateReview)
        if (b.subscriptionPayment) return recordPayment(c, cfg, b.subscriptionPayment)
        return recordPayout(c, b.affiliatePayout)
      }
      if (b.smsReview) {
        requireThat(!demo, 403)
        return reviewSms(cfg, c, b.smsReview)
      }
      if (b.logout) {
        await c.query('delete from operators where digest=$1', [digest])
        cookie(cfg, reply, 'operator', '', 0)
        return { ok: true }
      }
      if (b.activation) {
        const s = await one(
          c,
          "select code from registry where id=$1 and environment=$2 and status='active'",
          [b.activation, cfg.env],
        )
        requireThat(s, 404)
        return shopActivation(s.code)
      }
      await c.query('select pg_advisory_xact_lock(280012)')
      if (b.request) {
        const { requestId, host, ...input } = b.request
        z.uuid().parse(requestId)
        const plan = registration.parse(input)
        requireThat(plan.environment === cfg.env && host === plan.slug + '.' + cfg.base)
        if (!b.confirm) {
          requireThat(
            !(await one(c, 'select 1 from registry where slug=$1 or host=$2', [plan.slug, host])),
            409,
          )
          return { cost: 'One isolated PostgreSQL database on the approved server.' }
        }
        requireThat(b.confirm === host)
        const shopId = await reserve(c, cfg, requestId, plan)
        await c.query("insert into audit(action,shop) values('setup.queued',$1)", [shopId])
        return { shopId }
      }
      if (b.cancel || b.retry) {
        const job = await one(c, 'select * from jobs where id=$1 for update', [b.cancel || b.retry])
        requireThat(
          job && (b.cancel ? job.step === 'reserved' && !job.done.length : job.failure),
          409,
        )
        await c.query('update jobs set step=$2,failure=null,updated=now() where id=$1', [
          job.id,
          b.cancel ? 'cancelled' : job.step,
        ])
        if (b.cancel)
          requireThat(
            (await one(c, 'select public.retire_reservation($1) as ok', [job.id])).ok,
            409,
          )
        await c.query('insert into audit(action,shop) values($1,$2)', [
          b.cancel ? 'setup.cancelled' : 'setup.retry',
          job.shop,
        ])
      } else if (b.manage || b.brand) {
        const x = b.brand || b
        const s = await one(c, 'select * from registry where id=$1 and environment=$2 for update', [
          x.shopId,
          cfg.env,
        ])
        requireThat(
          s && s.revision === x.version && ['active', 'suspended'].includes(s.status),
          409,
        )
        if (b.brand) {
          requireThat(/^[a-f0-9]{24}$/.test(s.installation))
          const displayName = shopName.parse(x.displayName)
          const details = branding.parse(x.branding)
          if (x.logoUpload !== undefined) {
            requireThat(details.logoUrl === null)
            details.logoUrl = await saveLogo(cfg, s.installation, x.logoUpload)
          } else if (details.logoUrl !== null) {
            const file = details.logoUrl.split('/').pop()
            requireThat(
              logoFile.test(file) &&
                details.logoUrl ===
                  apiOrigin(cfg) + '/api/branding/' + s.installation + '/' + file &&
                existsSync(join(cfg.root, 'branding', s.installation, file)),
            )
          }
          await c.query('update registry set name=$2,branding=$3,revision=revision+1 where id=$1', [
            s.id,
            displayName,
            details,
          ])
        } else {
          const action = z
            .enum(['Suspend', 'Reactivate', 'Revoke sessions', 'Rotate code'])
            .parse(b.manage)
          requireThat((s.status === 'suspended') === (action === 'Reactivate'), 409)
          const status =
            action === 'Suspend' ? 'suspended' : action === 'Reactivate' ? 'incomplete' : 'active'
          await c.query(
            'update registry set status=$2,code=$3,revision=revision+1,epoch=epoch+1 where id=$1',
            [s.id, status, action === 'Rotate code' ? code() : s.code],
          )
          if (action === 'Reactivate')
            await c.query("update jobs set step='reactivate',failure=null where shop=$1", [s.id])
        }
        await c.query('insert into audit(action,shop) values($1,$2)', [b.manage || 'brand', s.id])
      } else if (b.migration) {
        const action = z.enum(['preview', 'retry', 'resume']).parse(b.migration)
        if (action !== 'preview') {
          const r = (
            await one(
              c,
              "select report from releases where not (report->>'preview')::boolean order by started desc limit 1",
            )
          )?.report
          requireThat(
            r?.id === b.releaseId &&
              r.commit === cfg.sha &&
              ['running', 'failed'].includes(r.phase),
            409,
          )
        }
        await c.query(
          'insert into release_queue(id,action,revision) values(gen_random_uuid(),$1,$2)',
          [action, cfg.sha],
        )
      } else requireThat(false)
      return { ok: true }
    })
  } finally {
    c.release()
  }
}
