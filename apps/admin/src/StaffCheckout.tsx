import { useState } from 'react'
import { Minus, Plus, RefreshCw, Trash2, Undo2 } from 'lucide-react'
import {
  addItem,
  adjustPrice,
  draftTotal,
  findItems,
  formatLkr,
  lineIssue,
  loadCatalog,
  maskMobile,
  paymentStatus,
  repeatedItems,
  unitPrice,
  type BillCustomer,
  type Catalog,
  type Client,
  type DraftLine,
  type Member,
  type Receipt,
} from '@beautyos/shared'
import { Destination, staffPaths } from './navigation'
import { useCustomers } from './Customers'
import { Find, Person } from './Directory'
import { DetailHeading } from './recordPosition'
import { useShop } from './shop'
import { Brand } from './Brand'
import { useStaffData } from './staffRequests'
import { StaffPayment } from './StaffPayment'
import { Lines } from './Transactions'

export type Draft = { lines: DraftLine[]; customer?: BillCustomer }

function CustomerPicker({
  client,
  customer,
  choose,
}: {
  client: Client
  customer?: BillCustomer
  choose: (customer?: BillCustomer) => void
}) {
  const [open, toggle] = useState(false)
  const [query, search] = useState('')
  const { data, failed } = useCustomers(client, query)
  return (
    <>
      <div className="staff-row">
        <Person name={customer?.name ?? 'Walk-in customer'} />
        <button onClick={() => toggle(!open)} aria-expanded={open}>
          {open ? 'Cancel' : customer ? 'Change' : 'Find customer'}
        </button>
      </div>
      {open && (
        <div className="staff-stack">
          <Find value={query} change={search} placeholder="Search by name or mobile" />
          {customer && (
            <button
              onClick={() => {
                choose()
                toggle(false)
              }}
            >
              Use walk-in customer
            </button>
          )}
          {failed ? (
            <p role="alert">Could not load customers.</p>
          ) : (
            <div className="staff-results">
              {data.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    choose({ customer_id: c.id, name: c.name, mobile_hint: maskMobile(c.mobile) })
                    toggle(false)
                  }}
                >
                  {c.name}
                  <small>{maskMobile(c.mobile)}</small>
                </button>
              ))}
              {!data.length && <p>No matching customers.</p>}
            </div>
          )}
          <Destination to={staffPaths['Customer directory']}>Customer directory</Destination>
        </div>
      )}
    </>
  )
}

function LineEditor({
  line,
  catalog,
  booked,
  editing,
  edit,
  apply,
  remove,
}: {
  line: DraftLine
  catalog: Catalog
  booked: boolean
  editing: boolean
  edit: (open: boolean) => void
  apply: (line: DraftLine) => void
  remove: () => void
}) {
  const [price, enter] = useState(String(unitPrice(line) / 100))
  const [reason, explain] = useState(line.adjustment?.reason ?? '')
  const [error, report] = useState('')
  const issue = lineIssue(line, catalog)
  const service = line.item.kind === 'service'
  const locked = service && booked
  return (
    <div className="staff-line">
      <div className="staff-row">
        <strong>{line.item.name}</strong>
        <b>{formatLkr(unitPrice(line) * line.quantity)}</b>
      </div>
      <div className="staff-row">
        <small>
          {line.quantity} × {formatLkr(unitPrice(line))}
          {line.adjustment && ' · ' + line.adjustment.reason}
        </small>
        <button
          onClick={() => {
            edit(!editing)
            enter(String(unitPrice(line) / 100))
            explain(line.adjustment?.reason ?? '')
            report('')
          }}
          aria-expanded={editing}
        >
          {editing ? 'Cancel' : 'Adjust price'}
        </button>
      </div>
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            try {
              apply(adjustPrice(line, price, reason))
              edit(false)
            } catch (err) {
              report((err as Error).message)
            }
          }}
        >
          <label>
            Unit price (LKR)
            <input
              inputMode="decimal"
              required
              value={price}
              onChange={(e) => enter(e.target.value)}
            />
          </label>
          <label>
            Reason for price change
            <input maxLength={300} value={reason} onChange={(e) => explain(e.target.value)} />
          </label>
          {error && <p role="alert">{error}</p>}
          <button>Apply price</button>
        </form>
      )}
      <div className="staff-row">
        {service ? (
          <select
            aria-label={'Employee for ' + line.item.name}
            disabled={locked}
            value={line.provider ?? ''}
            onChange={(e) => apply({ ...line, provider: e.target.value })}
          >
            <option value="" disabled>
              Choose employee
            </option>
            {catalog.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <div className="staff-row">
            <button
              aria-label={'Decrease ' + line.item.name}
              disabled={line.quantity === 1}
              onClick={() => apply({ ...line, quantity: line.quantity - 1 })}
            >
              <Minus size={16} />
            </button>
            <b>{line.quantity}</b>
            <button
              aria-label={'Increase ' + line.item.name}
              disabled={
                line.quantity >= (catalog.items.find((i) => i.id === line.item.id)?.units ?? 0)
              }
              onClick={() => apply({ ...line, quantity: line.quantity + 1 })}
            >
              <Plus size={16} />
            </button>
          </div>
        )}
        {!locked && (
          <button aria-label={'Remove ' + line.item.name} onClick={remove}>
            <Trash2 size={16} />
          </button>
        )}
      </div>
      {issue && <p role="alert">{issue}</p>}
    </div>
  )
}

export function StaffCheckout({
  client,
  member,
  draft,
  setDraft,
}: {
  client: Client
  member: Member
  draft: Draft
  setDraft: (value: Draft) => void
}) {
  const shop = useShop()
  const { data: catalog, failed, refresh } = useStaffData(client, loadCatalog)
  const [query, search] = useState('')
  const [kind, filter] = useState<'all' | 'service' | 'product'>('all')
  const [undo, remember] = useState<Draft>()
  const [adjusting, adjust] = useState<DraftLine>()
  const [pay, checkout] = useState(false)
  const [sale, show] = useState<Receipt>()
  const { customer, lines } = draft
  const booked = !!customer?.appointment_id
  const total = draftTotal(lines)
  function change(next: Draft) {
    remember(draft)
    if (adjusting && !next.lines.includes(adjusting)) adjust(undefined)
    setDraft(next)
  }
  if (sale)
    return (
      <>
        <header>
          <DetailHeading>
            {sale.status === 'paid' ? 'Receipt' : 'Bill'} #FS-{sale.number}
          </DetailHeading>
          <button
            className="primary"
            onClick={() => {
              show(undefined)
              refresh()
              search('')
              filter('all')
            }}
          >
            New bill
          </button>
        </header>
        <section className="panel narrow staff-stack">
          <Brand placement="receipt" />
          <h2>{shop.displayName}</h2>
          <p role="status">
            {paymentStatus(sale)} · {sale.cashier}
          </p>
          {sale.customer && <strong>{sale.customer}</strong>}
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
              Transfer {sale.transfer?.reference} · {paymentStatus(sale)}
            </p>
          )}
          {shop.branding.receiptFooter && <p>{shop.branding.receiptFooter}</p>}
          <Destination to={staffPaths['My bills & payments']}>My bills &amp; payments</Destination>
        </section>
      </>
    )
  if (!catalog)
    return failed ? (
      <p role="alert">
        Could not load the catalog. <button onClick={refresh}>Retry</button>
      </p>
    ) : (
      <p role="status">Loading catalog…</p>
    )
  if (pay)
    return (
      <StaffPayment
        client={client}
        source={{ draft, providers: catalog.providers }}
        cancel={() => checkout(false)}
        saved={(result) => {
          show(result)
          setDraft({ lines: [] })
          remember(undefined)
          checkout(false)
        }}
      />
    )
  const items = findItems(catalog.items, query).filter(
    (item) =>
      item.active && (booked ? item.kind === 'product' : kind === 'all' || kind === item.kind),
  )
  const provider = catalog.providers.find((p) => p.id === member.id)
  const repeats = repeatedItems(lines)
  return (
    <>
      <header>
        <h1>New bill</h1>
        <div className="staff-row">
          {undo && (
            <button
              onClick={() => {
                adjust(undefined)
                setDraft(undo)
                remember(undefined)
              }}
            >
              <Undo2 size={16} />
              Undo
            </button>
          )}
          {(lines.length > 0 || customer) && (
            <button
              onClick={() => {
                if (confirm('Clear this draft? No payment will be taken.')) change({ lines: [] })
              }}
            >
              Clear bill
            </button>
          )}
        </div>
      </header>
      <div className="staff-pair">
        <section className="panel staff-stack">
          <div className="staff-row">
            <h2>{booked ? 'Add products' : 'Services & products'}</h2>
            <button aria-label="Refresh catalog" disabled={!!adjusting} onClick={refresh}>
              <RefreshCw size={17} />
            </button>
          </div>
          <Find value={query} change={search} placeholder="Search name, code or category" />
          {!booked && (
            <div className="segments">
              {(['all', 'service', 'product'] as const).map((k, i) => (
                <button key={k} aria-pressed={kind === k} onClick={() => filter(k)}>
                  {['All', 'Services', 'Products'][i]}
                </button>
              ))}
            </div>
          )}
          <div className="staff-results">
            {items.map((item) => {
              const product = item.kind === 'product'
              const remaining =
                (item.units ?? 0) - (lines.find((line) => line.item.id === item.id)?.quantity ?? 0)
              const disabled = product ? remaining <= 0 : !catalog.providers.length
              return (
                <button
                  key={item.id}
                  disabled={disabled}
                  onClick={() => {
                    if (
                      lines.some((line) => line.item.id === item.id) &&
                      !confirm('Add another ' + item.name + ' to this bill?')
                    )
                      return
                    const next = addItem(lines, item, provider?.id ?? catalog.providers[0]?.id)
                    if (next !== lines) change({ ...draft, lines: next })
                  }}
                >
                  <span>
                    {item.name}
                    <small>
                      {item.category} ·{' '}
                      {product
                        ? remaining > 0
                          ? remaining + ' available'
                          : 'Out of stock'
                        : disabled
                          ? 'No employee available'
                          : item.duration_min + ' min'}
                    </small>
                  </span>
                  <span>{formatLkr(item.price_cents)}</span>
                  <Plus size={16} />
                </button>
              )
            })}
            {!items.length && (
              <p>{query ? 'No matching items.' : 'No active items in this category.'}</p>
            )}
          </div>
        </section>
        <section className="panel staff-stack">
          <h2>{booked ? 'Appointment bill' : 'Current bill'}</h2>
          {booked ? (
            <Person name={customer!.name} />
          ) : (
            <CustomerPicker
              client={client}
              customer={customer}
              choose={(next) => change({ ...draft, customer: next })}
            />
          )}
          {!lines.length && <p>Choose a service or product to start the bill.</p>}
          {lines.map((line, index) => (
            <LineEditor
              key={line.item.id + ':' + index}
              line={line}
              catalog={catalog}
              booked={booked}
              editing={adjusting === line}
              edit={(open) => adjust(open ? line : undefined)}
              apply={(value) =>
                change({ ...draft, lines: lines.map((l) => (l === line ? value : l)) })
              }
              remove={() => change({ ...draft, lines: lines.filter((l) => l !== line) })}
            />
          ))}
          {!!repeats.length && (
            <p role="status">
              Check quantities before payment ·{' '}
              {repeats.map((r) => r.quantity + ' × ' + r.name).join(', ')}
            </p>
          )}
          <div className="stat total" aria-live="polite">
            Total <b>{total === null ? 'Check quantities' : formatLkr(total)}</b>
          </div>
          <button
            className="primary"
            disabled={!!adjusting || !total || lines.some((l) => lineIssue(l, catalog))}
            onClick={() => checkout(true)}
          >
            Take payment
          </button>
        </section>
      </div>
    </>
  )
}
