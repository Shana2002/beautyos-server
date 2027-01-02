import { useState } from 'react'
import { z } from 'zod'
import {
  appName,
  businessTimeZone,
  CashRejected,
  formatLkr,
  selector,
  type Client,
  type Member,
} from '@beautyos/shared'
import {
  CalendarDays,
  Copy,
  Download,
  Landmark,
  MessageSquareText,
  RefreshCw,
  Smartphone,
} from 'lucide-react'
import { Destination, salonPaths } from './navigation'
import { useShop } from './shop'
import { useStaffData, useStaffSave } from './staffRequests'
import './settings.css'

export const planDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: businessTimeZone,
  dateStyle: 'medium',
  timeStyle: 'medium',
})

function PaymentPlan({ me }: { me: Member }) {
  const plan = me.paymentPlan
  const end = me.paidUntil ?? me.trialEndsAt
  const contact = (
    <a href="https://beautyledger.app/contact" rel="noreferrer">
      Contact {appName}
    </a>
  )
  return (
    <section className="panel shop-options" aria-label="Payment plan">
      <h2>
        <CalendarDays size={21} /> Payment plan
      </h2>
      {plan && end ? (
        <>
          <dl className="plan-details">
            <div>
              <dt>Billing cycle</dt>
              <dd>{plan.cycle === 'annual' ? 'Annual' : 'Monthly'}</dd>
            </div>
            <div>
              <dt>Plan price</dt>
              <dd>{formatLkr(plan.amountCents)}</dd>
            </div>
            <div>
              <dt>{me.paidUntil ? 'Paid until' : 'Free trial ends'} (Sri Lanka time)</dt>
              <dd>
                <time dateTime={end}>{planDate.format(new Date(end))}</time>
              </dd>
            </div>
          </dl>
          <p>
            SMS is billed separately. {contact} to {me.paidUntil ? 'renew' : 'activate'} your plan.
          </p>
        </>
      ) : end ? (
        <p>Plan details are unavailable. Refresh to try again.</p>
      ) : (
        <p>This salon has no website subscription. {contact} for billing details.</p>
      )}
    </section>
  )
}

const activation = z.object({ code: selector, qr: z.string().startsWith('data:image/png;base64,') })
function AndroidSetup({ code, qr }: z.infer<typeof activation>) {
  const shop = useShop()
  const [message, setMessage] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setMessage('Shop code copied.')
    } catch {
      setMessage('Select the shop code and copy it manually.')
    }
  }
  return (
    <div className="shop-activation">
      <img width="174" height="174" src={qr} alt={shop.displayName + ' activation QR code'} />
      <div>
        <p>
          In the {appName} staff app, tap <strong>Scan QR code</strong> or enter the shop code and
          tap <strong>Find shop</strong>. Confirm <strong>{shop.displayName}</strong>, then sign in
          with your own staff account.
        </p>
        <div className="shop-code">
          Shop code <code>{code}</code>
        </div>
        <div className="activation-actions">
          <button type="button" onClick={copy}>
            <Copy size={17} /> Copy shop code
          </button>
          <a className="destination" href={qr} download={`${appName}-${shop.slug}-QR.png`}>
            <Download size={17} /> Download QR
          </a>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </div>
  )
}

async function read(client: Client) {
  const result = await client.rpc('shop_settings')
  if (result.error) throw result.error
  return z
    .object({
      staff_deposits: z.boolean(),
      revision: z.number(),
      activation: activation.optional(),
    })
    .parse(result.data)
}
export function ShopSettings({
  client,
  me,
  refreshAccess,
}: {
  client: Client
  me: Member
  refreshAccess: () => void
}) {
  const { data, refresh, failed } = useStaffData(client, read)
  const [notice, say] = useState('')
  const save = useStaffSave(
    async (payload: { key: string; enabled: boolean; revision: number }) => {
      const result = await client.rpc('save_shop_settings', {
        request_key: payload.key,
        payload: { staff_deposits: payload.enabled, revision: payload.revision },
      })
      if (result.error) {
        if (result.status >= 400 && result.status < 500)
          throw new CashRejected(
            'Settings changed or access denied. Refresh to check the current setting.',
          )
        throw result.error
      }
      return payload.enabled
    },
    (enabled) => {
      say(
        enabled
          ? 'Staff deposits enabled. Staff can refresh Cash to see the change.'
          : 'Staff deposits disabled.',
      )
      refresh()
    },
  )
  return (
    <>
      <header>
        <h1>Settings</h1>
        <button
          disabled={save.frozen}
          onClick={() => {
            say('')
            refreshAccess()
            refresh()
          }}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </header>
      <PaymentPlan me={me} />
      <section className="panel shop-options" aria-label="Android staff app">
        <h2>
          <Smartphone size={21} /> Android staff app
        </h2>
        {data?.activation ? (
          <AndroidSetup {...data.activation} />
        ) : data || failed ? (
          <p role="alert">Could not load the shop code. Refresh to try again.</p>
        ) : (
          <p role="status">Loading shop code…</p>
        )}
      </section>
      <section className="panel shop-options">
        <h2>
          <Landmark size={21} /> Cash permissions
        </h2>
        {data ? (
          <label className="shop-switch">
            <span>
              Allow staff to record deposits
              <small>
                All staff can mark cash in transit before the closing count on the web and mobile
                app. Only administrators can confirm bank credits or close the drawer.
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label="Allow staff to record deposits"
              checked={data.staff_deposits}
              disabled={save.frozen}
              onChange={(e) => {
                say('')
                void save.submit({
                  key: crypto.randomUUID(),
                  enabled: e.target.checked,
                  revision: data.revision,
                })
              }}
            />
          </label>
        ) : failed ? (
          <p role="alert">Could not load settings. Check the salon upgrade and refresh.</p>
        ) : (
          <p>Loading settings…</p>
        )}
        {notice && <p role="status">{notice}</p>}
        {save.error && <p role="alert">{save.error}</p>}
        {save.retry && (
          <button disabled={save.busy} onClick={save.retry}>
            Check and retry
          </button>
        )}
      </section>
      <section className="panel shop-options">
        <h2>
          <MessageSquareText size={21} /> Customer messages
        </h2>
        <p>Register a sender ID, choose SMS templates and manage birthday greetings.</p>
        <Destination to={salonPaths.SMS}>Manage SMS</Destination>
      </section>
    </>
  )
}
