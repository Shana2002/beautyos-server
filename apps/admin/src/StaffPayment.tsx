import { useState } from 'react'
import {
  billVersion,
  draftTotal,
  formatLkr,
  loadDrawer,
  localTime,
  parseLkr,
  post,
  receipt,
  salonDay,
  transferInput,
  unitPrice,
  type Catalog,
  type Client,
  type Posting,
  type Receipt,
} from '@beautyos/shared'
import { Destination, staffPaths } from './navigation'
import { DetailHeading } from './recordPosition'
import { checkoutSettings, useStaffData, useStaffSave } from './staffRequests'
import type { Draft } from './StaffCheckout'

async function paymentContext(client: Client) {
  const [policy, drawer] = await Promise.all([checkoutSettings(client), loadDrawer(client)])
  return { policy, drawer }
}

type Source = { draft: Draft; providers: Catalog['providers'] } | { replacement: Receipt }
type Payment = Exclude<Posting, { op: 'record_expense' }>

export function StaffPayment({
  client,
  source,
  cancel,
  saved,
}: {
  client: Client
  source: Source
  cancel: () => void
  saved: (sale: Receipt) => void
}) {
  const { data, failed, refresh } = useStaffData(client, paymentContext)
  const draft = 'draft' in source ? source.draft : undefined
  const sale = 'replacement' in source ? source.replacement : undefined
  const total = sale ? sale.total_cents : draftTotal(draft!.lines)!
  const [bank, setBank] = useState(false)
  const [cash, setCash] = useState('')
  const [reference, setReference] = useState('')
  const [amount, setAmount] = useState(String(total / 100))
  const [time, setTime] = useState(() => localTime(new Date().toISOString()))
  const [review, confirm] = useState<Payment>()
  const save = useStaffSave(
    async (request: Payment, retry) => receipt.parse(await post(client, request, retry)),
    saved,
  )
  const session = data?.drawer.session
  const tendered = parseLkr(cash)
  const input = bank
    ? data?.policy.transfers_enabled && transferInput(total, parseLkr(amount), reference, time)
    : tendered !== null && tendered >= total
      ? { tendered_cents: tendered }
      : null
  function prepare() {
    if (!input || !session || review) return
    const key = crypto.randomUUID()
    if (sale?.transfer)
      confirm({
        op: 'replace_payment',
        key,
        payload: {
          invoice_id: sale.id,
          transfer_id: sale.transfer.id,
          session_id: session.id,
          ...input,
        },
      })
    else if (draft)
      confirm({
        op: 'issue_invoice',
        key,
        payload: {
          bill: billVersion(draft.lines, session.id, crypto.randomUUID(), draft.customer),
          ...input,
        },
      })
  }
  const warning = failed
    ? 'Could not verify the drawer. Check your connection.'
    : !data
      ? ''
      : !session || session.business_date !== salonDay() || data.policy.today !== salonDay()
        ? 'Open today’s drawer in Cash before taking payment.'
        : session.counting
          ? 'Checkout is paused for a cash count.'
          : ''
  return (
    <>
      <header>
        <DetailHeading key={review?.key}>
          {review ? 'Confirm payment' : sale ? 'Replacement payment' : 'Payment'}
        </DetailHeading>
        <button disabled={save.frozen} onClick={cancel}>
          {sale ? 'Back to bill' : 'Back to items'}
        </button>
      </header>
      <div className="staff-pair">
        <section className="panel">
          <h2>{sale ? 'Bill #FS-' + sale.number : 'Order summary'}</h2>
          <strong>{sale?.customer ?? draft?.customer?.name ?? 'Walk-in customer'}</strong>
          {draft?.lines.map((line, i) => (
            <div key={i} className="stat">
              <span>
                {line.quantity} × {line.item.name}
                {line.provider && 'providers' in source && (
                  <small>{source.providers.find((p) => p.id === line.provider)?.name}</small>
                )}
                {line.adjustment && <small>{line.adjustment.reason}</small>}
              </span>
              <b>{formatLkr(line.quantity * unitPrice(line))}</b>
            </div>
          ))}
          {sale?.lines.map((l) => (
            <div key={l.id} className="stat">
              <span>
                {l.quantity} × {l.name}
              </span>
              <b>{formatLkr(l.quantity * l.unit_cents)}</b>
            </div>
          ))}
          <div className="stat total">
            Total <b>{formatLkr(total)}</b>
          </div>
        </section>
        <section className="panel">
          {warning ? (
            <div className="staff-stack">
              <p role="alert">{warning}</p>
              {data && <Destination to={staffPaths.Cash}>Cash drawer</Destination>}
              <button onClick={refresh}>Refresh</button>
            </div>
          ) : !data ? (
            <p role="status">Checking the drawer…</p>
          ) : review ? (
            <div className="staff-stack">
              <h2>{bank ? 'Bank transfer' : 'Cash payment'}</h2>
              {'tendered_cents' in review.payload ? (
                <>
                  <div className="stat">
                    Cash received <b>{formatLkr(review.payload.tendered_cents)}</b>
                  </div>
                  <div className="stat">
                    Change <b>{formatLkr(review.payload.tendered_cents - total)}</b>
                  </div>
                </>
              ) : (
                <>
                  <div className="stat">
                    Reported amount <b>{formatLkr(review.payload.transfer.amount_cents)}</b>
                  </div>
                  <p>
                    {review.payload.transfer.reference} · {review.payload.transfer.time}
                  </p>
                  <p>The bill stays unpaid until an administrator verifies the transfer.</p>
                </>
              )}
              {save.error && <p role="alert">{save.error}</p>}
              <button className="primary" disabled={save.busy} onClick={() => save.submit(review)}>
                {save.busy
                  ? 'Saving…'
                  : save.retry
                    ? 'Check and retry'
                    : bank
                      ? 'Record transfer'
                      : 'Confirm cash'}
              </button>
              {!save.frozen && <button onClick={() => confirm(undefined)}>Edit payment</button>}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                prepare()
              }}
            >
              <h2>Payment method</h2>
              {data.policy.transfers_enabled && (
                <div className="segments">
                  <button type="button" aria-pressed={!bank} onClick={() => setBank(false)}>
                    Cash
                  </button>
                  <button type="button" aria-pressed={bank} onClick={() => setBank(true)}>
                    Bank transfer
                  </button>
                </div>
              )}
              {bank ? (
                <>
                  <label>
                    Transfer reference
                    <input
                      required
                      maxLength={100}
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                    />
                  </label>
                  <label>
                    Reported amount (LKR)
                    <input
                      inputMode="decimal"
                      required
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  {parseLkr(amount) !== total && <p>Enter the exact bill total.</p>}
                  <label>
                    Transfer time today · Colombo
                    <input
                      type="time"
                      required
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                    />
                  </label>
                  <p>Bank transfers need administrator verification.</p>
                </>
              ) : (
                <>
                  <label>
                    Cash received (LKR)
                    <input
                      required
                      inputMode="decimal"
                      placeholder="0.00"
                      value={cash}
                      onChange={(e) => setCash(e.target.value)}
                    />
                  </label>
                  <button type="button" onClick={() => setCash(String(total / 100))}>
                    Exact amount
                  </button>
                  {tendered !== null && (
                    <div className="stat" aria-live="polite">
                      {tendered < total ? 'Short by' : 'Change'}{' '}
                      <b>{formatLkr(Math.abs(tendered - total))}</b>
                    </div>
                  )}
                </>
              )}
              <button className="primary" disabled={!input}>
                Review payment
              </button>
            </form>
          )}
        </section>
      </div>
    </>
  )
}
