import { test } from 'node:test'
import { mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
test('Render the BeautyLedger portal routes and operator workflows with React', () => {
  const fromAdmin = createRequire(resolve('apps/admin/package.json'))
  const windows = process.platform === 'win32'
  const bin =
    '@esbuild/' +
    process.platform +
    '-' +
    process.arch +
    (windows ? '/esbuild.exe' : '/bin/esbuild')
  const esbuild = createRequire(fromAdmin.resolve('vite')).resolve('esbuild')
  const compiled = resolve('.local/render.cjs')
  mkdirSync('.local', { recursive: true })
  execFileSync(
    createRequire(esbuild).resolve(bin),
    [
      'tests/render.tsx',
      '--bundle',
      '--jsx=automatic',
      '--platform=node',
      '--format=cjs',
      '--loader:.css=empty',
      '--define:import.meta.env.DEV=false',
      '--define:import.meta.env.VITE_ENVIRONMENT="local"',
      '--define:process.env.NODE_ENV="production"',
      '--alias:react=' + dirname(fromAdmin.resolve('react/package.json')),
      '--log-level=error',
      '--outfile=' + compiled,
    ],
    { stdio: 'inherit', windowsHide: true },
  )
  execFileSync(process.execPath, [compiled], {
    stdio: 'inherit',
    windowsHide: true,
    timeout: 15000,
  })
})
