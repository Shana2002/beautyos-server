import { useEffect, useMemo, useRef, useState } from 'react'
import { colors } from './theme'
import { Panes, Heading, Next, Metric, Select, Status, Total, u, useTablet } from './Layout'
import { Check, Banknote, ChevronRight, Landmark, ReceiptText } from 'lucide-react-native'
import { salonDay, dateLabel, type Catalog } from '@beautyos/shared'
import { Pressable, Text, TextInput, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  localTime,
  timeLabel,
  paymentStatus,
  transferInput,
  adjustPrice,
  billVersion,
  businessTimeZone,
  draftTotal,
  lineIssue,
  repeatedItems,
  totalAfterCredits,
  formatLkr,
  parseLkr,
  unitPrice,
  type BillCustomer,
  type DraftLine,
  type Receipt,
} from '@beautyos/shared'
import { Action, s } from './Controls'
import { useShop } from './Activation'
import { SalonLogo } from './SalonLogo'
import { useWork } from './Work'
import { CorrectionRequest } from './CorrectionRequest'

export function PriceEdit({
  line,
  catalog,
  save,
  back,
  remove,
  others,
}: {
  line: DraftLine
  catalog: Catalog
  save: (value: DraftLine) => void
  back: () => void
  remove?: () => void
  others: DraftLine[]
}) {
  const [amount, set] = useState(String(unitPrice(line) / 100))
  const [reason, explain] = useState(line.adjustment?.reason ?? '')
  const [quantity, count] = useState(line.quantity)
  const [provider, choose] = useState(line.provider)
  const [error, report] = useState('')
  const item = line.item
  const price = parseLkr(amount)
  const available = catalog.items.find((i) => i.id === item.id)?.units ?? 0
  const total =
    price != null
      ? draftTotal([...others, { ...line, quantity, adjustment: { cents: price, reason } }])
      : null
  function apply() {
    try {
      save(adjustPrice({ ...line, provider, quantity }, amount, reason))
    } catch (e) {
      report((e as Error).message)
    }
  }
  return (
    <>
      <Heading title="Edit item" back={back} />
      <View style={s.line}>
        <Text style={u.sub}>{item.name}</Text>
        <Text style={s.meta}>
          {item.duration_min ? item.duration_min + ' min · ' : ''}
          {formatLkr(item.price_cents)}
        </Text>
      </View>
      {item.kind === 'product' ? (
        <View style={s.stepper}>
          <Action title="−" disabled={quantity <= 1} onPress={() => count(quantity - 1)} />
          <Text style={u.sub}>{quantity}</Text>
          <Action title="+" disabled={quantity >= available} onPress={() => count(quantity + 1)} />
        </View>
      ) : (
        <Select
          label="Employee"
          value={provider ?? ''}
          change={choose}
          options={catalog.providers}
          disabled={!remove}
        />
      )}
      <Text style={s.label}>Price for this bill (LKR)</Text>
      <TextInput
        accessibilityLabel="Unit price in LKR"
        value={amount}
        onChangeText={set}
        style={s.input}
        keyboardType="decimal-pad"
      />
      {price !== item.price_cents && (
        <>
          <Text style={s.label}>Reason for change</Text>
          <TextInput
            accessibilityLabel="Reason for price change"
            value={reason}
            onChangeText={explain}
            style={s.input}
            placeholder="Enter a reason"
            maxLength={300}
          />
          <View style={s.customer}>
            <Text style={s.meta}>
              The regular price will stay at {formatLkr(item.price_cents)}.
            </Text>
          </View>
          <Action
            subtle
            title="Restore list price"
            onPress={() => {
              set(String(item.price_cents / 100))
              explain('')
            }}
          />
        </>
      )}
      {remove && <Action subtle title="Remove item" onPress={remove} />}
      {!!error && <Text style={s.warning}>{error}</Text>}
      <View style={u.bottom}>
        {total !== null && <Metric label="New bill total" value={formatLkr(total)} />}
        <Action title="Apply changes" disabled={total === null} onPress={apply} />
      </View>
    </>
  )
}

function usePaymentFields(total: number, locked: boolean, enabled = true) {
  const [bank, choose] = useState(false)
  const [tender, setTender] = useState('')
  const [amount, setAmount] = useState(() => String(total / 100))
  const [reference, setReference] = useState('')
  const [time, setTime] = useState(() => localTime(new Date().toISOString()))
  const cash = parseLkr(tender)
  const input = bank
    ? enabled
      ? transferInput(total, parseLkr(amount), reference, time)
      : null
    : cash !== null && cash >= total
      ? { tendered_cents: cash }
      : null
  const methods = (
    <>
      <Text style={s.label}>Payment method</Text>
      <View style={u.inline}>
        {(enabled ? [false, true] : [false]).map((value) => {
          const Icon = value ? Landmark : Banknote
          return (
            <Pressable
              key={String(value)}
              disabled={locked}
              accessibilityRole="radio"
              accessibilityState={{ checked: bank === value, disabled: locked }}
              style={[
                s.pick,
                s.grow,
                bank === value && s.chosen,
                { minHeight: 52, justifyContent: 'center' },
              ]}
              onPress={() => choose(value)}
            >
              <Icon size={18} color={bank === value ? colors.accent : colors.muted} />
              <Text style={[bank === value ? s.accent : s.meta, { flexShrink: 1 }]}>
                {value ? 'Bank transfer' : 'Cash'}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </>
  )
  const fields = bank ? (
    <>
      <Text style={s.label}>Bank reference</Text>
      <TextInput
        style={s.input}
        editable={!locked}
        accessibilityLabel="Bank reference"
        placeholder="Enter transfer reference"
        autoCapitalize="characters"
        maxLength={100}
        value={reference}
        onChangeText={setReference}
      />
      <Text style={s.label}>Reported amount (LKR)</Text>
      <TextInput
        style={s.input}
        editable={!locked}
        accessibilityLabel="Reported amount"
        keyboardType="decimal-pad"
        value={amount}
        onChangeText={setAmount}
      />
      {parseLkr(amount) !== total && (
        <Text style={s.warning}>The transfer must cover exactly {formatLkr(total)}.</Text>
      )}
      <Text style={s.label}>Transfer time today · Colombo (HH:MM)</Text>
      <TextInput
        style={s.input}
        editable={!locked}
        accessibilityLabel="Transfer time"
        maxLength={5}
        value={time}
        onChangeText={setTime}
        placeholder="14:30"
      />
      {!!reference.trim() && parseLkr(amount) === total && !input && (
        <Text style={s.warning}>Use 24-hour time, for example 14:30.</Text>
      )}
      <View style={[u.notice, { backgroundColor: '#fff2de' }]}>
        <Text style={{ color: '#824706' }}>
          The bill stays unpaid until an admin verifies the transfer.
        </Text>
      </View>
    </>
  ) : (
    <>
      <Text style={s.label}>Cash received (LKR)</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Cash received"
        keyboardType="decimal-pad"
        value={tender}
        placeholder="0.00"
        onChangeText={setTender}
        editable={!locked}
      />
      {cash !== null &&
        (cash < total ? (
          <Text style={s.warning}>Short by {formatLkr(total - cash)}</Text>
        ) : (
          <View style={u.notice}>
            <Text style={s.good}>Amount covered · Confirm before returning change.</Text>
          </View>
        ))}
    </>
  )
  return { input, methods, fields, button: bank ? 'Record transfer' : 'Confirm cash' }
}

function Replacement({ sale, done }: { sale: Receipt; done: () => void }) {
  const work = useWork()
  const [message, report] = useState('')
  const [busy, lock] = useState(false)
  const pending = work.state.queue.some(
    ({ change: c }) => c.op === 'replace_payment' && c.payload.invoice_id === sale.id,
  )
  const payment = usePaymentFields(
    sale.total_cents,
    busy || pending,
    work.view.policy?.transfers_enabled ?? false,
  )
  async function submit() {
    if (busy || pending || !payment.input || !sale.transfer) return
    const drawer = work.view.drawer?.session
    if (!drawer) return report('Open today’s drawer online first.')
    lock(true)
    try {
      await work.submit({
        op: 'replace_payment',
        key: randomUUID(),
        payload: {
          invoice_id: sale.id,
          transfer_id: sale.transfer.id,
          session_id: drawer.id,
          ...payment.input,
        },
      })
      if (work.view.sales.some((r) => r.id === sale.id)) done()
    } catch (e) {
      report((e as Error).message)
    } finally {
      lock(false)
    }
  }
  if (pending)
    return <Text style={s.warning}>Replacement saved on this device. Check sync status.</Text>
  return (
    <View style={s.sheet}>
      <Text style={s.name}>Replacement payment</Text>
      {payment.methods}
      {payment.fields}
      {!!message && <Text style={s.warning}>{message}</Text>}
      <Action
        disabled={busy || !payment.input}
        title={busy ? 'Saving…' : payment.button}
        onPress={submit}
      />
    </View>
  )
}

function BillDetails({ sale }: { sale: Receipt }) {
  const shop = useShop()
  return (
    <View style={s.sheet}>
      <Text style={sale.status === 'paid' ? s.good : s.warning}>
        {paymentStatus(sale)} · {sale.status === 'paid' ? 'Receipt' : 'Bill'} #FS-{sale.number}
      </Text>
      <SalonLogo url={shop.branding.logoUrl} receipt style={{ width: 144, height: 60 }} />
      <Text style={s.title}>{shop.displayName}</Text>
      {sale.customer && <Text style={s.name}>{sale.customer}</Text>}
      <Text style={s.meta}>
        {new Date(sale.posted_at).toLocaleString('en-GB', { timeZone: businessTimeZone })} ·{' '}
        {sale.cashier}
      </Text>
      {sale.lines.map((line, i) => (
        <View key={i} style={s.line}>
          <View style={s.heading}>
            <View style={s.grow}>
              <Text style={s.name}>{line.name}</Text>
              <Text style={s.meta}>
                {line.quantity} × {formatLkr(line.unit_cents)} {line.provider_name}
              </Text>
            </View>
            <Text style={s.money}>{formatLkr(line.quantity * line.unit_cents)}</Text>
          </View>
        </View>
      ))}
      <View style={s.heading}>
        <Text style={s.name}>{sale.credits.length ? 'Original total' : 'Total'}</Text>
        <Text style={[s.money, { fontSize: 20 }]}>{formatLkr(sale.total_cents)}</Text>
      </View>
      {sale.transfer && (
        <Text style={s.meta}>
          Transfer {sale.transfer.reference} · {localTime(sale.transfer.reported_at)}{' '}
          {sale.transfer.rejection && '· Rejected · ' + sale.transfer.rejection}
        </Text>
      )}
      {sale.status !== 'paid' ? (
        <Text style={s.warning}>Outstanding {formatLkr(sale.outstanding_cents)}</Text>
      ) : sale.method === 'cash' ? (
        <>
          <Text style={s.meta}>Cash tendered {formatLkr(sale.tendered_cents!)}</Text>
          <Text style={s.good}>Change {formatLkr(sale.change_cents!)}</Text>
        </>
      ) : (
        <Text style={s.good}>Verified bank transfer</Text>
      )}
      {sale.credits.map((c) => (
        <Text style={s.meta} key={c.id}>
          {c.source
            ? 'Refunded · ' + (c.source === 'drawer' ? 'Cash' : 'Bank')
            : 'Credit · Payout due'}{' '}
          · {formatLkr(c.amount_cents)}
        </Text>
      ))}
      {sale.credits.length > 0 && (
        <Metric label="After credits" value={formatLkr(totalAfterCredits(sale))} />
      )}
      <Text style={s.meta}>{shop.branding.receiptFooter}</Text>
    </View>
  )
}

export function useTodaySales(enabled: boolean, offline: boolean) {
  const work = useWork()
  const today = salonDay()
  const sales = work.view.sales
  const rows = useMemo(
    () => sales.filter((r) => salonDay(new Date(r.posted_at)) === today),
    [sales, today],
  )
  const [tick, reload] = useState(0)
  const [billsState, setBillsState] = useState<'loading' | 'ready' | 'saved'>('loading')
  useEffect(() => {
    if (offline || !enabled) return
    let active = true
    setBillsState('loading')
    void work.transactions('bills').then((loaded) => {
      if (active) setBillsState(loaded ? 'ready' : 'saved')
    })
    return () => {
      active = false
    }
  }, [work, offline, enabled, today, tick])

  const savedOnly = offline || billsState === 'saved'
  const refreshing = !offline && billsState === 'loading'
  const summary = rows.length
    ? `${rows.length} ${savedOnly ? 'saved ' : ''}${rows.length === 1 ? 'bill' : 'bills'} today`
    : savedOnly
      ? 'No saved bills today'
      : refreshing
        ? 'Checking today’s bills…'
        : 'No bills yet today'
  return { rows, summary, offline, refreshing, savedOnly, refresh: () => reload((n) => n + 1) }
}

export function TodaySales({
  sales,
  selected,
  open,
}: {
  sales: ReturnType<typeof useTodaySales>
  selected?: Receipt
  open: (id: string) => void
}) {
  const { rows, summary, offline, refreshing, savedOnly, refresh } = sales
  return (
    <View style={{ gap: 12 }}>
      <View style={s.heading}>
        <Text style={[s.name, s.grow]}>Today · {dateLabel(salonDay())}</Text>
        {!offline && (
          <Action
            title={refreshing ? 'Refreshing…' : 'Refresh'}
            disabled={refreshing}
            subtle
            onPress={refresh}
          />
        )}
      </View>
      {savedOnly && (
        <Text style={s.meta}>
          {offline ? 'Offline' : 'Couldn’t refresh'} · Showing bills saved on this device.
        </Text>
      )}
      {selected ? (
        <>
          <BillDetails sale={selected} />
          {selected.corrections && selected.status === 'paid' && (
            <CorrectionRequest
              key={selected.id + selected.credits.length}
              sale={selected}
              savedOnly={savedOnly}
              refreshing={refreshing}
              refresh={refresh}
            />
          )}
          {selected.status === 'rejected' && <Replacement sale={selected} done={refresh} />}
        </>
      ) : rows.length ? (
        <View style={u.list}>
          {rows.map((r, i) => (
            <Pressable
              key={r.id}
              accessibilityRole="button"
              style={({ pressed }) => [
                u.row,
                i === rows.length - 1 && { borderBottomWidth: 0 },
                pressed && s.dim,
              ]}
              onPress={() => open(r.id)}
            >
              <View style={[s.grow, { gap: 6 }]}>
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <Text style={s.name}>#FS-{r.number}</Text>
                  <Text style={s.money}>{formatLkr(r.total_cents)}</Text>
                </View>
                <Text style={s.meta} numberOfLines={2}>
                  {timeLabel(localTime(r.posted_at))} · {r.lines[0]?.name}
                </Text>
                <Status label={paymentStatus(r)} />
                {r.corrections?.[0] && (
                  <Text style={s.accent}>Correction · {r.corrections[0].state}</Text>
                )}
              </View>
              <ChevronRight color={colors.muted} size={18} />
            </Pressable>
          ))}
        </View>
      ) : (
        <View style={[s.sheet, { alignItems: 'center', paddingVertical: 36 }]}>
          <ReceiptText size={30} color={colors.accent} />
          <Text style={s.name}>{summary}</Text>
        </View>
      )}
    </View>
  )
}

export function Payment({
  cashier,
  providers,
  customer,
  lines: initialLines,
  offline,
  onQueued,
  back,
}: {
  cashier: string
  providers: Catalog['providers']
  lines: DraftLine[]
  offline: boolean
  customer?: BillCustomer
  onQueued: () => void
  back: () => void
}) {
  const work = useWork()
  const [version] = useState(() => randomUUID())
  const [lines] = useState(initialLines)
  const [draft] = useState(work.state.draft)
  const [review, setReview] = useState<string>()
  const [ready, allowConfirmation] = useState(false)
  useEffect(() => {
    if (!review) return
    // The review and confirm buttons can share a screen position. Ignore the second tap of a double tap.
    const timer = setTimeout(() => allowConfirmation(true), 500)
    return () => clearTimeout(timer)
  }, [review])
  const [saved, save] = useState<string>()
  const [error, report] = useState('')
  const [busy, lock] = useState(false)
  const sending = useRef(false)
  const total = draftTotal(lines)!
  const { drawer, policy, catalog } = work.view
  const session = drawer?.session
  const payment = usePaymentFields(total, busy || !!saved, policy?.transfers_enabled ?? false)
  const message =
    draft !== work.state.draft || !catalog || lines.some((line) => lineIssue(line, catalog))
      ? 'Bill or catalog changed. Go back and check the items.'
      : review && review !== session?.id
        ? 'The drawer changed. Go back and check the payment.'
        : session?.counting
          ? 'Cash count in progress. Posting is paused.'
          : drawer?.closed_today
            ? 'Today’s drawer is closed.'
            : !policy ||
                !session ||
                policy.today !== salonDay() ||
                session.business_date !== policy.today
              ? 'Connect and open today’s drawer in Cash before taking payment.'
              : ''
  const sale = work.view.sales.find((r) => r.id === version)
  const waiting = work.state.queue.find((e) => e.change.key === saved)
  useEffect(() => {
    if (!offline) void work.refreshDrawer()
  }, [work, offline])
  async function submit() {
    if (
      sending.current ||
      saved ||
      !session ||
      message ||
      !ready ||
      !payment.input ||
      review !== session.id ||
      work.state.draft !== draft ||
      work.view.drawer?.session?.id !== review
    )
      return
    sending.current = true
    const key = randomUUID()
    report('')
    lock(true)
    try {
      const promise = work.submit({
        op: 'issue_invoice',
        key,
        payload: { bill: billVersion(lines, session.id, version, customer), ...payment.input },
      })
      if (work.state.queue.some((e) => e.change.key === key)) {
        save(key)
        onQueued()
      }
      await promise
    } catch (e) {
      report((e as Error).message)
    } finally {
      lock(false)
      sending.current = false
    }
  }
  const wide = useTablet()
  const [name] = useState(customer?.name ?? 'Walk-in customer')
  const [showReceipt, toggle] = useState(false)
  const repeats = repeatedItems(lines)
  const summary = (
    <View style={[s.sheet, review && !sale && { padding: 16, gap: 8 }]}>
      <View style={s.heading}>
        <Text style={[u.sub, s.grow]}>{name}</Text>
        <Status label={sale ? paymentStatus(sale) : saved ? 'Saved locally' : 'In progress'} />
      </View>
      <Text style={s.meta}>
        {dateLabel(salonDay(sale ? new Date(sale.posted_at) : new Date()), 'full')} ·{' '}
        {sale?.cashier ?? cashier}
      </Text>
      {sale
        ? sale.lines.map((l, i) => (
            <View key={i} style={s.line}>
              <Metric label={l.name} value={formatLkr(l.quantity * l.unit_cents).slice(4)} />
              <Text style={s.meta}>
                {l.quantity} × {formatLkr(l.unit_cents)} {l.provider_name}
              </Text>
            </View>
          ))
        : lines.map((l, i) => (
            <View style={[u.inline, s.line]} key={i}>
              <View style={s.grow}>
                <Text style={s.name}>{l.item.name}</Text>
                <Text style={l.adjustment ? s.accent : s.meta}>
                  {l.provider
                    ? providers.find((p) => p.id === l.provider)?.name
                    : l.quantity + ' × ' + formatLkr(unitPrice(l))}
                  {l.adjustment
                    ? ' · List ' + formatLkr(l.item.price_cents) + ' · ' + l.adjustment.reason
                    : l.item.duration_min
                      ? ' · ' + l.item.duration_min + ' min'
                      : ''}
                </Text>
              </View>
              <Text style={s.money}>{formatLkr(unitPrice(l) * l.quantity).slice(4)}</Text>
            </View>
          ))}
      <Total amount={sale?.total_cents ?? total} />
    </View>
  )
  const canEdit = !saved && !busy
  const detail =
    saved && !sale ? (
      <>
        <Heading
          title={
            waiting?.error
              ? 'Needs attention'
              : waiting
                ? 'Saved on this device'
                : 'Check sync status'
          }
        />
        <Text style={s.name}>
          {formatLkr(total)} · {saved.slice(0, 8)}
        </Text>
        <Text style={s.meta}>
          {waiting?.error || 'Check sync status for confirmation. Do not take this payment again.'}
        </Text>
        {payment.input && 'tendered_cents' in payment.input ? (
          <Metric label="Change" value={formatLkr(payment.input.tendered_cents - total)} />
        ) : (
          <Text style={s.warning}>Bank transfers still need admin verification.</Text>
        )}
        <Next title="New bill" onPress={back} />
      </>
    ) : sale && (sale.status !== 'paid' || sale.method === 'bank') ? (
      <>
        <Heading title={paymentStatus(sale)} />
        <BillDetails sale={sale} />
        {sale.status !== 'paid' && (
          <Text style={s.meta}>
            Open your account and refresh My bills &amp; payments to check this bill.
          </Text>
        )}
        <Next title="New bill" onPress={back} />
      </>
    ) : sale ? (
      <>
        <View style={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 14 }}>
          <View style={u.notice}>
            <Check size={34} color="#116b4e" />
          </View>
          <Text style={s.title}>Payment received</Text>
          <Text style={[s.money, { color: colors.accent, fontSize: 31 }]}>
            {formatLkr(sale.total_cents)}
          </Text>
          <Text style={s.meta}>Cash · Receipt #FS-{sale.number}</Text>
          {!wide && (
            <Action
              title={showReceipt ? 'Hide receipt' : 'View receipt'}
              onPress={() => toggle(!showReceipt)}
              subtle
            />
          )}
        </View>
        {!wide && showReceipt && <BillDetails sale={sale} />}
        <Metric label="Cash received" value={formatLkr(sale.tendered_cents!)} />
        <Metric label="Change to return" value={formatLkr(sale.change_cents!)} />
        <Next title="New bill" onPress={back} />
      </>
    ) : review ? (
      <>
        <Heading
          title="Final bill review"
          back={canEdit ? () => setReview(undefined) : undefined}
        />
        {!wide && summary}
        {repeats.length > 0 && (
          <View style={[u.notice, { backgroundColor: '#fff2de', alignItems: 'flex-start' }]}>
            <Text style={s.warning}>Check repeated items</Text>
            {repeats.map(({ name, quantity }, i) => (
              <Text style={s.name} key={i}>
                {quantity} × {name}
              </Text>
            ))}
          </View>
        )}
        <View style={[s.sheet, { padding: 16, gap: 8 }]}>
          {payment.input &&
            ('tendered_cents' in payment.input ? (
              <>
                <Metric label="Cash received" value={formatLkr(payment.input.tendered_cents)} />
                <Metric
                  label="Change to return"
                  value={formatLkr(payment.input.tendered_cents - total)}
                />
              </>
            ) : (
              <>
                <Metric
                  label="Bank transfer"
                  value={formatLkr(payment.input.transfer.amount_cents)}
                />
                <Text style={s.name}>
                  {payment.input.transfer.reference} · {payment.input.transfer.time}
                </Text>
                <Text style={s.meta}>Awaiting owner verification after submission.</Text>
              </>
            ))}
          <View style={[u.inline, { flexWrap: 'wrap', justifyContent: 'space-around' }]}>
            {!wide && <Action title="Edit bill" subtle disabled={!canEdit} onPress={back} />}
            <Action
              title="Edit payment"
              subtle
              disabled={!canEdit}
              onPress={() => setReview(undefined)}
            />
          </View>
        </View>
        {offline && (
          <Text style={s.warning}>
            Confirm to save on this device. A receipt will be issued after sync.
          </Text>
        )}
        {!!(message || error) && <Text style={s.warning}>{error || message}</Text>}
        <View style={u.bottom}>
          <Text style={s.meta}>
            Confirm the customer, items and payment. Changes after checkout need owner review.
          </Text>
          <Next
            title={busy ? 'Saving…' : offline ? 'Save payment offline' : payment.button}
            amount={total}
            onPress={submit}
            disabled={!ready || busy || !!message || !payment.input}
          />
        </View>
      </>
    ) : (
      <>
        {!wide && (
          <>
            <Heading title="Take payment" back={canEdit ? back : undefined} />
            <View style={s.sheet}>
              <Text style={s.meta}>Amount due</Text>
              <Text style={[s.money, { fontSize: 30 }]}>{formatLkr(total)}</Text>
              <Text style={s.meta}>{name}</Text>
            </View>
          </>
        )}
        {payment.methods}
        {payment.fields}
        {!!(message || error) && <Text style={s.warning}>{error || message}</Text>}
        {offline && (
          <Text style={s.warning}>Save on this device. A receipt is issued after sync.</Text>
        )}
        {!offline && (
          <Action title="Refresh" subtle disabled={busy} onPress={() => void work.refresh()} />
        )}
        <View style={u.bottom}>
          <Next
            title="Review bill"
            amount={total}
            onPress={() => {
              report('')
              allowConfirmation(false)
              setReview(session?.id)
            }}
            disabled={busy || !!message || !payment.input}
          />
        </View>
      </>
    )
  return (
    <Panes
      screen={sale?.status ?? (saved ? 'saved' : review ? 'review' : 'pay')}
      focus
      detail={detail}
    >
      <Text style={s.title}>
        {sale ? 'Payment status' : review && !saved ? 'Bill summary' : 'Take payment'}
      </Text>
      {summary}
      {!sale && !saved && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Action title="←  Back to bill" subtle disabled={!canEdit} onPress={back} />
        </View>
      )}
    </Panes>
  )
}
