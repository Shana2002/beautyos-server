import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, Download, Printer, RefreshCw } from 'lucide-react'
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
import { Destination, salonURL, type Section } from './navigation'
import { recordPosition, useRecordReturn, type RecordPosition } from './recordPosition'
import './reports.css'

type ReportPages = Record<number, number>
type ReportSource = {
  section: 'Overview' | 'Reports'
  day: string
  monthly: boolean
  topic: Topic
  position: RecordPosition
  pages: ReportPages
}
export type ReportLink = {
  day?: string
  monthly?: boolean
  topic?: Topic
  position?: RecordPosition
  pages?: ReportPages
  record?: string
  source?: ReportSource
}
type Props = {
  client: Client
  overview: boolean
  link: ReportLink
  go: (section: Section, link?: ReportLink) => void
  setView: (view: ReportLink) => void
  onMonthly?: () => void
}

export function Reports({ client, overview, link, go, setView, onMonthly }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const tableId = useId()
  const [pages, setPages] = useState<ReportPages>(link.pages ?? {})
  const day = link.day ?? salonDay()
  const monthly = link.monthly ?? false
  const topic = link.topic ?? 'Summary'
  const [tick, reload] = useState(0)
  const [result, set] = useState<{ key: string; data?: OwnerReport }>()
  const key = [day, monthly, tick].join('/')
  const data = result?.key === key ? result.data : undefined
  const tables = useMemo(
    () => (data && !overview ? reportTables(data, topic, monthly) : []),
    [data, overview, topic, monthly],
  )
  // Sales starts with the breakdown and category totals. Keep both in full.
  const details = topic === 'Sales' ? tables.slice(2) : []
  useRecordReturn(!!data, link.position, (button) => {
    const row = button.closest<HTMLTableRowElement>('tr.off-page')
    if (!row) return false
    const index = Number(row.closest('table')?.dataset.index)
    setPages({ ...pages, [index]: Math.floor(row.sectionRowIndex / pageSize) })
    return true
  })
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
  function open(next: Topic) {
    if (overview) go('Reports', { day, topic: next })
    else if (next !== topic) setView({ day: link.day, monthly, topic: next })
  }
  function changePeriod(next: boolean) {
    if (next !== monthly) {
      setPages({})
      setView({ day, monthly: next, topic })
    }
    if (next) onMonthly?.()
  }
  function choose(d: string, month = monthly, nextTopic = topic) {
    if (!d) return
    setPages({})
    setView({ day: d > salonDay() ? salonDay() : d, monthly: month, topic: nextTopic })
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
  function follow(target: ReportTarget, anchor: HTMLAnchorElement) {
    const source: ReportSource = {
      section: overview ? 'Overview' : 'Reports',
      day,
      monthly,
      topic,
      pages,
      position: recordPosition(anchor),
    }
    go(target.section, { ...target.link, source })
  }
  return (
    <>
      <header className="report-tools">
        <h1 ref={heading} tabIndex={-1}>
          {overview ? 'Overview' : 'Reports'}
        </h1>
        {!overview && (
          <div className="period" role="group" aria-label="Report period">
            {['Daily', 'Monthly'].map((label, i) => (
              <button
                key={label}
                data-guide={i ? 'monthly' : undefined}
                aria-pressed={monthly === !!i}
                onClick={() => changePeriod(!!i)}
              >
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
          <Destination
            className="primary"
            data-guide="report"
            to={salonURL('Reports', { day })}
            onVisit={() => open('Summary')}
          >
            View report <ArrowRight size={17} />
          </Destination>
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
        <div className="report-tabs" role="group" aria-label="Report topic">
          {topics.map((name) => (
            <button
              key={name}
              data-guide={name === 'Sales' ? 'sales' : undefined}
              aria-pressed={topic === name}
              onClick={() => open(name)}
            >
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
              overview={overview}
              data={data}
              monthly={monthly}
              open={open}
              choose={(d) => {
                choose(d, false, overview ? topic : 'Sales')
                if (!overview) {
                  heading.current?.focus({ preventScroll: true })
                  window.scrollTo(0, 0)
                }
              }}
            />
          )}
          {overview ? (
            <Today data={data} follow={follow} />
          ) : (
            <div className="report-sections">
              {details.some((table) => table.rows.length > pageSize) && (
                <div className="report-jumps" role="group" aria-label="Jump to sales details">
                  {details.map((table) => (
                    <button
                      key={table.title}
                      onClick={() => jumpToTable(tableId + tables.indexOf(table))}
                    >
                      {table.title}
                    </button>
                  ))}
                </div>
              )}
              {tables.map((table, i) => (
                <Table
                  key={table.title}
                  index={i}
                  title={tableId + i}
                  table={table}
                  follow={follow}
                  open={open}
                  topic={topic}
                  page={pages[i] ?? 0}
                  changePage={
                    details.includes(table)
                      ? (page) => setPages({ ...pages, [i]: page })
                      : undefined
                  }
                />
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
function ReportAction({
  overview,
  day,
  topic,
  open,
  className,
  children,
}: {
  overview: boolean
  day: string
  topic: Topic
  open: HighlightsProps['open']
  className: string
  children: ReactNode
}) {
  return overview ? (
    <Destination className={className} to={salonURL('Reports', { day, topic })}>
      {children}
    </Destination>
  ) : (
    <button className={className} onClick={() => open(topic)}>
      {children}
    </button>
  )
}

function Highlights({
  data,
  monthly,
  open,
  choose,
  overview,
}: HighlightsProps & { overview: boolean }) {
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
        <ReportAction
          overview={overview}
          open={open}
          day={data.start}
          topic="Sales"
          className="report-amount"
        >
          {formatLkr(t.net)}
          <ChevronRight />
        </ReportAction>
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
        <ReportAction
          overview={overview}
          open={open}
          day={data.start}
          topic="Collections"
          className="report-amount"
        >
          {formatLkr(received)}
          <ChevronRight />
        </ReportAction>
        <div className="split-bar" style={{ background: received ? '#83c9b2' : 'var(--border)' }}>
          <div style={{ width: (received ? (100 * t.cash) / received : 0) + '%' }} />
        </div>
        <ReportAction
          overview={overview}
          open={open}
          day={data.start}
          topic="Collections"
          className="report-stat"
        >
          <i />
          Cash <strong>{formatLkr(t.cash)}</strong>
        </ReportAction>
        <ReportAction
          overview={overview}
          open={open}
          day={data.start}
          topic="Collections"
          className="report-stat"
        >
          <i className="bank" />
          Verified bank <strong>{formatLkr(t.bank)}</strong>
        </ReportAction>
        <ReportAction
          overview={overview}
          open={open}
          day={data.start}
          topic="Collections"
          className="report-stat due"
        >
          Unpaid bills ({t.unpaid.length}) <strong>{formatLkr(t.outstanding)}</strong>
          <ChevronRight size={16} />
        </ReportAction>
      </section>
    </div>
  )
}

type ReportTarget = { section: Section; link: ReportLink }
type Follow = (target: ReportTarget, anchor: HTMLAnchorElement) => void
function Today({ data, follow }: { data: OwnerReport; follow: Follow }) {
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
          <Destination
            to={salonURL('Cash & bank', { day: data.start })}
            className="report-stat"
            data-record={'drawer:' + data.start}
            onVisit={(el) => follow({ section: 'Cash & bank', link: { day: data.start } }, el)}
          >
            Expected cash{' '}
            <strong>{drawer ? formatLkr(drawer.expected_cents) : 'No session'}</strong>
            <ChevronRight size={16} />
          </Destination>
          <Destination
            className="report-stat"
            to={salonURL('Reports', { day: data.start, topic: 'Expenses' })}
          >
            Expenses <strong>{formatLkr(t.spent)}</strong>
            <ChevronRight size={16} />
          </Destination>
          <Destination
            className="report-stat"
            to={salonURL('Reports', { day: data.start, topic: 'Cash & bank' })}
          >
            Deposits in transit <strong>{formatLkr(t.transit)}</strong>
            <ChevronRight size={16} />
          </Destination>
        </section>
        <section className="panel">
          <h2>
            Upcoming bookings ({upcoming.length})
            <Destination className="report-link" to={salonURL('Appointments', { day: data.start })}>
              Schedule <ChevronRight size={16} />
            </Destination>
          </h2>
          {!upcoming.length && <p className="report-note">No more bookings for this day.</p>}
          {upcoming.slice(0, 3).map((v) => (
            <Destination
              className="report-stat"
              key={v.id}
              to={salonURL('Appointments', { day: data.start })}
            >
              {localTime(v.starts_at)} · {v.customer}
              <strong>{v.team.map((x) => x.service).join(', ')}</strong>
            </Destination>
          ))}
        </section>
      </div>
      <section className="panel">
        <h2>
          Recent bills
          <Destination
            className="report-link"
            to={salonURL('Reports', { day: data.start, topic: 'Sales' })}
          >
            View all <ChevronRight size={16} />
          </Destination>
        </h2>
        {!t.issued.length && <p className="report-note">No bills issued on this day.</p>}
        {t.issued.slice(0, 5).map((b) => (
          <Destination
            className="report-stat"
            key={b.id}
            data-record={b.id}
            to={salonURL('Bills & payments', { record: b.id })}
            onVisit={(el) => follow({ section: 'Bills & payments', link: { record: b.id } }, el)}
          >
            #FS-{b.number} · {b.customer}
            <strong>
              {b.status} · {formatLkr(b.amount)}
            </strong>
            <ChevronRight size={16} />
          </Destination>
        ))}
      </section>
    </>
  )
}

const pageSize = 5

function jumpToTable(id: string) {
  const heading = document.getElementById(id)
  heading?.focus({ preventScroll: true })
  heading?.scrollIntoView({ block: 'start' })
}

function rowTarget(row: ReportRow): ReportTarget | undefined {
  if (row.bill) return { section: 'Bills & payments', link: { record: row.bill } }
  if (row.expense) return { section: 'Expenses', link: { record: row.expense } }
  if (row.drawer) return { section: 'Cash & bank', link: { day: row.drawer } }
  if (row.visit) return { section: 'Appointments', link: { day: row.visit } }
}

function Table({
  index,
  title,
  table,
  follow,
  open,
  topic,
  page,
  changePage,
}: {
  index: number
  title: string
  table: ReportTable
  follow: Follow
  open: (topic: Topic) => void
  topic: Topic
  page: number
  changePage?: (page: number) => void
}) {
  const count = Math.ceil(table.rows.length / pageSize)
  const current = Math.min(page, count - 1)
  function move(next: number) {
    changePage?.(next)
    jumpToTable(title)
  }
  const billColumn = table.columns.findIndex(
    (column) => column === 'Bill' || column === 'Bill / slip',
  )
  return (
    <section className={'panel report-table' + (table.columns.length > 2 ? ' wide' : '')}>
      <h2 tabIndex={-1} id={title}>
        {table.title}
      </h2>
      {!table.rows.length ? (
        <p className="report-note">No records in this period.</p>
      ) : (
        <div className="table-scroll">
          <table aria-labelledby={title} data-index={index}>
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
                const target = rowTarget(r)
                const primary = r.bill && billColumn >= 0 ? billColumn : 0
                return (
                  <tr
                    key={i}
                    className={
                      changePage && Math.floor(i / pageSize) !== current ? 'off-page' : undefined
                    }
                  >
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
                          {target && j === primary ? (
                            <Destination
                              to={salonURL(target.section, target.link)}
                              className="report-link"
                              data-record={
                                r.bill ?? r.expense ?? (r.drawer ? 'drawer:' + r.drawer : r.visit)
                              }
                              onVisit={(el) => follow(target, el)}
                            >
                              {content}
                              <ChevronRight size={14} />
                            </Destination>
                          ) : r.topic && r.topic !== topic && j === primary ? (
                            <button className="report-link" onClick={() => open(r.topic!)}>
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
      {changePage && count > 1 && (
        <div className="report-pager">
          <button
            aria-label={'Previous page of ' + table.title}
            disabled={current === 0}
            onClick={() => move(current - 1)}
          >
            <ChevronLeft size={18} />
          </button>
          <select
            aria-label={'Rows in ' + table.title}
            value={current}
            onChange={(e) => move(Number(e.target.value))}
          >
            {Array.from({ length: count }, (_, i) => (
              <option key={i} value={i}>
                {i * pageSize + 1}–{Math.min((i + 1) * pageSize, table.rows.length)} of{' '}
                {table.rows.length}
              </option>
            ))}
          </select>
          <button
            aria-label={'Next page of ' + table.title}
            disabled={current === count - 1}
            onClick={() => move(current + 1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </section>
  )
}
