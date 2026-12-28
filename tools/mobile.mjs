import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
const require = createRequire(import.meta.url)
const platform = process.argv[2] || 'all'
if (process.platform !== 'win32' || !process.env.BOS_WINDOWS_EXPORT) {
  execFileSync(
    process.execPath,
    [resolve('../../node_modules/expo/bin/cli'), 'export', '--platform', platform],
    { stdio: 'inherit' },
  )
} else {
  // Windows jobs that cannot create child pipes can use the same compiler directly.
  process.env.NODE_ENV = 'production'
  const { expoExport } = require('../node_modules/@expo/cli/build/src/export/index.js')
  await expoExport(['--no-bytecode', '--platform', platform, '--max-workers', '1'])
  const metadata = JSON.parse(readFileSync('dist/metadata.json', 'utf8'))
  for (const [name, entry] of Object.entries(metadata.fileMetadata)) {
    const file = join('dist', entry.bundle)
    const out = join('dist', name + '.hbc')
    execFileSync(
      resolve('../../node_modules/hermes-compiler/hermesc/win64-bin/hermesc.exe'),
      ['-emit-binary', '-O', '-w', '-out', out, file],
      { stdio: 'inherit', windowsHide: true },
    )
    console.log('Compiled', out, statSync(out).size)
  }
  process.exit(0)
}
