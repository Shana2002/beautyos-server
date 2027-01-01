import { useEffect, useMemo, useState } from 'react'
import { colors } from './theme'
import { Avatar, Heading, Panes, Select, Status, Metric, Next, u, useTablet } from './Layout'
import { CalendarDays, Plus, Scissors } from 'lucide-react-native'
import { bookingOptions, statusOf, dateLabel, timeLabel, formatLkr } from '@beautyos/shared'
import { Alert, BackHandler, Text, TextInput, View, Pressable, StyleSheet } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  actionLabel,
  appointmentDraft,
  localTime,
  reschedule,
  salonDay,
  transitions,
  visitError,
  visitLabel,
  watchCalendar,
  type Booking,
  type Client,
  type Customer,
  type Visit,
} from '@beautyos/shared'
import { Action, s } from './Controls'
import { useWork } from './Work'
import { scheduleFor, localId, syncStatus, syncLabel } from './offline'
import { CustomerSearch } from './Customers'
import { agendaFor } from './agenda'
import { AgendaList } from './AgendaList'
import { DayPicker } from './DayPicker'

type Props = {
  profile: () => void
  account: string
  client: Client
  offline: boolean
  initial?: Customer
  consumed: () => void
  hasDraft: boolean
  openBill: (draft: Awaited<ReturnType<typeof appointmentDraft>>) => void
}
export function Calendar({
  profile,
  account,
  client,
  offline,
  initial,
  consumed,
  hasDraft,
  openBill,
}: Props) {
  const [day, go] = useState(() => salonDay())
  const [tick, reload] = useState(0)
  const work = useWork()
  const statuses = syncStatus(work.state)
  function status(v: Visit) {
    const pending = statuses.get(v.id)
    return pending ? syncLabel[pending] : statusOf(v)
  }
  const data = scheduleFor(work.view, day)
  const services = work.view.catalog?.items.filter((i) => i.kind === 'service' && i.active) ?? []
  const [form, set] = useState<Booking>()
  const [name, label] = useState('')
  const [key, rekey] = useState(() => randomUUID())
  const [filter, filterBy] = useState('')
  const [selected, select] = useState('')
  const [read, setRead] = useState<{ day: string; state: 'loading' | 'ready' | 'failed' }>()
  const agenda = useMemo(() => agendaFor(data, filter), [data, filter])
  const wide = useTablet()
  const [error, report] = useState('')
  const [busy, lock] = useState(false)
  const refresh = () => reload((t) => t + 1)
  function update(next: Booking | undefined) {
    set(next)
    rekey(randomUUID())
    report('')
  }
  function start(c?: Customer) {
    select('')
    label(c?.name ?? '')
    update({
      customer_id: c?.id ?? '',
      day,
      start: '10:00',
      lines: [{ item_id: '', employee_id: agenda.person?.id ?? '' }],
    })
  }
  useEffect(() => {
    if (initial) {
      start(initial)
      consumed()
    }
  }, [initial])
  useEffect(() => {
    if (!offline) return watchCalendar(client, refresh)
  }, [client, offline])
  useEffect(() => {
    if (offline) return
    let active = true
    setRead({ day, state: 'loading' })
    void work.day(day).then((ok) => {
      if (active) setRead({ day, state: ok ? 'ready' : 'failed' })
    })
    return () => {
      active = false
    }
  }, [work, day, tick, offline])
  function navigate(d: string) {
    if (day === d) return
    select('')
    go(d)
    report('')
    if (form) update({ ...form, day: d })
  }
  async function run(task: () => Promise<void>) {
    if (busy) return
    lock(true)
    report('')
    try {
      await task()
      refresh()
    } catch (e) {
      report(visitError(e))
      refresh()
    } finally {
      lock(false)
    }
  }
  function transition(row: Visit, status: Visit['status']) {
    const apply = () =>
      void run(async () => {
        await work.submit({ op: 'status', key: randomUUID(), row, action: status })
      })
    if (status === 'cancelled' || status === 'no_show')
      Alert.alert(actionLabel[status] + '?', row.customer + ' · ' + visitLabel(row), [
        { text: 'Back', style: 'cancel' },
        { text: actionLabel[status], onPress: apply },
      ])
    else apply()
  }
  async function createBill(row: Visit) {
    const catalog = work.view.catalog
    const lines = row.lines.map((l) => {
      const item = catalog?.items.find(
        (i) => i.id === l.item_id && i.active && i.kind === 'service',
      )
      if (!item || !catalog?.providers.some((p) => p.id === l.employee_id))
        throw Error('Refresh the services and staff list before billing.')
      return { item, quantity: 1, provider: l.employee_id }
    })
    let bill_id = row.bill_id
    if (!bill_id) {
      const key = randomUUID()
      await work.submit({ op: 'status', key, row, action: 'create_bill' })
      bill_id = work.state.ids[localId(key)] ?? localId(key)
    }
    openBill({
      lines,
      customer: {
        name: row.customer,
        customer_id: row.customer_id,
        mobile_hint: row.mobile_hint,
        appointment_id: row.id,
        bill_id,
      },
    })
  }
  const disabled = busy
  const rows = agenda.visits
  const row =
    rows.find((v) => v.id === (work.state.ids[selected] ?? selected)) ??
    (wide ? rows[0] : undefined)
  const options = form ? bookingOptions(data, services, form) : null
  const saved = !!work.view.days[day]
  const loading = !offline && (read?.day !== day || read.state === 'loading')
  const failed = !offline && read?.day === day && read.state === 'failed'
  useEffect(() => {
    if (!form && (wide || !row)) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (busy) return true
      if (form) update(undefined)
      else select('')
      return true
    })
    return () => back.remove()
  }, [busy, form, row, wide])
  const prices = row?.lines.map((l) => services.find((i) => i.id === l.item_id)?.price_cents)
  const total =
    row?.total_cents ??
    (prices?.every((p) => p != null) ? prices.reduce<number>((a, b) => a + (b ?? 0), 0) : undefined)
  const notice = !!error && (
    <Text style={s.warning} accessibilityLiveRegion="polite">
      {error}
    </Text>
  )
  const today = salonDay()
  const dayTitle = day === today ? 'Today' : dateLabel(day, 'full').replace(/ \d{4}$/, '')
  function lineChange(index: number, fields: Partial<Booking['lines'][number]>) {
    if (form)
      update({
        ...form,
        lines: form.lines.map((l, i) => (i === index ? { ...l, ...fields } : l)),
      })
  }
  const detail = form ? (
    <View style={{ flexGrow: 1, gap: 14 }} pointerEvents={busy ? 'none' : 'auto'}>
      <Heading
        title={form.id ? 'Reschedule' : wide ? 'Appointment' : 'New appointment'}
        back={() => update(undefined)}
      />
      <Text style={s.label}>Customer</Text>
      {name ? (
        <View style={u.inline}>
          <Avatar name={name} />
          <Text style={[s.name, s.grow]}>{name}</Text>
          {!form.id && (
            <Action
              subtle
              title="Change"
              onPress={() => {
                label('')
                update({ ...form, customer_id: '' })
              }}
            />
          )}
        </View>
      ) : (
        <CustomerSearch
          client={client}
          onSelect={(c) => {
            label(c.name)
            update({ ...form, customer_id: c.id })
          }}
        />
      )}
      {form.lines.map((l, i) => (
        <View key={i} style={{ gap: 14 }}>
          <Select
            label={form.lines.length > 1 ? 'Service ' + (i + 1) : 'Service'}
            options={services.map((x) => ({
              id: x.id,
              name: x.name + ' · ' + x.duration_min + ' min',
            }))}
            value={l.item_id}
            change={(item_id) => lineChange(i, { item_id })}
          />
          <Select
            label="Stylist"
            options={data?.roster ?? []}
            value={l.employee_id}
            change={(employee_id) => lineChange(i, { employee_id })}
          />
          {form.lines.length > 1 && (
            <Action
              subtle
              title="Remove service"
              onPress={() => update({ ...form, lines: form.lines.filter((_, n) => n !== i) })}
            />
          )}
        </View>
      ))}
      <Action
        subtle
        title="+ Add service"
        onPress={() =>
          update({ ...form, lines: [...form.lines, { item_id: '', employee_id: '' }] })
        }
      />
      <Text style={s.label}>Date</Text>
      <DayPicker key={day} day={day} compact disabled={busy} navigate={navigate} />
      {day < today && <Text style={s.warning}>Choose today or a later date to book.</Text>}
      {offline && <Text style={s.meta}>Offline · Times will be confirmed after sync.</Text>}
      {loading && !saved && <Text style={s.meta}>Checking availability…</Text>}
      {failed && <Text style={s.warning}>Couldn’t refresh availability for this date.</Text>}
      <Text style={s.label}>Time · HH:MM</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Start time"
        value={form.start}
        maxLength={5}
        onChangeText={(start) => update({ ...form, start })}
      />
      {options && day >= today && (saved || offline) && (
        <>
          <Select
            label=""
            placeholder={options.slots.length ? 'Available times' : 'No times available'}
            options={options.slots.map((t) => ({ id: t, name: timeLabel(t) }))}
            value={form.start}
            change={(start) => update({ ...form, start })}
          />
          {options.available && options.end ? (
            <View style={u.notice}>
              <Text style={s.good}>
                {offline ? 'Tentative' : 'Available'} · {timeLabel(form.start)} –{' '}
                {timeLabel(options.end)}
              </Text>
            </View>
          ) : (
            <Text style={s.warning}>Choose an available time.</Text>
          )}
        </>
      )}
      {notice}
      <View style={u.bottom}>
        <Next
          title={busy ? 'Saving…' : form.id ? 'Save changes' : 'Save booking'}
          disabled={
            disabled ||
            !form.customer_id ||
            !options?.available ||
            day < today ||
            (!saved && !offline)
          }
          onPress={() =>
            run(async () => {
              await work.submit({ op: 'booking', key, form, name })
              update(undefined)
              filterBy('')
            })
          }
        />
      </View>
    </View>
  ) : row ? (
    <>
      <Heading title="Appointment" back={!wide ? () => select('') : undefined} />
      <View style={[u.inline, c.when]}>
        <CalendarDays size={20} color={colors.accent} />
        <View style={[s.grow, { gap: 4 }]}>
          <Text style={s.name}>{dateLabel(day, 'full')}</Text>
          <Text style={s.meta}>
            {timeLabel(localTime(row.starts_at))} – {timeLabel(localTime(row.ends_at))}
          </Text>
        </View>
      </View>
      <View style={u.inline}>
        <Avatar name={row.customer} index={rows.indexOf(row)} />
        <View style={s.grow}>
          <Text style={u.sub}>{row.customer}</Text>
          <Text style={s.meta}>{row.mobile_hint}</Text>
        </View>
      </View>
      <Status label={status(row)} />
      {statuses.has(row.id) && !row.outstanding && <Text style={s.meta}>{statusOf(row)}</Text>}
      {row.lines.map((l, i) => (
        <View key={i} style={[s.line, u.inline]}>
          <View style={s.symbol}>
            <Scissors size={20} color={colors.accent} />
          </View>
          <View style={s.grow}>
            <Text style={s.name}>{l.name}</Text>
            <Text style={s.meta}>
              {l.minutes} minutes · {l.performer}
            </Text>
          </View>
        </View>
      ))}
      {total != null && (
        <Metric
          label={
            statuses.has(row.id) && row.outstanding
              ? 'Saved bill'
              : row.receipt
                ? 'Paid · #FS-' + row.receipt
                : row.outstanding
                  ? 'Outstanding'
                  : 'Service price'
          }
          value={formatLkr(total)}
        />
      )}
      {notice}
      <View style={u.bottom}>
        {transitions[row.status]
          .filter((next) => next !== 'cancelled' && next !== 'no_show')
          .map((next) => (
            <Next
              key={next}
              title={actionLabel[next]}
              disabled={disabled}
              onPress={() => transition(row, next)}
            />
          ))}
        {row.status === 'booked' && (
          <Action
            title="Reschedule"
            disabled={disabled}
            subtle
            onPress={() => {
              label(row.customer)
              update(reschedule(row))
            }}
          />
        )}
        <View style={c.secondary}>
          {transitions[row.status]
            .filter((next) => next === 'cancelled' || next === 'no_show')
            .map((status) => (
              <Action
                key={status}
                title={actionLabel[status]}
                disabled={disabled}
                subtle
                onPress={() => transition(row, status)}
              />
            ))}
        </View>
        {row.status === 'completed' && !row.receipt && !row.outstanding && (
          <Next
            title={row.bill_id ? 'Open bill' : 'Create bill'}
            disabled={disabled}
            onPress={() => {
              if (hasDraft) {
                Alert.alert('Bill already open', 'Finish or clear the current bill first.')
                return
              }
              void run(() => createBill(row))
            }}
          />
        )}
      </View>
    </>
  ) : null
  return (
    <Panes
      screen={form ? 'booking' : row?.id}
      detail={detail}
      focus={!!form || !!row}
      keepListMounted
      stickyHeaderIndices={[0]}
    >
      <View style={c.header}>
        <View style={u.inline}>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[s.title, s.grow, c.title]}
          >
            {dayTitle}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New appointment"
            accessibilityState={{ disabled: busy || !!form }}
            disabled={busy || !!form}
            style={({ pressed }) => [c.book, (pressed || busy || !!form) && s.dim]}
            onPress={() => start()}
          >
            <Plus size={18} color={colors.ivory} />
            <Text style={s.action}>{wide ? 'New appointment' : 'Book'}</Text>
          </Pressable>
          {!wide && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="My profile and receipts"
              hitSlop={5}
              style={({ pressed }) => pressed && s.dim}
              onPress={profile}
            >
              <Avatar name={account} />
            </Pressable>
          )}
        </View>
      </View>
      <DayPicker key={day} day={day} disabled={busy} navigate={navigate} />
      {!detail && notice}
      <AgendaList
        agenda={agenda}
        roster={data.roster}
        filter={filter}
        filterBy={(id) => {
          filterBy(id)
          select('')
          report('')
        }}
        selected={wide && !form ? row?.id : undefined}
        status={status}
        open={(id) => {
          select(id)
          report('')
        }}
        disabled={busy || !!form}
        offline={offline}
        saved={saved}
        loading={loading}
        failed={failed}
        refresh={() => {
          report('')
          refresh()
        }}
      />
    </Panes>
  )
}

const c = StyleSheet.create({
  header: { backgroundColor: colors.ivory, paddingVertical: 7 },
  title: { fontSize: 28, letterSpacing: -0.9 },
  book: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 16,
    minHeight: 44,
    backgroundColor: colors.noir,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  when: { backgroundColor: colors.highlight, padding: 14, borderRadius: 14 },
  secondary: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-around', gap: 8 },
})
