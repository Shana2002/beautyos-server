import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  CashRejected,
  countReview,
  dateLabel,
  formatLkr,
  loadDrawer,
  movementRows,
  parseLkr,
  postCash,
  salonDay,
  type CashRequest,
  type Client,
  type Drawer,
} from '@beautyos/shared'
import { useStaffData, useStaffSave } from './staffRequests'

type Request =
  | Extract<CashRequest, { op: 'count_drawer' | 'dispatch_deposit' }>
  | {
      op: 'open_drawer'
      request_key: string
      opening: { opening_cents: number; note: string }
    }

export function StaffCash({ client }: { client: Client }) {
  const { data: drawer, failed, refresh } = useStaffData(client, loadDrawer)
  const [notice, say] = useState('')
  if (!drawer)
    return failed ? (
      <p role="alert">
        Could not verify the drawer. <button onClick={refresh}>Retry</button>
      </p>
    ) : (
      <p role="status">Checking the drawer…</p>
    )
  return (
    <CashActions
      client={client}
      drawer={drawer}
      notice={notice}
      reload={(message) => {
        say(message)
        refresh()
      }}
    />
  )
}

function CashActions({
  client,
  drawer,
  notice,
  reload,
}: {
  client: Client
  drawer: Drawer
  notice: string
  reload: (message: string) => void
}) {
  const d = drawer.session
  const review = d && countReview(d)
  const [recount, edit] = useState(!!review?.needsRecount)
  const [deposit, setDeposit] = useState(false)
  const [amount, enter] = useState('')
  const [note, explain] = useState('')
  const cents = parseLkr(amount)
  const previous = drawer.previous_close_cents
  const difference =
    cents === null
      ? null
      : d
        ? cents - d.expected_cents
        : previous === null
          ? null
          : cents - previous
  const reasonRequired = !!difference && (!d || !!d.count)
  const save = useStaffSave(async (request: Request) => {
    if (request.op === 'open_drawer') {
      const { opening, request_key } = request
      const result = await client.rpc('open_drawer', { opening, request_key })
      if (result.error) {
        if (['55000', '23505', '23514', '22023', 'P0001', '42501'].includes(result.error.code))
          throw new CashRejected('Refresh the drawer and check the opening amount and note.')
        throw result.error
      }
      return 'Opening float recorded.'
    }
    await postCash(client, request)
    if (request.op === 'dispatch_deposit')
      return (
        formatLkr(request.payload.amount_cents) +
        ' marked in transit. An administrator will match the bank credit.'
      )
    return request.payload.action === 'start'
      ? 'Checkout paused for counting.'
      : request.payload.action === 'resume'
        ? 'Checkout resumed.'
        : 'Count submitted.'
  }, reload)
  function count(action: 'start' | 'resume' | 'submit') {
    if (!d || save.frozen) return
    void save.submit({
      op: 'count_drawer',
      key: crypto.randomUUID(),
      payload: {
        session_id: d.id,
        revision: d.revision,
        action,
        ...(action === 'submit' ? { counted_cents: cents!, explanation: note.trim() } : {}),
      },
    })
  }
  return (
    <>
      <header>
        <h1>Cash drawer</h1>
        <button disabled={save.frozen} onClick={() => reload('')}>
          <RefreshCw size={16} />
          Refresh
        </button>
      </header>
      {notice && <p role="status">{notice}</p>}
      <div className="staff-pair">
        <section className="panel staff-stack">
          <h2>
            {d
              ? dateLabel(d.business_date)
              : drawer.closed_today
                ? 'Closed for today'
                : 'Opening float'}
          </h2>
          {d ? (
            <>
              <p>Opened by {d.opened_by}</p>
              <div className="stat">
                Opening float <b>{formatLkr(d.opening_cents)}</b>
              </div>
              {movementRows(d.moves).map(([name, value]) => (
                <div className="stat" key={name}>
                  {name} <b>{formatLkr(value)}</b>
                </div>
              ))}
              <div className="stat total">
                Expected cash <b>{formatLkr(d.expected_cents)}</b>
              </div>
            </>
          ) : (
            <>
              {previous !== null && (
                <div className="stat">
                  Previous close <b>{formatLkr(previous)}</b>
                </div>
              )}
              <p>
                {drawer.closed_today
                  ? 'The drawer has already been closed for this business day.'
                  : 'Count the cash in the drawer before starting checkout.'}
              </p>
            </>
          )}
        </section>
        {(d || !drawer.closed_today) && (
          <section className="panel staff-stack">
            <h2>{deposit ? 'Deposit cash' : d ? 'Closing count' : 'Open drawer'}</h2>
            <fieldset className="staff-stack" disabled={save.frozen}>
              {deposit && d ? (
                <>
                  <p>
                    Record cash when it leaves the drawer. An administrator confirms the bank
                    credit.
                  </p>
                  <label>
                    Amount (LKR)
                    <input
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => enter(e.target.value)}
                    />
                  </label>
                  {amount && (!cents || cents > d.expected_cents) && (
                    <small>Enter a positive amount up to {formatLkr(d.expected_cents)}.</small>
                  )}
                  <label>
                    Deposit slip reference
                    <input maxLength={100} value={note} onChange={(e) => explain(e.target.value)} />
                  </label>
                  {!!cents && cents <= d.expected_cents && (
                    <div className="stat">
                      Cash remaining <b>{formatLkr(d.expected_cents - cents)}</b>
                    </div>
                  )}
                  <button
                    className="primary"
                    disabled={!cents || cents > d.expected_cents || !note.trim()}
                    onClick={() =>
                      save.submit({
                        op: 'dispatch_deposit',
                        key: crypto.randomUUID(),
                        payload: { session_id: d.id, amount_cents: cents!, slip: note.trim() },
                      })
                    }
                  >
                    Mark cash in transit
                  </button>
                  <button
                    onClick={() => {
                      setDeposit(false)
                      enter('')
                      explain('')
                    }}
                  >
                    Cancel
                  </button>
                </>
              ) : d && !d.counting ? (
                <>
                  {d.staff_deposits && d.business_date === salonDay() && d.expected_cents > 0 && (
                    <button onClick={() => setDeposit(true)}>Record deposit</button>
                  )}
                  <p>Starting the count pauses checkout and cash movements on all devices.</p>
                  <button className="primary" onClick={() => count('start')}>
                    Start count
                  </button>
                </>
              ) : (
                <>
                  {d?.count && review && (
                    <>
                      <div className="stat">
                        Count {d.count.attempt} · {d.count.actor}
                        <b>{formatLkr(d.count.counted_cents)}</b>
                      </div>
                      <div className="stat">
                        Difference <b>{formatLkr(review.difference)}</b>
                      </div>
                      {d.count.explanation && <p>{d.count.explanation}</p>}
                      <p>
                        {review.needsRecount
                          ? 'Recount the cash and explain any remaining difference.'
                          : 'Awaiting administrator review. Refresh after closing.'}
                      </p>
                      {!recount && <button onClick={() => edit(true)}>Recount cash</button>}
                    </>
                  )}
                  {(!d?.count || recount) && (
                    <>
                      <label>
                        {d ? 'Counted cash' : 'Opening cash'} (LKR)
                        <input
                          inputMode="decimal"
                          value={amount}
                          onChange={(e) => enter(e.target.value)}
                        />
                      </label>
                      {difference !== null && (
                        <div className="stat">
                          Difference <b>{formatLkr(difference)}</b>
                        </div>
                      )}
                      {reasonRequired && (
                        <label>
                          Reason for difference
                          <input
                            maxLength={300}
                            value={note}
                            onChange={(e) => explain(e.target.value)}
                          />
                        </label>
                      )}
                      <button
                        className="primary"
                        disabled={cents === null || (reasonRequired && !note.trim())}
                        onClick={() =>
                          d
                            ? count('submit')
                            : save.submit({
                                op: 'open_drawer',
                                request_key: drawer.opening_key,
                                opening: { opening_cents: cents!, note: note.trim() },
                              })
                        }
                      >
                        {d ? (d.count ? 'Submit recount' : 'Submit count') : 'Open drawer'}
                      </button>
                      {d && !d.count && (
                        <button onClick={() => count('resume')}>Cancel count and unlock</button>
                      )}
                    </>
                  )}
                </>
              )}
            </fieldset>
            {save.error && <p role="alert">{save.error}</p>}
            {save.retry && (
              <button disabled={save.busy} onClick={save.retry}>
                Check and retry
              </button>
            )}
          </section>
        )}
      </div>
    </>
  )
}
