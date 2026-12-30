import { join, resolve, sep, extname } from 'node:path'
import { readFile } from 'node:fs/promises'
import { requireThat } from '../packages/db/runtime.mjs'
export function staticWeb(app, cfg) {
  const root = resolve('apps/admin/dist')
  const types = {
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.html': 'text/html',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.otf': 'font/otf',
    '.ttf': 'font/ttf',
    '.woff2': 'font/woff2',
  }
  app.get('/*', async (req, reply) => {
    const path = req.params['*']
    if (req.hostname !== 'admin.' + cfg.base) {
      const r = await app.lookupHost(req.hostname)
      requireThat(
        r &&
          (r.status === 'active' ||
            (r.status === 'incomplete' &&
              (path === 'welcome' || /\.(css|js|otf|ttf|woff2|png|svg)$/.test(path)))),
        404,
      )
    }
    requireThat(!path.startsWith('api/') && /^[a-zA-Z0-9._/-]*$/.test(path), 404)
    const file = resolve(root, path === '' || path === 'welcome' ? 'index.html' : path)
    requireThat(file.startsWith(root + sep) && types[extname(file)], 404)
    reply.type(types[extname(file)])
    return readFile(file)
  })
  return app
}
