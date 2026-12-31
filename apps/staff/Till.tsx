import { useCallback, useEffect, useRef, useState } from 'react'
import { colors } from './theme'
import {
  Alert,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import {
  addItem,
  draftTotal,
  unitPrice,
  findItems,
  formatLkr,
  lineIssue,
  parseLkr,
  type CatalogItem,
  type Client,
  type Customer,
  type Member,
} from '@beautyos/shared'

import { Avatar, u, Total, Metric, Next, Heading, tones } from './Layout'
import { CustomerProfile, CustomerSearch } from './Customers'
import { billCustomer, syncStatus, type Draft } from './offline'
import {
  ChevronRight,
  Pencil,
  Plus,
  Check,
  Droplet,
  Scissors,
  Wind,
  Paintbrush,
  Sparkles,
} from 'lucide-react-native'
import { salonDay, dateLabel } from '@beautyos/shared'
import { Action, s } from './Controls'
import { ClosingCount } from './ClosingCount'
import { PriceEdit, Payment } from './Payment'
import { useWork } from './Work'

export function Cash({ client, offline }: { client: Client; offline: boolean }) {
  const work = useWork()
  const drawer = work.view.drawer
  const blocked = offline || work.financial
  const verified = work.drawerVerified
  const [amount, count] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, say] = useState('')
  const loading = useRef(false)
  const cents = parseLkr(amount)
  const previous = drawer?.previous_close_cents
  const differs = previous != null && cents !== null && previous !== cents
  const refresh = useCallback(async () => {
    if (loading.current || blocked) return
    loading.current = true
    setBusy(true)
    try {
      const ok = await work.refreshDrawer()
      say(ok ? '' : 'Unable to confirm drawer status. Check the connection and refresh.')
    } catch {
      say('Unable to confirm drawer status. Check the connection and refresh.')
    } finally {
      setBusy(false)
      loading.current = false
    }
  }, [work, blocked])
  useEffect(() => {
    if (!blocked) void refresh()
  }, [refresh, blocked])
  async function open() {
    if (
      !work.online ||
      work.financial ||
      !verified ||
      !drawer ||
      drawer.session ||
      cents === null ||
      loading.current ||
      (differs && !note.trim())
    )
      return
    loading.current = true
    setBusy(true)
    say('')
    try {
      const { error } = await client.rpc('open_drawer', {
        request_key: drawer.opening_key,
        opening: { opening_cents: cents, note: note.trim() },
      })
      if (error && error.code !== '55000') {
        say(
          error.code === '23514'
            ? 'Check the opening amount and note.'
            : error.code === '23505'
              ? 'The drawer has already been opened for this date.'
              : 'Opening unconfirmed. Refresh before retrying.',
        )
        return
      }
      await work.refreshDrawer()
      say(error ? 'Another device already opened this drawer.' : 'Opening float recorded.')
    } catch {
      say('Opening unconfirmed. Refresh before retrying.')
    } finally {
      loading.current = false
      setBusy(false)
    }
  }
  if (drawer?.session)
    return (
      <ClosingCount
        key={drawer.session.id + drawer.session.revision}
        client={client}
        offline={blocked}
        verified={verified}
        busy={busy}
        message={message}
        deposited={(amount) =>
          say(
            formatLkr(amount) + ' marked in transit. An administrator will match the bank credit.',
          )
        }
        refresh={refresh}
        session={drawer.session}
      />
    )
  return (
    <ScrollView contentContainerStyle={s.cash} keyboardShouldPersistTaps="handled">
      <View style={s.heading}>
        <Text style={s.title}>Cash drawer</Text>
        <Action subtle onPress={refresh} title="Refresh" disabled={busy || blocked} />
      </View>
      {blocked && (
        <Text style={s.warning}>
          Connect and sync payments and expenses to open or balance the drawer.
        </Text>
      )}
      <View style={s.sheet}>
        {drawer?.closed_today ? (
          <Text style={s.good}>Day closed. The next opening is available tomorrow.</Text>
        ) : drawer ? (
          <>
            <Text style={s.name}>Open the shared drawer</Text>
            <Text style={s.meta}>Count all the cash in the drawer before you begin.</Text>
          </>
        ) : null}
        {drawer && (
          <View style={s.pair}>
            <Text style={s.meta}>Last accepted close</Text>
            <Text style={s.name}>{previous == null ? 'None yet' : formatLkr(previous)}</Text>
          </View>
        )}
        {drawer && !drawer.closed_today && (
          <>
            <Text style={s.label}>Counted opening float (LKR)</Text>
            <TextInput
              accessibilityLabel="Counted opening float in LKR"
              style={s.input}
              editable={!busy}
              keyboardType="decimal-pad"
              value={amount}
              placeholder="0.00"
              onChangeText={count}
            />
            {amount !== '' && cents === null && (
              <Text style={s.warning}>
                Enter a non-negative amount with up to two decimal places.
              </Text>
            )}
            {differs && <Text style={s.warning}>Difference · {formatLkr(cents - previous)}</Text>}
            <Text style={s.label}>Opening note {differs ? '(required)' : '(optional)'}</Text>
            <TextInput
              accessibilityLabel="Opening note"
              style={s.input}
              value={note}
              editable={!busy}
              onChangeText={setNote}
              maxLength={300}
              placeholder={differs ? 'Explain the difference' : 'Add a note'}
            />
            <Action
              disabled={blocked || !verified || busy || cents === null || (differs && !note.trim())}
              title={busy ? 'Checking…' : 'Open drawer'}
              onPress={() => {
                if (cents !== null)
                  Alert.alert(
                    'Confirm opening float',
                    formatLkr(cents) +
                      ' will open the shared drawer. Only confirm an actual count.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Open drawer', onPress: () => void open() },
                    ],
                  )
              }}
            />
          </>
        )}
        {!drawer && busy && <Text style={s.meta}>Checking drawer…</Text>}
        {message !== '' && (
          <Text accessibilityLiveRegion="polite" style={s.accent}>
            {message}
          </Text>
        )}
      </View>
    </ScrollView>
  )
}

type BillProps = {
  saveDraft: (next: Draft) => boolean
  offline: boolean
  client: Client
  account: Member
  wide: boolean
}
type Choice = { search: string } | { quickAdd: string | null } | { serviceId: string }
const filters = ['Quick picks', 'Services', 'Products'] as const
export function NewBill({ saveDraft, client, account, wide, offline }: BillProps) {
  const work = useWork()
  const draft = work.state.draft
  const { lines, customer } = draft
  const [undo, remember] = useState<{ before: Draft; after: Draft; label: string }>()
  const booked = !!customer?.appointment_id
  const [choosing, pick] = useState<Choice>()
  const [paying, pay] = useState(false)
  const catalog = work.view.catalog ?? { items: [], providers: [] }
  const service =
    choosing && 'serviceId' in choosing
      ? catalog.items.find((i) => i.id === choosing.serviceId && i.active && i.kind === 'service')
      : undefined
  const [filter, select] = useState<(typeof filters)[number]>(booked ? 'Products' : 'Quick picks')
  const [query, search] = useState('')
  const [review, showBill] = useState(booked)
  const [editing, edit] = useState<number>()
  const [loading, load] = useState(false)
  const error = !work.view.catalog
    ? offline
      ? 'Connect once to download the catalog.'
      : 'Loading catalog…'
    : ''
  const filtered = findItems(
    catalog.items.filter((item) => item.active && (!booked || item.kind === 'product')),
    query,
  ).filter((item) =>
    filter === 'Quick picks'
      ? query.trim() !== '' || item.quick_pick
      : filter === 'Products'
        ? item.kind === 'product'
        : item.kind === 'service',
  )
  const total = draftTotal(lines)
  const original = draftTotal(lines.map((l) => ({ ...l, adjustment: undefined })))
  const units = lines.reduce((sum, line) => sum + line.quantity, 0)
  const amount = total === null ? 'Total too large' : formatLkr(total)
  function change(next: Draft, label: string) {
    if (work.state.draft !== draft || !saveDraft(next)) return false
    remember({ before: draft, after: next, label })
    return true
  }
  // Enqueuing a payment replaces the draft, even when the device is offline.
  const undoBar = undo?.after === draft && (
    <View style={[s.customer, u.inline, { paddingVertical: 2, backgroundColor: colors.highlight }]}>
      <Text accessibilityLiveRegion="polite" style={[s.meta, s.grow]} numberOfLines={2}>
        {undo.label}
      </Text>
      <Action
        title="Undo"
        subtle
        onPress={() => {
          if (work.state.draft !== undo.after || !saveDraft(undo.before)) return
          remember(undefined)
          showBill(!!undo.before.lines.length && (review || !undo.after.lines.length))
          if (undo.before.customer?.appointment_id) select('Products')
        }}
      />
    </View>
  )
  function findCustomer() {
    Keyboard.dismiss()
    pick({ search: '' })
  }
  function selectCustomer(row: Customer) {
    Keyboard.dismiss()
    if (syncStatus(work.state).get(row.id) === 'review') {
      Alert.alert('Customer needs attention', 'Resolve the customer in Sync status first.')
      return
    }
    if (change({ ...draft, customer: billCustomer(row) }, 'Customer changed')) pick(undefined)
  }
  function quickAdd(query: string | null) {
    Keyboard.dismiss()
    pick({ quickAdd: query })
  }
  function add(item: CatalogItem, employeeId?: string) {
    if (item.kind === 'service' && !employeeId) {
      Keyboard.dismiss()
      pick({ serviceId: item.id })
      return
    }
    const next = addItem(lines, item, employeeId)
    if (next === lines) return
    const confirm = () => {
      if (change({ ...draft, lines: next }, item.name + ' added')) pick(undefined)
    }
    const count = lines.reduce((n, l) => n + (l.item.id === item.id ? l.quantity : 0), 0)
    if (!count) return confirm()
    Alert.alert(
      'Add ' + item.name + ' again?',
      'Already on this bill × ' +
        count +
        '. Adding one more will bring the quantity to ' +
        (count + 1) +
        '.',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => pick(undefined) },
        { text: 'Add one more', onPress: confirm },
      ],
    )
  }
  function remove(index: number) {
    if (
      !change(
        { ...draft, lines: lines.filter((_, i) => i !== index) },
        lines[index].item.name + ' removed',
      )
    )
      return
    edit(undefined)
    if (lines.length === 1) showBill(false)
  }
  function clear() {
    Alert.alert(
      'Clear this bill?',
      booked
        ? 'The visit stays available in the calendar. Any extra products and price edits will be discarded.'
        : 'All items will be removed from this draft.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: () => {
            if (!change({ lines: [] }, 'Bill cleared')) return
            edit(undefined)
            showBill(false)
          },
        },
      ],
    )
  }
  const refreshNow = () => {
    if (offline) return
    load(true)
    void work.refresh().finally(() => load(false))
  }
  if (paying)
    return (
      <Payment
        cashier={account.name}
        providers={catalog.providers}
        customer={customer}
        lines={lines}
        offline={offline}
        onQueued={() => remember(undefined)}
        back={() => {
          pay(false)
          edit(undefined)
          showBill(lines.length > 0)
          refreshNow()
        }}
      />
    )
  const addCustomer = !customer && (
    <Action subtle title="+ Quick add" onPress={() => quickAdd(null)} />
  )
  const browse = (
    <View
      style={[s.browse, wide && { padding: 24, gap: 16 }]}
      pointerEvents={editing !== undefined || choosing ? 'none' : 'auto'}
    >
      <View style={s.heading}>
        <Text style={s.title}>New bill</Text>
        {wide && !error ? (
          <Text style={s.meta}>Kochchikade · {dateLabel(salonDay())}</Text>
        ) : (
          <Action title="Refresh" onPress={refreshNow} disabled={loading} subtle />
        )}
      </View>
      <TextInput
        accessibilityLabel="Search services or products"
        style={s.input}
        value={query}
        onChangeText={search}
        placeholder="Search services or products"
        autoCorrect={false}
      />
      <View style={s.filters}>
        {filters
          .filter((f) => !booked || f === 'Products')
          .map((f) => (
            <Pressable
              key={f}
              accessibilityRole="tab"
              accessibilityState={{ selected: filter === f }}
              onPress={() => select(f)}
              style={[s.filter, filter === f && s.selectedFilter]}
            >
              <Text style={filter === f ? s.accent : s.meta}>{f}</Text>
            </Pressable>
          ))}
      </View>
      {!wide && (
        <View style={s.heading}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              booked ? customer.name : 'Choose customer, ' + (customer?.name ?? 'Walk-in')
            }
            disabled={booked}
            onPress={findCustomer}
            style={[s.grow, u.inline, { minHeight: 44 }]}
          >
            <Text style={[s.name, { flexShrink: 1 }]} numberOfLines={1}>
              {customer?.name ?? 'Walk-in customer'}
            </Text>
            {!booked && <ChevronRight size={17} color={colors.muted} />}
          </Pressable>
          {addCustomer}
          {customer && !lines.length && <Action title="Clear" subtle onPress={clear} />}
        </View>
      )}
      {error !== '' && (
        <Text accessibilityLiveRegion="polite" style={s.warning}>
          {error}
        </Text>
      )}
      <ScrollView
        style={s.grow}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refreshNow} />}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[s.list, wide && s.grid]}
      >
        {filtered.map((item, index) => {
          const Icon =
            item.kind === 'product'
              ? Droplet
              : /blow|wash/i.test(item.name)
                ? Wind
                : /cut|trim/i.test(item.name)
                  ? Scissors
                  : /colou?r/i.test(item.name)
                    ? Paintbrush
                    : Sparkles
          const [backgroundColor, color] = tones[item.kind === 'product' ? 2 : index % 5]
          const product = item.kind === 'product'
          const selected = lines
            .filter((l) => l.item.id === item.id)
            .reduce((n, l) => n + l.quantity, 0)
          const disabled = !!error || (product && selected >= (item.units ?? 0))
          const detail = product
            ? item.units
              ? item.units + ' in stock'
              : 'Out of stock'
            : item.duration_min + ' min'
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={
                'Add ' + item.name + ', ' + formatLkr(item.price_cents) + ', ' + detail
              }
              accessibilityState={{ disabled, selected: selected > 0 }}
              disabled={disabled}
              onPress={() => add(item)}
              style={({ pressed }) => [
                s.pick,
                wide && s.tile,
                selected > 0 && s.chosen,
                pressed && s.dim,
                product && !item.units && s.dim,
              ]}
            >
              <View style={[s.symbol, { backgroundColor }]}>
                <Icon size={20} color={color} />
              </View>
              <View style={s.grow}>
                <Text style={s.name}>{item.name}</Text>
                <Text style={s.meta}>
                  {wide ? formatLkr(item.price_cents) + ' · ' : ''}
                  {detail}
                </Text>
              </View>
              {!wide && <Text style={s.money}>{formatLkr(item.price_cents).slice(4)}</Text>}
              {selected ? (
                <View style={{ padding: 5, borderRadius: 20, backgroundColor: colors.noir }}>
                  <Check size={15} color="white" />
                </View>
              ) : (
                <Plus size={20} color={colors.muted} />
              )}
            </Pressable>
          )
        })}
        {!filtered.length && !error && (
          <Text style={s.meta}>
            {loading
              ? 'Loading catalog…'
              : !catalog.items.length
                ? 'No active items. Ask an administrator to activate the catalog.'
                : query
                  ? 'No matches. Try a name, code or category.'
                  : 'No items in this view.'}
          </Text>
        )}
      </ScrollView>
      {!wide && undoBar}
      {!wide && (
        <Action
          title={
            lines.length ? 'View bill · ' + units + '  →  ' + amount : 'Select an item to begin'
          }
          onPress={() => showBill(true)}
          disabled={!lines.length}
        />
      )}
    </View>
  )
  const bill = (
    <View style={[s.bill, wide && s.side]}>
      {editing !== undefined ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, gap: 15 }}
        >
          <PriceEdit
            line={lines[editing]}
            others={lines.filter((_, i) => i !== editing)}
            catalog={catalog}
            back={() => edit(undefined)}
            save={(value) => {
              if (
                change(
                  { ...draft, lines: lines.map((l, i) => (i === editing ? value : l)) },
                  value.item.name + ' updated',
                )
              )
                edit(undefined)
            }}
            remove={
              booked && lines[editing].item.kind === 'service' ? undefined : () => remove(editing)
            }
          />
        </ScrollView>
      ) : choosing && 'search' in choosing ? (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 16 }}>
          <Heading title="Choose customer" back={() => pick(undefined)} />
          {customer && (
            <Action
              title="Use walk-in customer"
              onPress={() => {
                if (change({ lines }, 'Customer removed')) pick(undefined)
              }}
              subtle
            />
          )}
          <CustomerSearch
            client={client}
            initialQuery={choosing.search}
            onQuickAdd={quickAdd}
            onSelect={selectCustomer}
          />
        </ScrollView>
      ) : choosing && 'quickAdd' in choosing ? (
        <ScrollView key="quick-add" keyboardShouldPersistTaps="handled">
          <CustomerProfile
            quickAdd={{
              query: choosing.quickAdd ?? '',
              back: () =>
                pick(choosing.quickAdd === null ? undefined : { search: choosing.quickAdd }),
            }}
            offline={offline}
            saved={selectCustomer}
          />
        </ScrollView>
      ) : choosing ? (
        <>
          <Heading title="Choose employee" back={() => pick(undefined)} />
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 16 }}>
            {!service ? (
              <Text style={s.warning}>This service is no longer available.</Text>
            ) : (
              <>
                <View style={s.customer}>
                  <Text style={u.sub}>{service.name}</Text>
                  <Text style={s.meta}>
                    {service.duration_min} min · {formatLkr(service.price_cents)}
                  </Text>
                </View>
                <Text style={s.label}>Who performed this service?</Text>
                {!catalog.providers.length && (
                  <Text style={s.warning}>
                    No active employees. Refresh the catalog when online.
                  </Text>
                )}
                {catalog.providers.map((employee, index) => (
                  <Pressable
                    key={employee.id}
                    accessibilityRole="button"
                    accessibilityLabel={'Add ' + service.name + ' by ' + employee.name}
                    style={({ pressed }) => [s.pick, pressed && s.chosen]}
                    onPress={() => add(service, employee.id)}
                  >
                    <Avatar name={employee.name} index={index} />
                    <Text style={[s.name, s.grow]}>{employee.name}</Text>
                    {employee.id === account.id && <Text style={s.accent}>You</Text>}
                    <Plus size={18} color={colors.noir} />
                  </Pressable>
                ))}
              </>
            )}
          </ScrollView>
        </>
      ) : (
        <>
          <View style={s.heading}>
            <Heading title="Current bill" back={!wide ? () => showBill(false) : undefined} />
            <Action title="Clear" onPress={clear} disabled={!lines.length && !customer} subtle />
          </View>
          {undoBar}
          <View style={[s.customer, u.inline]}>
            <Pressable
              accessibilityRole="button"
              disabled={booked}
              onPress={findCustomer}
              style={[s.grow, u.inline, { minHeight: 44 }]}
            >
              <Avatar name={customer?.name ?? 'Walk-in'} />
              <View style={s.grow}>
                <Text style={s.name}>{customer?.name ?? 'Walk-in customer'}</Text>
                <Text style={s.accent}>
                  {customer ? (customer.mobile_hint ?? 'Customer added') : 'Find customer'}
                </Text>
              </View>
              {customer && !booked && <ChevronRight size={17} color={colors.muted} />}
            </Pressable>
            {addCustomer}
          </View>
          <View style={s.heading}>
            <Text style={u.sub}>
              {units} {units === 1 ? 'item' : 'items'}
            </Text>
            <Text style={s.meta}>LKR</Text>
          </View>
          <ScrollView style={s.grow} keyboardShouldPersistTaps="handled">
            {!lines.length && <Text style={s.empty}>Add your first item to begin.</Text>}
            {lines.map((line, index) => {
              const item = line.item
              const provider = catalog.providers.find((p) => p.id === line.provider)
              const issue = loading || error ? null : lineIssue(line, catalog)
              const subtotal = draftTotal([line])
              return (
                <Pressable
                  key={index}
                  accessibilityRole="button"
                  accessibilityLabel={
                    'Edit ' + item.name + (provider ? ' by ' + provider.name : '')
                  }
                  style={s.line}
                  onPress={() => edit(index)}
                >
                  <View style={u.inline}>
                    <View style={s.grow}>
                      <Text style={s.name}>{item.name}</Text>
                      <Text style={line.adjustment ? s.accent : s.meta}>
                        {item.kind === 'product'
                          ? line.quantity + ' × ' + formatLkr(unitPrice(line))
                          : (provider?.name ?? 'Choose employee') +
                            ' · ' +
                            item.duration_min +
                            ' min'}
                        {line.adjustment ? ' · Price adjusted' : ''}
                      </Text>
                    </View>
                    <Text style={s.money}>
                      {subtotal === null ? '—' : formatLkr(subtotal).slice(4)}
                    </Text>
                    <Pencil size={16} color={colors.muted} />
                  </View>
                  {!!issue && <Text style={s.warning}>{issue}</Text>}
                </Pressable>
              )
            })}
            {total !== null && original !== null && lines.some((l) => l.adjustment) && (
              <>
                <Metric label="Original prices" value={formatLkr(original).slice(4)} />
                {lines.map(
                  (l, i) =>
                    l.adjustment && (
                      <Metric
                        key={i}
                        label={l.adjustment.reason}
                        value={
                          (unitPrice(l) > l.item.price_cents ? '+' : '') +
                          formatLkr((unitPrice(l) - l.item.price_cents) * l.quantity).slice(4)
                        }
                      />
                    ),
                )}
              </>
            )}
            {!wide && (
              <Action
                title={booked ? '+ Add products' : '+ Add another item'}
                subtle
                onPress={() => {
                  edit(undefined)
                  showBill(false)
                }}
              />
            )}
          </ScrollView>
          {total === null ? <Text style={s.warning}>{amount}</Text> : <Total amount={total} />}
          {offline && <Text style={s.meta}>Payments will be saved here until they sync.</Text>}
          {lines.length > 200 && <Text style={s.warning}>A bill can have up to 200 lines.</Text>}
          <Next
            title="Take payment"
            disabled={
              !!error ||
              loading ||
              !total ||
              lines.length > 200 ||
              lines.some((l) => !!lineIssue(l, catalog))
            }
            onPress={() => pay(true)}
          />
        </>
      )}
    </View>
  )
  return wide ? (
    <View style={s.split}>
      {browse}
      {bill}
    </View>
  ) : review || choosing ? (
    bill
  ) : (
    browse
  )
}
