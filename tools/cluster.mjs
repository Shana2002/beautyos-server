import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  mkdtempSync,
  chmodSync,
  openSync,
  closeSync,
  fstatSync,
  readSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const host = '127.0.0.1'

export const bin = (name) =>
  join(
    process.env.PG_BIN ||
      (process.platform === 'win32'
        ? existsSync('.local/pg18/bin/postgres.exe')
          ? resolve('.local/pg18/bin')
          : 'C:/Program Files/PostgreSQL/18/bin'
        : ''),
    name + (process.platform === 'win32' ? '.exe' : ''),
  )

async function availablePort() {
  const probe = createServer((socket) => socket.destroy())
  probe.listen(0, host)
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise((resolve) => probe.close(resolve))
  return port
}

function ready(pidFile, child, port) {
  try {
    const lines = readFileSync(pidFile, 'utf8').split(/\r?\n/)
    return (
      lines[0] === String(child.pid) && lines[3] === String(port) && lines[7]?.trim() === 'ready'
    )
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return false
  }
}

export async function startPostgres(data, log, launch) {
  const pidFile = join(data, 'postmaster.pid')
  for (let attempt = 1; ; attempt++) {
    const port = await availablePort()
    const fd = openSync(log, 'a+')
    let child
    try {
      const start = fstatSync(fd).size
      child = launch(port, fd)
      await once(child, 'spawn')
      for (let i = 0; i < 300; i++) {
        if (child.exitCode !== null || child.signalCode !== null) break
        if (ready(pidFile, child, port)) return { child, port }
        await delay(100)
      }

      // Only inspect this attempt, even when the development log already exists.
      const tail = Buffer.alloc(2048)
      const offset = Math.max(start, fstatSync(fd).size - tail.length)
      const size = readSync(fd, tail, 0, tail.length, offset)
      const detail = tail.toString('utf8', 0, size).trim()
      const exit = child.exitCode ?? child.signalCode
      // Another process can claim the port between the probe closing and PostgreSQL binding.
      if (exit !== null && attempt < 3 && /could not bind IPv4 address/.test(detail)) continue
      const reason = exit === null ? 'timed out' : 'exited with ' + exit
      throw Error(`PostgreSQL startup ${reason} on ${host}:${port}. See ${log}\n${detail}`)
    } catch (error) {
      if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill()
      throw error
    } finally {
      closeSync(fd)
    }
  }
}

export async function localCluster(test = true) {
  mkdirSync('.local', { recursive: true })
  const root = test ? mkdtempSync(resolve('.local/test-')) : resolve('.local/dev')
  const data = join(root, 'data'),
    keys = join(root, 'keys')
  mkdirSync(keys, { recursive: true, mode: 0o700 })
  for (const file of ['postgres', 'runtime-1', 'backup'])
    if (!existsSync(join(keys, file)))
      writeFileSync(join(keys, file), randomBytes(32).toString('base64url') + '\n', {
        mode: 0o600,
        flag: 'wx',
      })
  const readSecret = (k) => readFileSync(join(keys, k), 'utf8').trim()
  function run(name, args) {
    const fd = openSync(join(root, 'server.log'), 'a')
    try {
      execFileSync(bin(name), args, {
        stdio: ['ignore', fd, fd],
        windowsHide: true,
        timeout: 60000,
      })
    } catch (e) {
      console.error(readFileSync(join(root, 'server.log'), 'utf8').slice(-900))
      throw e
    } finally {
      closeSync(fd)
    }
  }
  if (!existsSync(join(data, 'PG_VERSION'))) {
    run('initdb', [
      '-D',
      data,
      '-U',
      'postgres',
      '-E',
      'UTF8',
      '--locale=C',
      '-A',
      'scram-sha-256',
      '--pwfile=' + join(keys, 'postgres'),
      ...(test ? ['--no-sync'] : []),
    ])
    if (process.platform !== 'win32') chmodSync(data, 0o700)
  }
  const { child, port } = await startPostgres(data, join(root, 'postgres.log'), (port, fd) =>
    spawn(
      bin('postgres'),
      [
        '-D',
        data,
        '-p',
        String(port),
        '-h',
        host,
        ...(test ? ['-F'] : []),
        ...(process.platform === 'win32' ? [] : ['-k', '']),
      ],
      { stdio: ['ignore', fd, fd], windowsHide: true },
    ),
  )
  return {
    cfg: {
      root,
      env: 'local',
      host,
      port,
      webPort: '5173',
      base: 'localhost',
      sha: 'local',
      readSecret,
      disposable: test,
    },
    stop() {
      if (process.platform === 'win32' && test) {
        child.kill('SIGTERM')
        return
      }
      run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop'])
    },
  }
}
