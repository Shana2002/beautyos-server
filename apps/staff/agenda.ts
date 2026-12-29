import { shiftDay, type Schedule } from '@beautyos/shared'

// Calendar dates are salon days. Use UTC for arithmetic so the device zone cannot move a date.
function monday(day: string) {
  const weekday = new Date(day + 'T12:00:00Z').getUTCDay()
  return shiftDay(day, -((weekday + 6) % 7))
}

export function monthStart(day: string, offset = 0) {
  const first = new Date(day.slice(0, 7) + '-01T12:00:00Z')
  first.setUTCMonth(first.getUTCMonth() + offset)
  return first.toISOString().slice(0, 10)
}

export function calendarDates(day: string, month?: string) {
  const start = monday(month ? monthStart(month) : day)
  const next = month && monthStart(month, 1)
  const dates: string[] = []
  do {
    dates.push(shiftDay(start, dates.length))
  } while (dates.length % 7 !== 0 || (next && shiftDay(start, dates.length) < next))
  return dates
}

export function agendaFor(schedule: Schedule, stylist: string) {
  const person = schedule.roster.find((p) => p.id === stylist)
  const matching = schedule.visits.filter(
    (v) => !stylist || v.lines.some((line) => line.employee_id === stylist),
  )
  const blocks = schedule.blocks.filter(
    (b) => !stylist || (b.employee_id ? b.employee_id === stylist : b.employee === person?.name),
  )
  const entries = [
    ...matching.map((visit) => ({ start: visit.starts_at, visit })),
    ...blocks.map((block) => ({ start: block.start, block })),
  ].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  // The tablet opens the first visible visit, even if a block starts before it.
  const visits = entries.flatMap((entry) => ('visit' in entry ? [entry.visit] : []))
  return { entries, visits, person }
}
