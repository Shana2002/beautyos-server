import { build } from 'vite'
import { execFileSync } from 'node:child_process'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolve, join } from 'node:path'
export async function bundle() {
  const root = fileURLToPath(new URL('../apps/admin/', import.meta.url))
  try {
    await build({ root })
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error
    // Some restricted Windows sessions allow the compiler but deny child-process pipes.
    const exe = resolve(root, '../../node_modules/@esbuild/win32-' + process.arch + '/esbuild.exe')
    cpSync(join(root, 'public'), join(root, 'dist'), { recursive: true })
    execFileSync(
      exe,
      [
        'src/main.tsx',
        '--bundle',
        '--format=esm',
        '--alias:react=' +
          dirname(createRequire(join(root, 'package.json')).resolve('react/package.json')),
        '--outdir=dist',
        '--loader:.ttf=file',
        '--loader:.otf=file',
        '--loader:.woff2=file',
        '--jsx=automatic',
        '--define:import.meta.env.DEV=false',
        '--define:import.meta.env.VITE_ENVIRONMENT=' +
          JSON.stringify(process.env.VITE_ENVIRONMENT || 'local'),
        '--define:process.env.NODE_ENV="production"',
        '--minify',
      ],
      { cwd: root, stdio: 'inherit', windowsHide: true },
    )
    writeFileSync(
      join(root, 'dist/index.html'),
      readFileSync(join(root, 'index.html'), 'utf8')
        .replace('/src/main.tsx', '/main.js')
        .replace('</head>', '<link rel="stylesheet" href="/main.css"/></head>'),
    )
  }
}
if (import.meta.main) await bundle()
