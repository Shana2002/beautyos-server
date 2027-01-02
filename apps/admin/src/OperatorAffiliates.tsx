import { useState, type FormEvent } from 'react'
import { message, type Directory, type Update } from './operatorApi'

type Actions = { busy: boolean; update: Update }
const money = (amount: number) => 'LKR ' + (amount / 100).toLocaleString('en-US')
const date = (value: string) =>
  new Date(value).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Colombo' })

type Receipt = Actions & { amountCents: number } & (
    { paymentId: string } | { shopId: string; cycle: number }
  )

export function ReceiptForm(props: Receipt) {
  const [error, setError] = useState('')
  const payout = 'paymentId' in props
  const amount = money(props.amountCents)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const reference = new FormData(event.currentTarget).get('reference')
    setError('')
    try {
      if ('paymentId' in props)
        await props.update(
          { affiliatePayout: { paymentId: props.paymentId, reference } },
          'Commission payout recorded.',
        )
      else
        await props.update(
          {
            subscriptionPayment: {
              shopId: props.shopId,
              cycle: props.cycle,
              amountCents: props.amountCents,
              reference,
            },
          },
          'Subscription payment recorded.',
        )
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <details className="op-receipt-form">
      <summary>{payout ? 'Record payout' : 'Record subscription payment'}</summary>
      <form onSubmit={save}>
        <p>
          {payout
            ? 'Confirm the transfer to this affiliate.'
            : 'Confirm the full payment for cycle ' + props.cycle + '. Exclude SMS charges.'}{' '}
          This entry records an external payment. It moves no money.
        </p>
        <label>
          {payout ? 'Payout' : 'Payment'} reference
          <input
            name="reference"
            required
            minLength={3}
            maxLength={100}
            pattern="[A-Za-z0-9._\/\-]+"
            title="Use letters, numbers, dots, underscores, slashes and hyphens."
          />
        </label>
        <label className="op-verified">
          <input type="checkbox" required />I verified the {amount}{' '}
          {payout ? 'transfer' : 'payment'}.
        </label>
        {error && (
          <p role="alert" className="op-error">
            {error}
          </p>
        )}
        <button disabled={props.busy} type="submit" className="primary">
          Confirm {payout ? 'payout' : 'payment'}
        </button>
      </form>
    </details>
  )
}

export function OperatorAffiliates({ data, busy, update }: Actions & { data: Directory }) {
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [action, setAction] = useState<{ id: string; decision: 'approved' | 'declined' }>()
  if (!data.affiliates)
    return <p>Sign in with operator credentials to review affiliate applications.</p>
  const { program, applications, commissions } = data.affiliates
  const shown = applications.filter(
    (a) =>
      (filter === 'all' || filter === a.status) &&
      [a.code, a.details.email, a.details.fullName].some((v) =>
        v?.toLowerCase().includes(search.trim().toLowerCase()),
      ),
  )
  const sum = (rows: typeof commissions) =>
    money(rows.reduce((total, r) => total + r.commissionCents, 0))
  async function review() {
    if (!action) return
    setError('')
    try {
      await update(
        { affiliateReview: { application: action.id, decision: action.decision } },
        action.decision === 'approved'
          ? 'Affiliate approved. Sign-in email queued.'
          : 'Application declined.',
      )
      setAction(undefined)
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <div className="op-partners">
      <section className="op-box op-commission-summary" aria-label="Commission">
        <h2>Commission</h2>
        <p>
          {program.rateBps / 100}% of every confirmed subscription payment, including renewals. SMS
          and demo payments are excluded.
        </p>
        {program.plans.map((plan) => (
          <div key={plan.id} className="op-line">
            <span>
              {plan.id === 'annual' ? 'Annual' : 'Monthly'}
              <br />
              <small>{money(plan.amountCents)}</small>
            </span>
            <strong>{money(plan.commissionCents)}</strong>
          </div>
        ))}
        <div className="op-line">
          <span>Outstanding</span>
          <strong>{sum(commissions.filter((c) => !c.paidOutAt))}</strong>
        </div>
        <div className="op-line">
          <span>Paid out</span>
          <strong>{sum(commissions.filter((c) => c.paidOutAt))}</strong>
        </div>
      </section>
      <section className="op-box">
        <h2>Applications</h2>
        <div className="op-partner-filters">
          <input
            type="search"
            aria-label="Search affiliates"
            placeholder="Name, email or referral code"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Application status"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">All statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="declined">Declined</option>
          </select>
        </div>
        {!shown.length && (
          <p>
            {applications.length
              ? 'No applications match these filters.'
              : 'Applications from the affiliate page will appear here.'}
          </p>
        )}
        {shown.map((a) => {
          const entries = commissions.filter((c) => c.code === a.code)
          const referrals = data.shops.filter((s) => s.subscription?.affiliateCode === a.code)
          const d = a.details
          return (
            <article key={a.id}>
              <div className="op-line">
                <h3>{d.fullName}</h3>
                <span
                  className={
                    'op-badge ' +
                    (a.status === 'approved' ? 'active' : a.status === 'declined' ? 'inactive' : '')
                  }
                >
                  {a.status}
                </span>
              </div>
              <p>
                {d.email} · {d.country} · {date(a.submittedAt)}
              </p>
              {a.code && (
                <>
                  <p>
                    <code>{a.code}</code> · {referrals.length} referred · {sum(entries)} earned ·{' '}
                    {sum(entries.filter((e) => !e.paidOutAt))} outstanding
                  </p>
                  {entries.length > 0 && (
                    <details>
                      <summary>Commission history ({entries.length})</summary>
                      {entries.map((c) => (
                        <div className="op-commission" key={c.id}>
                          <div className="op-line">
                            <strong>
                              {referrals.find((s) => s.shopId === c.shop)?.displayName ||
                                'Previous salon'}
                            </strong>
                            <strong>{money(c.commissionCents)}</strong>
                          </div>
                          <p>
                            {date(c.recordedAt)} · {c.plan} · Cycle {c.cycle} · {c.reference}
                          </p>
                          {c.paidOutAt ? (
                            <p>
                              Paid {date(c.paidOutAt)} · {c.payoutReference}
                            </p>
                          ) : (
                            <ReceiptForm
                              paymentId={c.id}
                              amountCents={c.commissionCents}
                              {...{ busy, update }}
                            />
                          )}
                        </div>
                      ))}
                    </details>
                  )}
                </>
              )}
              <details open={a.status === 'pending'}>
                <summary>Application details</summary>
                <p>{d.message}</p>
                {d.profileUrl && <p>{d.profileUrl}</p>}
              </details>
              {a.status === 'pending' &&
                (action?.id === a.id ? (
                  <>
                    <p>
                      {action.decision === 'approved'
                        ? 'Approve this application and send a sign-in link to ' + d.email + '?'
                        : 'Decline this application?'}
                    </p>
                    {error && (
                      <p role="alert" className="op-error">
                        {error}
                      </p>
                    )}
                    <div className="op-actions">
                      <button disabled={busy} onClick={() => setAction(undefined)}>
                        Cancel
                      </button>
                      <button
                        disabled={busy}
                        className={action.decision === 'approved' ? 'primary' : 'op-danger'}
                        onClick={review}
                      >
                        {action.decision === 'approved' ? 'Approve and invite' : 'Confirm decline'}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="op-actions">
                    <button
                      disabled={busy}
                      onClick={() => {
                        setError('')
                        setAction({ id: a.id, decision: 'declined' })
                      }}
                    >
                      Decline
                    </button>
                    <button
                      disabled={busy}
                      className="primary"
                      onClick={() => {
                        setError('')
                        setAction({ id: a.id, decision: 'approved' })
                      }}
                    >
                      Approve
                    </button>
                  </div>
                ))}
            </article>
          )
        })}
      </section>
    </div>
  )
}
