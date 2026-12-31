import { join, resolve, sep, extname } from 'node:path'
import { readFile } from 'node:fs/promises'
import { requireThat } from '../packages/db/runtime.mjs'
import { operatorPaths, salonPaths, staffPaths } from '../packages/shared/src/webRoutes.ts'
export function staticWeb(app, cfg) {
  const root = resolve('apps/admin/dist')
  const operator = new Set(Object.values(operatorPaths))
  const salon = new Set([...Object.values(salonPaths), ...Object.values(staffPaths)])
  const types = {
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.html': 'text/html',
    '.svg': 'image/svg+xml',
    '.webmanifest': 'application/manifest+json',
    '.png': 'image/png',
    '.otf': 'font/otf',
    '.ttf': 'font/ttf',
    '.woff2': 'font/woff2',
  }
  app.get('/*', async (req, reply) => {
    const path = req.params['*']
    const admin = req.hostname === 'admin.' + cfg.base
    if (!admin) {
      const r = await app.lookupHost(req.hostname)
      requireThat(
        r &&
          (r.status === 'active' ||
            (r.status === 'incomplete' &&
              (path === 'welcome' || /\.(css|js|otf|ttf|woff2|png|svg|webmanifest)$/.test(path)))),
        404,
      )
    }
    requireThat(!path.startsWith('api/') && /^[a-zA-Z0-9._/-]*$/.test(path), 404)
    const destination = (admin ? operator : salon).has('/' + path)
    if (destination) {
      const dest = req.headers['sec-fetch-dest']
      const accept = req.headers.accept
      requireThat(
        (!dest || dest === 'document') &&
          (!accept || accept.includes('text/html') || accept.includes('*/*')),
        404,
      )
    }
    const file = resolve(
      root,
      path === '' || path === 'welcome' || destination ? 'index.html' : path,
    )
    requireThat(file.startsWith(root + sep) && types[extname(file)], 404)
    reply.type(types[extname(file)])
    return readFile(file)
  })
  return app
}
