import assert from 'node:assert/strict'
import test from 'node:test'
import { agendaFor, calendarDates, monthStart } from '../apps/staff/agenda.ts'

test('the calendar week runs Monday to Sunday across the new year', () => {
  const week = calendarDates('2027-01-03')
  assert.equal(week.length, 7)
  assert.equal(week[0], '2026-12-28')
  assert.equal(week[6], '2027-01-03')
  assert.deepEqual(calendarDates('2026-12-28'), week)
  assert.equal(calendarDates('2027-01-04')[0], '2027-01-04')
})

test('month navigation displays complete weeks and never skips February from January 31', () => {
  const feb = monthStart('2028-01-31', 1)
  assert.equal(feb, '2028-02-01')
  const dates = calendarDates('2028-01-31', feb)
  assert.equal(dates[0], '2028-01-31')
  assert.equal(dates[29], '2028-02-29')
  assert.equal(dates.at(-1), '2028-03-05')
  assert.equal(monthStart('2027-01-01', -1), '2026-12-01')
  assert.equal(calendarDates('2026-12-30', '2027-02-01').length, 28)
  assert.equal(calendarDates('2026-12-30', '2027-05-01').length, 42)
})

test('the agenda interleaves time off and visits without counting blocks as appointments', () => {
  const schedule = {
    roster: [
      { id: 'a', name: 'Alex' },
      { id: 'b', name: 'Sam' },
    ],
    visits: [
      { id: 'late', starts_at: '2026-12-30T12:00:00+05:30', lines: [{ employee_id: 'b' }] },
      {
        id: 'early',
        starts_at: '2026-12-30T09:00:00+05:30',
        lines: [{ employee_id: 'b' }, { employee_id: 'a' }],
      },
    ],
    blocks: [
      { employee_id: 'b', employee: 'Alex', start: '2026-12-30T05:00:00Z' },
      { employee: 'Alex', start: '2026-12-30T11:30:00+05:30' },
    ],
  }
  const all = agendaFor(schedule, '')
  assert.deepEqual(
    all.visits.map((v) => v.id),
    ['early', 'late'],
  )
  assert.deepEqual(
    all.entries.map((e) => e.visit?.id ?? e.block.start),
    ['early', '2026-12-30T05:00:00Z', '2026-12-30T11:30:00+05:30', 'late'],
  )
  const filtered = agendaFor(schedule, 'a')
  assert.equal(filtered.person.name, 'Alex')
  assert.deepEqual(filtered.visits, [schedule.visits[1]])
  assert.equal(filtered.entries.length, 2)
  assert.equal(filtered.entries[1].block, schedule.blocks[1])
  assert.equal(agendaFor(schedule, 'absent').entries.length, 0)
})
