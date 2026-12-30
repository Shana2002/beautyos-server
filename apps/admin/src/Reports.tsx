import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronRight, Download, Printer, RefreshCw } from 'lucide-react'
import {
  appName,
  dateLabel,
  formatLkr,
  localTime,
  ownerReport,
  reportCsv,
  reportTables,
  reportTotals,
  salonDay,
  topics,
  type Client,
  type OwnerReport,
  type ReportRow,
  type ReportTable,
  type Topic,
} from '@beautyos/shared'
import { DateField } from './Directory'
import { recordPosition, useRecordReturn, type RecordPosition } from './recordPosition'
import './reports.css'

type ReportSource = {
  section: 'Overview' | 'Reports'
  day: string
  monthly: boolean
  topic: Topic
  position: RecordPosition
}
export type ReportLink = {
  day?: string
  monthly?: boolean
  topic?: Topic
  position?: RecordPosition
  record?: string
  source?: ReportSource
}
type Props = {
  client: Client
  overview: boolean
  link: ReportLink
  go: (section: string, link?: ReportLink) => void
}

export function Reports({ client, overview, link, go }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [day, select] = useState(link.day ?? salonDay())
  const [monthly, period] = useState(link.monthly ?? false)
  const [topic, show] = useState<Topic>(link.topic ?? 'Summary')
  const [tick, reload] = useState(0)
  const [result, set] = useState<{ key: string; data?: OwnerReport }>()
  const key = [day, monthly, tick].join('/')
  const data = result?.key === key ? result.data : undefined
  useRecordReturn(!!data, link.position)
  useEffect(() => {
    let active = true
    async function load() {
      const response = await client.rpc('owner_report', { day, monthly })
      if (response.error) throw response.error
      const parsed = ownerReport.parse(response.data)
      if (active) set({ key, data: parsed })
    }
    load().catch(() => {
      if (active) set({ key })
    })
    return () => {
      active = false
    }
  }, [client, key, day, monthly])
  function open(topic: Topic) {
    if (overview) go('Reports', { day, topic })
    else show(topic)
  }
  function choose(d: string) {
    if (!d) return
    select(d > salonDay() ? salonDay() : d)
  }
  function download() {
    if (!data) return
    const url = URL.createObjectURL(
      new Blob([reportCsv(data, topic, monthly)], { type: 'text/csv;charset=utf-8' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download =
      [appName, topic, monthly ? 'monthly' : 'daily', data.start, data.end].join('-') + '.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  function transaction(record: string, button: HTMLButtonElement, expense = false) {
    go(expense ? 'Expenses' : 'Bills & payments', {
      record,
      source: {
        section: overview ? 'Overview' : 'Reports',
        day,
        monthly,
        topic,
        position: recordPosition(button),
      },
    })
  }
  function follow(row: ReportRow, button: HTMLButtonElement) {
    if (row.bill) transaction(row.bill, button)
    else if (row.expense) transaction(row.expense, button, true)
    else if (row.drawer) go('Cash & bank', { day: row.drawer })
    else if (row.visit) go('Appointments', { day: row.visit })
    else if (row.topic) open(row.topic)
  }
  return (
    <>
      <header className="report-tools">
        <h1 ref={heading} tabIndex={-1}>
          {overview ? 'Overview' : 'Reports'}
        </h1>
        {!overview && (
          <div className="period">
            {['Daily', 'Monthly'].map((label, i) => (
              <button key={label} aria-pressed={monthly === !!i} onClick={() => period(!!i)}>
                {label}
              </button>
            ))}
          </div>
        )}
        {monthly ? (
          <input
            aria-label="Choose month"
            type="month"
            value={day.slice(0, 7)}
            max={salonDay().slice(0, 7)}
            onChange={(e) => e.target.value && choose(e.target.value + '-01')}
          />
        ) : (
          <DateField day={day} change={choose} />
        )}
        <button
          aria-label="Refresh report"
          title="Refresh report"
          onClick={() => reload((t) => t + 1)}
        >
          <RefreshCw size={16} />
        </button>
        {overview ? (
          <button className="primary" onClick={() => open('Summary')}>
            View report <ArrowRight size={17} />
          </button>
        ) : (
          <>
            <button disabled={!data} onClick={download}>
              <Download size={16} />
              CSV
            </button>
            <button disabled={!data} className="primary" onClick={() => window.print()}>
              <Printer size={16} />
              Print / PDF
            </button>
          </>
        )}
      </header>
      {!overview && (
        <div className="report-tabs">
          {topics.map((name) => (
            <button key={name} aria-pressed={topic === name} onClick={() => show(name)}>
              {name}
            </button>
          ))}
        </div>
      )}
      {!data ? (
        result?.key === key ? (
          <p role="alert">
            Unable to load this report. Check your connection and administrator access, then
            refresh.
          </p>
        ) : (
          <p role="status">Loading figures…</p>
        )
      ) : (
        <div className="report-body">
          {!overview && (
            <div className="report-caption">
              <strong>
                {appName} · {topic}
              </strong>{' '}
              {monthly ? 'Monthly' : 'Daily'} · {dateLabel(data.start, 'long')}
              {monthly ? ' – ' + dateLabel(data.end, 'long') : ''} · Asia/Colombo · LKR
            </div>
          )}
          {topic === 'Summary' && (
            <Highlights
              data={data}
              monthly={monthly}
              open={open}
              choose={(d) => {
                period(false)
                choose(d)
                if (!overview) {
                  show('Sales')
                  heading.current?.focus({ preventScroll: true })
                  window.scrollTo(0, 0)
                }
              }}
            />
          )}
          {overview ? (
            <Today data={data} go={go} open={open} transaction={transaction} />
          ) : (
            <div className="report-sections">
              {reportTables(data, topic, monthly).map((table) => (
                <Table key={table.title} table={table} follow={follow} topic={topic} />
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )
}

type HighlightsProps = {
  data: OwnerReport
  monthly: boolean
  open: (t: Topic) => void
  choose: (day: string) => void
}
function Highlights({ data, monthly, open, choose }: HighlightsProps) {
  const chart = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (monthly && chart.current) chart.current.scrollLeft = chart.current.scrollWidth
  }, [monthly, data.end])
  const t = reportTotals(data)
  const scale = Math.max(1, ...data.trend.map((x) => Math.abs(x.net)))
  const received = t.cash + t.bank
  return (
    <div className="report-highlights">
      <section className="panel">
        <h2>Net sales</h2>
        <button className="report-amount" onClick={() => open('Sales')}>
          {formatLkr(t.net)}
          <ChevronRight />
        </button>
        <div
          className={'bar-chart' + (monthly ? ' month' : '')}
          ref={chart}
          role="group"
          aria-label="Net sales by day"
        >
          {data.trend.map(({ day, net }) => {
            const label = dateLabel(day) + ' · ' + formatLkr(net)
            return (
              <button
                key={day}
                title={label}
                aria-label={label}
                onClick={() => choose(day)}
                aria-current={day === data.end ? 'date' : undefined}
              >
                <span
                  className={net < 0 ? 'negative' : ''}
                  style={{ height: Math.max(2, (Math.abs(net) / scale) * 100) + '%' }}
                />
                <b>{monthly ? Number(day.slice(-2)) : dateLabel(day, 'weekday').slice(0, 3)}</b>
              </button>
            )
          })}
        </div>
        <p className="report-note">
          {monthly ? 'Daily net sales' : 'Last 7 days'} · Select a day for details
        </p>
        {monthly && (
          <label className="day-picker">
            View daily sales
            <select value="" onChange={(e) => choose(e.target.value)}>
              <option value="" disabled>
                Choose a day
              </option>
              {data.trend.map(({ day, net }) => (
                <option key={day} value={day}>
                  {dateLabel(day)} · {formatLkr(net)}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>
      <section className="panel">
        <h2>Payments received</h2>
        <button className="report-amount" onClick={() => open('Collections')}>
          {formatLkr(received)}
          <ChevronRight />
        </button>
        <div className="split-bar" style={{ background: received ? '#83c9b2' : 'var(--border)' }}>
          <div style={{ width: (received ? (100 * t.cash) / received : 0) + '%' }} />
        </div>
        <button className="report-stat" onClick={() => open('Collections')}>
          <i />
          Cash <strong>{formatLkr(t.cash)}</strong>
        </button>
        <button className="report-stat" onClick={() => open('Collections')}>
          <i className="bank" />
          Verified bank <strong>{formatLkr(t.bank)}</strong>
        </button>
        <button className="report-stat due" onClick={() => open('Collections')}>
          Unpaid bills ({t.unpaid.length}) <strong>{formatLkr(t.outstanding)}</strong>
          <ChevronRight size={16} />
        </button>
      </section>
    </div>
  )
}

function Today({
  data,
  open,
  go,
  transaction,
}: {
  data: OwnerReport
  open: HighlightsProps['open']
  go: Props['go']
  transaction: (record: string, button: HTMLButtonElement) => void
}) {
  const t = reportTotals(data)
  const drawer = data.drawers[0]
  const upcoming = data.visits.filter(
    (v) => v.status === 'booked' && Date.parse(v.starts_at) >= Date.parse(data.as_of),
  )
  return (
    <>
      <div className="report-sections">
        <section className="panel">
          <h2>Cash drawer</h2>
          <button className="report-stat" onClick={() => go('Cash & bank', { day: data.start })}>
            Expected cash{' '}
            <strong>{drawer ? formatLkr(drawer.expected_cents) : 'No session'}</strong>
            <ChevronRight size={16} />
          </button>
          <button className="report-stat" onClick={() => open('Expenses')}>
            Expenses <strong>{formatLkr(t.spent)}</strong>
            <ChevronRight size={16} />
          </button>
          <button className="report-stat" onClick={() => open('Cash & bank')}>
            Deposits in transit <strong>{formatLkr(t.transit)}</strong>
            <ChevronRight size={16} />
          </button>
        </section>
        <section className="panel">
          <h2>
            Upcoming bookings ({upcoming.length})
            <button className="report-link" onClick={() => go('Appointments', { day: data.start })}>
              Schedule <ChevronRight size={16} />
            </button>
          </h2>
          {!upcoming.length && <p className="report-note">No more bookings for this day.</p>}
          {upcoming.slice(0, 3).map((v) => (
            <button
              className="report-stat"
              key={v.id}
              onClick={() => go('Appointments', { day: data.start })}
            >
              {localTime(v.starts_at)} · {v.customer}
              <strong>{v.team.map((x) => x.service).join(', ')}</strong>
            </button>
          ))}
        </section>
      </div>
      <section className="panel">
        <h2>
          Recent bills
          <button className="report-link" onClick={() => open('Sales')}>
            View all <ChevronRight size={16} />
          </button>
        </h2>
        {!t.issued.length && <p className="report-note">No bills issued on this day.</p>}
        {t.issued.slice(0, 5).map((b) => (
          <button
            className="report-stat"
            key={b.id}
            data-record={b.id}
            onClick={(e) => transaction(b.id, e.currentTarget)}
          >
            #FS-{b.number} · {b.customer}
            <strong>
              {b.status} · {formatLkr(b.amount)}
            </strong>
            <ChevronRight size={16} />
          </button>
        ))}
      </section>
    </>
  )
}

function Table({
  table,
  follow,
  topic,
}: {
  table: ReportTable
  follow: (r: ReportRow, button: HTMLButtonElement) => void
  topic: Topic
}) {
  const title = useId()
  const billColumn = table.columns.findIndex(
    (column) => column === 'Bill' || column === 'Bill / slip',
  )
  return (
    <section className={'panel report-table' + (table.columns.length > 2 ? ' wide' : '')}>
      <h2 id={title}>{table.title}</h2>
      {!table.rows.length ? (
        <p className="report-note">No records in this period.</p>
      ) : (
        <div className="table-scroll">
          <table aria-labelledby={title}>
            <thead>
              <tr>
                {table.columns.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => {
                const link =
                  r.bill || r.expense || r.drawer || r.visit || (r.topic && r.topic !== topic)
                const primary = r.bill && billColumn >= 0 ? billColumn : 0
                return (
                  <tr key={i}>
                    {r.cells.map((v, j) => {
                      const content =
                        v == null ? '—' : typeof v === 'object' ? formatLkr(v.cents).slice(4) : v
                      return (
                        <td
                          key={j}
                          className={
                            j === primary
                              ? 'report-id'
                              : table.columns[j].endsWith('LKR')
                                ? 'report-value'
                                : undefined
                          }
                        >
                          <span className="cell-label" aria-hidden="true">
                            {table.columns[j]}
                          </span>
                          {link && j === primary ? (
                            <button
                              className="report-link"
                              data-record={r.bill ?? r.expense}
                              onClick={(e) => follow(r, e.currentTarget)}
                            >
                              {content}
                              <ChevronRight size={14} />
                            </button>
                          ) : (
                            content
                          )}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
