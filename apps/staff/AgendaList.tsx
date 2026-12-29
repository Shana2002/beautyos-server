import { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Coffee,
  RefreshCw,
  UserRound,
} from 'lucide-react-native'
import { localTime, timeLabel, type Schedule, type Visit } from '@beautyos/shared'
import type { agendaFor } from './agenda'
import { Action, s } from './Controls'
import { Status, u } from './Layout'
import { colors } from './theme'

type Props = {
  agenda: ReturnType<typeof agendaFor>
  roster: Schedule['roster']
  filter: string
  filterBy: (id: string) => void
  selected?: string
  status: (visit: Visit) => string
  open: (id: string) => void
  disabled: boolean
  offline: boolean
  saved: boolean
  loading: boolean
  failed: boolean
  refresh: () => void
}

export function AgendaList({
  agenda,
  roster,
  filter,
  filterBy,
  selected,
  status,
  open,
  disabled,
  offline,
  saved,
  loading,
  failed,
  refresh,
}: Props) {
  const [filtering, toggle] = useState(false)
  const { entries, visits, person } = agenda
  const stylist = filter ? (person?.name ?? 'Selected stylist') : 'All stylists'
  const empty = offline
    ? 'No saved appointments'
    : filter
      ? 'No appointments for this stylist'
      : 'No appointments for this date'
  return (
    <>
      <View style={a.toolbar}>
        <View style={a.title}>
          <Text accessibilityRole="header" style={u.sub}>
            Appointments
          </Text>
          {saved && <Text style={a.count}>{visits.length}</Text>}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'Filter by stylist, ' + stylist}
          accessibilityState={{ expanded: filtering, disabled }}
          disabled={disabled}
          onPress={() => toggle(!filtering)}
          style={({ pressed }) => [a.filter, !!filter && a.active, pressed && s.dim]}
        >
          <UserRound size={16} color={colors.accent} />
          <Text style={[s.accent, { flexShrink: 1 }]} numberOfLines={1}>
            {stylist}
          </Text>
          <ChevronDown size={16} color={colors.accent} />
        </Pressable>
      </View>
      {filtering && !disabled && (
        <View style={u.list}>
          {[{ id: '', name: 'All stylists' }, ...roster].map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === p.id }}
              style={({ pressed }) => [s.heading, pressed && s.dim]}
              onPress={() => {
                filterBy(p.id)
                toggle(false)
              }}
            >
              <Text style={[s.grow, filter === p.id ? s.accent : s.name]}>{p.name}</Text>
              {filter === p.id && <Check size={18} color={colors.accent} />}
            </Pressable>
          ))}
        </View>
      )}
      {offline && saved && (
        <Text style={s.meta}>Saved calendar. Times are confirmed after sync.</Text>
      )}
      {failed && saved && (
        <Text style={s.warning}>Couldn’t refresh. Showing the saved schedule.</Text>
      )}
      {!saved || !entries.length ? (
        <View style={[s.sheet, a.empty]}>
          {!saved && loading ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <View style={a.symbol}>
              <CalendarDays size={25} color={colors.accent} />
            </View>
          )}
          <Text style={[s.name, a.center]} accessibilityLiveRegion="polite">
            {saved
              ? empty
              : offline
                ? 'Schedule not saved for this date'
                : loading
                  ? 'Loading appointments…'
                  : 'Schedule unavailable'}
          </Text>
          {offline && !saved && (
            <Text style={[s.meta, a.center]}>
              Reconnect to see appointments. New bookings use the last downloaded staff hours and
              are tentative until synced.
            </Text>
          )}
          {!!filter && saved && (
            <Action
              title="Show all stylists"
              subtle
              disabled={disabled}
              onPress={() => filterBy('')}
            />
          )}
        </View>
      ) : (
        <View>
          {entries.map((entry, index) => {
            const start = timeLabel(localTime(entry.start))
            const [time, period] = start.split(' ')
            return (
              <View key={'visit' in entry ? entry.visit.id : entry.block.id} style={a.entry}>
                <View style={a.time}>
                  <Text style={a.hour} numberOfLines={1} adjustsFontSizeToFit>
                    {time}
                  </Text>
                  <Text style={a.period}>{period}</Text>
                  {index < entries.length - 1 && <View style={a.rule} />}
                </View>
                {'visit' in entry ? (
                  <VisitCard
                    visit={entry.visit}
                    start={start}
                    label={status(entry.visit)}
                    active={selected === entry.visit.id}
                    disabled={disabled}
                    open={open}
                  />
                ) : (
                  <View style={[a.visit, a.block]}>
                    <View style={a.duration}>
                      <Coffee size={16} color={colors.accent} />
                      <Text style={[s.label, s.grow]}>
                        {entry.block.employee} ·{' '}
                        {entry.block.kind === 'leave' ? 'Leave' : 'Blocked'}
                      </Text>
                    </View>
                    <Text style={s.meta}>Until {timeLabel(localTime(entry.block.end))}</Text>
                  </View>
                )}
              </View>
            )
          })}
        </View>
      )}
      {!offline && (saved || !loading) && (
        <Pressable
          accessibilityRole="button"
          disabled={disabled || loading}
          accessibilityState={{ disabled: disabled || loading, busy: loading }}
          onPress={refresh}
          style={({ pressed }) => [a.refresh, pressed && s.dim]}
        >
          {loading ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <RefreshCw size={16} color={colors.accent} />
          )}
          <Text style={s.accent}>{loading ? 'Refreshing…' : failed ? 'Retry' : 'Refresh'}</Text>
        </Pressable>
      )}
    </>
  )
}

function VisitCard({
  visit,
  start,
  label,
  active,
  disabled,
  open,
}: Pick<Props, 'disabled' | 'open'> & {
  visit: Visit
  start: string
  label: string
  active: boolean
}) {
  const duration = visit.lines.reduce((sum, line) => sum + line.minutes, 0)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        start,
        visit.customer,
        ...visit.lines.map((l) => l.name + ' with ' + l.performer),
        duration + ' minutes',
        label,
      ].join(', ')}
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={() => open(visit.id)}
      style={({ pressed }) => [a.visit, active && a.active, pressed && s.dim]}
    >
      <View style={u.inline}>
        <Text style={[s.name, s.grow]}>{visit.customer}</Text>
        <ChevronRight size={17} color={colors.muted} />
      </View>
      {visit.lines.map((line, i) => (
        <Text key={i} style={s.meta}>
          {line.name} · {line.performer}
        </Text>
      ))}
      <View style={a.meta}>
        <Status label={label} />
        <View style={a.duration}>
          <Clock3 size={14} color={colors.muted} />
          <Text style={s.meta}>{duration} min</Text>
        </View>
      </View>
    </Pressable>
  )
}

const a = StyleSheet.create({
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  count: {
    ...s.accent,
    backgroundColor: colors.highlight,
    borderRadius: 12,
    overflow: 'hidden',
    textAlign: 'center',
    minWidth: 24,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  filter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'white',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 44,
    paddingHorizontal: 12,
    maxWidth: '100%',
  },
  empty: { alignItems: 'center', paddingVertical: 32 },
  symbol: { backgroundColor: colors.highlight, borderRadius: 18, padding: 14 },
  center: { textAlign: 'center' },
  entry: { flexDirection: 'row', gap: 12 },
  time: { alignItems: 'center', width: 56, paddingTop: 10, gap: 2 },
  hour: { ...s.money, fontSize: 16 },
  period: { ...s.meta, fontSize: 12 },
  rule: { width: 1, flex: 1, marginTop: 5, backgroundColor: colors.outline },
  visit: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#fff',
    borderRadius: 17,
    gap: 6,
    padding: 14,
    marginBottom: 12,
  },
  active: { backgroundColor: colors.highlight, borderColor: colors.gold },
  block: { backgroundColor: '#f1ece5', borderStyle: 'dashed', borderColor: colors.outline },
  meta: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 3,
  },
  duration: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  refresh: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
})
