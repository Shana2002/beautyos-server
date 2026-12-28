import { spawn, execFileSync } from 'node:child_process'
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  mkdtempSync,
  chmodSync,
  openSync,
  closeSync,
} from 'node:fs'
import { randomInt, randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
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
export function localCluster(test = true) {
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
  const port = randomInt(49000, 62000)
  const cfg = {
    root,
    env: 'local',
    host: '127.0.0.1',
    port,
    webPort: '5173',
    base: 'localhost',
    sha: 'local',
    readSecret,
    disposable: test,
  }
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
  const fd = openSync(join(root, 'postgres.log'), 'a')
  const child = spawn(
    bin('postgres'),
    [
      '-D',
      data,
      '-p',
      String(port),
      '-h',
      '127.0.0.1',
      ...(test ? ['-F'] : []),
      ...(process.platform === 'win32' ? [] : ['-k', '']),
    ],
    { stdio: ['ignore', fd, fd], windowsHide: true },
  )
  closeSync(fd)
  for (let i = 0; i < 300; i++) {
    const pid = join(data, 'postmaster.pid')
    if (existsSync(pid) && readFileSync(pid, 'utf8').includes('ready')) break
    if (i === 299) throw Error('Startup failed. See ' + root + '/postgres.log')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
  }
  return {
    cfg,
    stop() {
      if (process.platform === 'win32' && test) {
        child.kill('SIGTERM')
        return
      }
      run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop'])
    },
  }
}
