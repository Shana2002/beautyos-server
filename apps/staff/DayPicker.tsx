import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react-native'
import { dateLabel, salonDay, shiftDay } from '@beautyos/shared'
import { calendarDates, monthStart } from './agenda'
import { s } from './Controls'
import { colors } from './theme'

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function DayPicker({
  day,
  disabled,
  navigate,
  compact = false,
}: {
  day: string
  disabled: boolean
  navigate: (day: string) => void
  compact?: boolean
}) {
  const [month, browse] = useState<string>()
  const [width, measure] = useState(0)
  const { fontScale } = useWindowDimensions()
  const today = salonDay()
  const showToday =
    (!compact || !!month) && (day !== today || (!!month && month !== monthStart(today)))
  const shortMonth = width > 0 && (width - 130) / fontScale < (showToday ? 205 : 148)
  const dates = useMemo(() => calendarDates(day, month), [day, month])
  const heading = useMemo(
    () =>
      new Date((month ?? day) + 'T12:00:00Z').toLocaleDateString('en-GB', {
        month: shortMonth ? 'short' : 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }),
    [day, month, shortMonth],
  )
  const unit = month ? 'month' : compact ? 'day' : 'week'
  const Toggle = month ? ChevronUp : ChevronDown
  function choose(next: string) {
    browse(undefined)
    navigate(next)
  }
  function move(direction: number) {
    if (month) browse(monthStart(month, direction))
    else navigate(shiftDay(day, direction * (compact ? 1 : 7)))
  }
  return (
    <View style={p.picker} onLayout={(e) => measure(e.nativeEvent.layout.width)}>
      <View style={p.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !!month, disabled }}
          accessibilityHint={month ? 'Close month view' : 'Choose a date from the full month'}
          disabled={disabled}
          onPress={() => browse(month ? undefined : monthStart(day))}
          style={({ pressed }) => [p.heading, pressed && s.dim]}
        >
          <Text style={p.month} numberOfLines={1} adjustsFontSizeToFit>
            {compact && !month ? dateLabel(day, 'full') : heading}
          </Text>
          <Toggle size={17} color={colors.gold} />
        </Pressable>
        {showToday && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go to today"
            disabled={disabled}
            onPress={() => choose(today)}
            style={({ pressed }) => [p.control, pressed && s.dim]}
          >
            <Text style={p.today}>Today</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'Previous ' + unit}
          disabled={disabled}
          onPress={() => move(-1)}
          style={({ pressed }) => [p.control, pressed && s.dim]}
        >
          <ChevronLeft color={colors.ivory} size={21} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'Next ' + unit}
          disabled={disabled}
          onPress={() => move(1)}
          style={({ pressed }) => [p.control, pressed && s.dim]}
        >
          <ChevronRight color={colors.ivory} size={21} />
        </Pressable>
      </View>
      {(!compact || !!month) && (
        <>
          <View style={p.weekdays}>
            {weekdays.map((name) => (
              <Text key={name} accessible={false} maxFontSizeMultiplier={1.2} style={p.weekday}>
                {name}
              </Text>
            ))}
          </View>
          {Array.from({ length: dates.length / 7 }, (_, week) => (
            <View key={week} style={p.week}>
              {dates.slice(week * 7, week * 7 + 7).map((date) => {
                const active = day === date
                const outside = month && date.slice(0, 7) !== month.slice(0, 7)
                return (
                  <Pressable
                    key={date}
                    accessibilityRole="button"
                    accessibilityLabel={(date === today ? 'Today, ' : '') + dateLabel(date, 'full')}
                    accessibilityState={{ selected: active, disabled }}
                    disabled={disabled}
                    onPress={() => choose(date)}
                    style={({ pressed }) => [p.cell, pressed && s.dim]}
                  >
                    <View style={[p.circle, date === today && p.current, active && p.selected]}>
                      <Text
                        maxFontSizeMultiplier={1.25}
                        style={[p.number, !!outside && p.outside, active && p.chosen]}
                      >
                        {Number(date.slice(-2))}
                      </Text>
                    </View>
                  </Pressable>
                )
              })}
            </View>
          ))}
        </>
      )}
    </View>
  )
}

const p = StyleSheet.create({
  picker: { backgroundColor: colors.noir, borderRadius: 20, padding: 8 },
  bar: { flexDirection: 'row', alignItems: 'center' },
  heading: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    minHeight: 44,
    paddingLeft: 10,
  },
  month: {
    fontFamily: 'Inter',
    fontWeight: '600',
    fontSize: 17,
    flexShrink: 1,
    color: colors.ivory,
  },
  control: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  today: { ...s.accent, color: '#eac99e', paddingHorizontal: 4 },
  week: { flexDirection: 'row' },
  weekdays: { flexDirection: 'row', paddingTop: 6, paddingBottom: 2 },
  weekday: { ...s.meta, color: colors.outline, flex: 1, fontSize: 12, textAlign: 'center' },
  cell: { flex: 1, minHeight: 46, justifyContent: 'center', alignItems: 'center' },
  circle: {
    width: 36,
    maxWidth: '96%',
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  current: { borderWidth: 1, borderColor: colors.gold },
  selected: { backgroundColor: colors.gold, borderColor: colors.gold },
  number: { ...s.name, color: colors.ivory, fontSize: 16 },
  outside: { color: colors.taupe },
  chosen: { color: colors.noir },
})
