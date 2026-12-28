import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatLkr,
  profile,
  readAccess,
  signIn,
  timeLabel,
  connect,
} from '../packages/shared/src/index.ts'


const id = '00000000-0000-4000-8000-000000000002'
const employee = {
  role: 'staff',
  name: 'Anu',
  job: 'Stylist',
  start: '10:00',
  end: '19:00',
  email: 'anu@example.test',
  active: true,
}

test('LKR uses integer cents and time labels distinguish noon from midnight', () => {
  assert.equal(formatLkr(390000), 'LKR 3,900')
  assert.equal(formatLkr(35), 'LKR 0.35')
  assert.throws(() => formatLkr(1.3))
  assert.equal(timeLabel('00:30'), '12:30 AM')
  assert.equal(timeLabel('12:00'), '12:00 PM')
})
test('profile separates scheduling from access', () => {
  assert(profile.safeParse(employee).success)
  assert(profile.safeParse({ ...employee, email: null, role: 'none' }).success)
  for (const changes of [
    { name: ' ' },
    { start: '24:00' },
    { end: '09:00' },
    { role: 'none' },
    { email: null },
    { role: 'owner' },
  ])
    assert(!profile.safeParse({ ...employee, ...changes }).success)
})
test('sign-in uses the live role and handles MFA and deactivation', async () => {
  let response = { ...employee, id }
  const client = {
    auth: {
      signInWithPassword: async ({ email }) => {
        assert.equal(email, employee.email)
        return { error: null }
      },
    },
    rpc: async (name) => {
      assert.equal(name, 'my_access')
      return { data: response }
    },
  }
  assert.equal((await signIn(client, ' ANU@example.test ', 'example')).role, 'staff')
  response = { role: 'mfa' }
  assert.deepEqual(await readAccess(client), response)
  response = null
  await assert.rejects(readAccess(client))
  assert.throws(() => connect({ apiOrigin: 'http://localhost', environment: 'production' }))
  assert.throws(() =>
    connect({
      apiOrigin: 'https://example.test',

      environment: 'development',
    }),
  )
})
