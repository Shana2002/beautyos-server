import { useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import {
  bills,
  expenses,
  formatLkr,
  dateLabel,
  localTime,
  timeLabel,
  salonDay,
  paymentStatus,
  correctionCategories,
  correctionCredit,
  pendingCorrection,
  remainingLines,
  PostingRejected,
  type Client,
  type Receipt,
} from '@beautyos/shared'
import { AddExpense, type useExpenseDraft } from './AddExpense'
import { Brand } from './Brand'
import { useShop } from './shop'
import { Lines, downloadEvidence } from './Transactions'
import { Badge, Find, Grid, Row } from './Directory'
import { DetailHeading, useRecordReturn } from './recordPosition'
import { StaffPayment } from './StaffPayment'
import { checkoutSettings, useStaffData, useStaffSave } from './staffRequests'

async function history(client: Client, kind: 'bills' | 'expenses') {
  const { data, error } = await client.rpc('transaction_history', { kind, search: '' })
  if (error) throw error
  return data
}
const loadSales = async (client: Client) => bills.parse(await history(client, 'bills'))
async function loadExpenses(client: Client) {
  const [policy, rows] = await Promise.all([checkoutSettings(client), history(client, 'expenses')])
  return { policy, rows: expenses.parse(rows) }
}

type Correction = {
  request_key: string
  payload: {
    invoice_id: string
    category: string
    reason: string
    credit_count: number
    lines: { line_id: string; quantity: number }[]
    amount_cents: number
  }
}
function CorrectionForm({
  client,
  sale,
  close,
  saved,
}: {
  client: Client
  sale: Receipt
  close: () => void
  saved: () => void
}) {
  const [category, choose] = useState('')
  const [reason, explain] = useState('')
  const [quantities, select] = useState<Record<string, number>>({})
  const [credit, requestCredit] = useState(false)
  const proposed = credit ? correctionCredit(sale, quantities) : { lines: [], amount_cents: 0 }
  const save = useStaffSave(async (request: Correction) => {
    const { data, error } = await client
      .rpc('request_bill_correction', request)
      .abortSignal(AbortSignal.timeout(15000))
    if (error && ['22023', '23514', '42501', 'P0001'].includes(error.code))
      throw new PostingRejected(
        error.code === 'P0001' ? error.message : 'Check the bill, reason and your access.',
      )
    if (error || !data) throw Error()
  }, saved)
  return (
    <>
      <header>
        <DetailHeading>Request owner review</DetailHeading>
        <button disabled={save.frozen} onClick={close}>
          Cancel
        </button>
      </header>
      <section className="panel narrow">
        <h2>
          Bill #FS-{sale.number} · {formatLkr(sale.total_cents)}
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (save.retry) return void save.retry()
            if (!category || !reason.trim() || !proposed || save.busy) return
            void save.submit({
              request_key: crypto.randomUUID(),
              payload: {
                invoice_id: sale.id,
                category,
                reason: reason.trim(),
                credit_count: sale.credits.length,
                ...proposed,
              },
            })
          }}
        >
          <fieldset disabled={save.frozen} className="staff-stack">
            <label>
              What went wrong?
              <select required value={category} onChange={(e) => choose(e.target.value)}>
                <option value="">Choose a reason</option>
                {Object.entries(correctionCategories).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              What should change?
              <input
                required
                maxLength={300}
                value={reason}
                onChange={(e) => explain(e.target.value)}
              />
            </label>
            {remainingLines(sale).length > 0 && (
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={credit}
                  onChange={(e) => requestCredit(e.target.checked)}
                />
                Request a credit
              </label>
            )}
            {credit &&
              remainingLines(sale).map((line) => (
                <label key={line.id}>
                  {line.name} · up to {line.quantity} at {formatLkr(line.unit_cents)}
                  <input
                    type="number"
                    min={0}
                    max={line.quantity}
                    value={quantities[line.id] ?? 0}
                    onChange={(e) => select({ ...quantities, [line.id]: Number(e.target.value) })}
                  />
                </label>
              ))}
            {credit && (
              <p>
                {proposed
                  ? 'Requested credit · ' + formatLkr(proposed.amount_cents)
                  : 'Choose the quantities to credit.'}
              </p>
            )}
            <p>The original bill stays unchanged until the owner reviews this request.</p>
          </fieldset>
          {save.error && <p role="alert">{save.error}</p>}
          <button
            className="primary"
            disabled={save.busy || !category || !reason.trim() || !proposed}
          >
            {save.busy ? 'Sending…' : save.retry ? 'Check and retry' : 'Send for review'}
          </button>
        </form>
      </section>
    </>
  )
}

export function StaffBills({ client }: { client: Client }) {
  const shop = useShop()
  const { data, failed, refresh } = useStaffData(client, loadSales)
  const [query, search] = useState('')
  const [id, open] = useState('')
  const [action, change] = useState<'correct' | 'replace'>()
  const [notice, say] = useState('')
  const sale = data?.find((row) => row.id === id)
  const remember = useRecordReturn(!sale && !!data)
  const rows = data?.filter((b) =>
    ['#FS-' + b.number, b.customer, b.transfer?.reference, ...b.lines.map((l) => l.name)]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  function done(message: string) {
    change(undefined)
    say(message)
    refresh()
  }
  if (sale && action === 'correct')
    return (
      <CorrectionForm
        client={client}
        sale={sale}
        close={() => change(undefined)}
        saved={() => done('Request sent for owner review.')}
      />
    )
  if (sale && action === 'replace')
    return (
      <StaffPayment
        client={client}
        source={{ replacement: sale }}
        cancel={() => change(undefined)}
        saved={() => done('Replacement recorded.')}
      />
    )
  return (
    <>
      <header>
        {sale ? (
          <DetailHeading>Bill #FS-{sale.number}</DetailHeading>
        ) : (
          <h1>My bills &amp; payments</h1>
        )}
        <div className="staff-row">
          {sale && (
            <button
              onClick={() => {
                open('')
                say('')
              }}
            >
              Back to bills
            </button>
          )}
          <button
            onClick={() => {
              say('')
              refresh()
            }}
          >
            <RefreshCw size={16} />
            Refresh
          </button>
        </div>
      </header>
      {notice && <p role="status">{notice}</p>}
      {failed ? (
        <p role="alert">Could not load your bills. Refresh to try again.</p>
      ) : !rows ? (
        <p role="status">Loading bills…</p>
      ) : sale ? (
        <section className="panel narrow staff-stack">
          <Brand placement="receipt" />
          <strong>{shop.displayName}</strong>
          <div className="staff-row">
            <h2>{sale.customer ?? 'Walk-in customer'}</h2>
            <Badge label={paymentStatus(sale)} />
          </div>
          <p>
            {sale.cashier} · {timeLabel(localTime(sale.posted_at))}
          </p>
          <Lines bill={sale} />
          {sale.method === 'cash' ? (
            <>
              <div className="stat">
                Cash received <b>{formatLkr(sale.tendered_cents!)}</b>
              </div>
              <div className="stat">
                Change <b>{formatLkr(sale.change_cents!)}</b>
              </div>
            </>
          ) : (
            <p>
              Transfer {sale.transfer?.reference}{' '}
              {sale.transfer?.rejection && ' · ' + sale.transfer.rejection}
            </p>
          )}
          {sale.status !== 'paid' && <p>Outstanding · {formatLkr(sale.outstanding_cents)}</p>}
          {shop.branding.receiptFooter && <p>{shop.branding.receiptFooter}</p>}
          {sale.status === 'rejected' && (
            <button className="primary" onClick={() => change('replace')}>
              Replace payment
            </button>
          )}
          {sale.corrections?.map((c) => (
            <div className="staff-line" key={c.id}>
              <strong>
                {correctionCategories[c.category]} ·{' '}
                {c.state === 'pending' ? 'Awaiting owner review' : c.state}
              </strong>
              <p>{c.reason}</p>
              {c.amount_cents > 0 && (
                <p>
                  {c.credit_id ? 'Credit issued' : 'Requested credit'} · {formatLkr(c.amount_cents)}
                </p>
              )}
              {c.decision_note && (
                <p>
                  {c.reviewed_by} · {c.decision_note}
                </p>
              )}
            </div>
          ))}
          {sale.status === 'paid' && sale.corrections && !pendingCorrection(sale) && (
            <button onClick={() => change('correct')}>Report billing mistake</button>
          )}
        </section>
      ) : (
        <section className="panel records tall-rows">
          <div className="record-tools">
            <h2>Today · {dateLabel(salonDay())}</h2>
            <Find value={query} change={search} placeholder="Search bills or customers" />
          </div>
          <Grid
            columns={['Bill', 'Customer', 'Time', 'Total', 'Status']}
            widths="1fr 1.2fr .9fr 1fr 1.4fr"
            empty={
              !rows.length ? (query ? 'No matching bills.' : 'No bills recorded by you today.') : ''
            }
          >
            {rows.map((b) => (
              <Row
                key={b.id}
                record={b.id}
                open={(button) => {
                  remember(button)
                  open(b.id)
                }}
              >
                <b>#FS-{b.number}</b>
                <span>{b.customer ?? 'Walk-in customer'}</span>
                <span>{timeLabel(localTime(b.posted_at))}</span>
                <strong>{formatLkr(b.total_cents)}</strong>
                <Badge label={paymentStatus(b)} />
              </Row>
            ))}
          </Grid>
        </section>
      )}
    </>
  )
}

export function StaffExpenses({
  client,
  expense,
}: {
  client: Client
  expense: ReturnType<typeof useExpenseDraft>
}) {
  const { data, failed, refresh } = useStaffData(client, loadExpenses)
  const [notice, say] = useState('')
  const [error, report] = useState('')
  if (data && expense.draft)
    return (
      <AddExpense
        client={client}
        policy={data.policy}
        draft={expense.draft}
        change={expense.change}
        cancel={expense.clear}
        saved={() => {
          expense.clear()
          say('Expense saved.')
          refresh()
        }}
      />
    )
  return (
    <>
      <header>
        <h1>My expenses</h1>
        <div className="staff-row">
          <button
            onClick={() => {
              report('')
              say('')
              refresh()
            }}
          >
            <RefreshCw size={16} />
            Refresh
          </button>
          <button
            className="primary"
            disabled={!data}
            onClick={() => {
              if (data) {
                say('')
                report('')
                expense.start(data.policy.today)
              }
            }}
          >
            <Plus size={16} />
            Add expense
          </button>
        </div>
      </header>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {failed ? (
        <p role="alert">Could not load your expenses. Refresh to try again.</p>
      ) : !data ? (
        <p role="status">Loading expenses…</p>
      ) : (
        <section className="panel">
          <h2>Recorded today · {dateLabel(data.policy.today)}</h2>
          {!data.rows.length && <p>No expenses recorded by you today.</p>}
          {data.rows.map((row) => (
            <div key={row.id} className="staff-line">
              <div className="staff-row">
                <strong>
                  {row.category} · {row.source === 'bank' ? 'Bank transfer' : 'Cash'}
                </strong>
                <b>{formatLkr(row.amount_cents)}</b>
              </div>
              <p>{row.note}</p>
              <small>
                Paid on {dateLabel(row.paid_on)} ·{' '}
                {row.reversal_reason
                  ? 'Reversed · ' + row.reversal_reason
                  : row.reviewed_by
                    ? 'Reviewed by ' + row.reviewed_by
                    : 'Awaiting review'}
              </small>
              {row.evidence && (
                <button onClick={() => downloadEvidence(client, row.evidence!, report)}>
                  Download private receipt
                </button>
              )}
            </div>
          ))}
        </section>
      )}
    </>
  )
}
