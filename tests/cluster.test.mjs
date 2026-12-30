import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startPostgres } from '../tools/cluster.mjs'

const conflict = 'could not bind IPv4 address "127.0.0.1": Address already in use'

function startup(t, ...failures) {
  const data = mkdtempSync(join(tmpdir(), 'beautyos-startup-'))
  t.after(() => rmSync(data, { recursive: true, force: true }))
  const launch = t.mock.fn((port, fd) => {
    const failure = failures.shift()
    const child = Object.assign(new EventEmitter(), {
      pid: 1234,
      exitCode: failure ? 1 : null,
      signalCode: null,
    })
    if (failure) writeSync(fd, failure + '\n')
    else
      writeFileSync(
        join(data, 'postmaster.pid'),
        [child.pid, data, 123, port, '', '127.0.0.1', '', 'ready   '].join('\n'),
      )
    queueMicrotask(() => child.emit('spawn'))
    return child
  })
  return { launch, result: startPostgres(data, join(data, 'postgres.log'), launch) }
}

test('PostgreSQL retries a port collision and returns the successful listener', async (t) => {
  const { launch, result } = startup(t, conflict)
  const { child, port } = await result
  assert.equal(launch.mock.callCount(), 2)
  assert.equal(child, launch.mock.calls[1].result)
  assert.equal(port, launch.mock.calls[1].arguments[0])
  assert.ok(port > 0)
})

test('PostgreSQL stops retrying after three bind failures', async (t) => {
  const { launch, result } = startup(t, conflict, conflict, conflict)
  await assert.rejects(result, /could not bind IPv4 address/)
  assert.equal(launch.mock.callCount(), 3)
})

test('a previous bind failure cannot mask a different startup error', async (t) => {
  const { launch, result } = startup(t, conflict, 'FATAL: invalid configuration')
  await assert.rejects(result, (error) => {
    assert.match(error.message, /exited with 1/)
    assert.match(error.message, /FATAL: invalid configuration/)
    assert.doesNotMatch(error.message, /could not bind/)
    return true
  })
  assert.equal(launch.mock.callCount(), 2)
})
