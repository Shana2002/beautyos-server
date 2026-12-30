import { renderToStaticMarkup } from 'react-dom/server'
import assert from 'node:assert/strict'
globalThis.location = new URL('http://admin.localhost:5173')
const { Workspace } = require('../apps/admin/src/Workspace')
const { ShopContext } = require('../apps/admin/src/shop')
const { Operator } = require('../apps/admin/src/Operator')
const { ShopDirectory } = require('../apps/admin/src/ShopDirectory')
const { AddShop, SetupQueue, Releases } = require('../apps/admin/src/OperatorWorkflows')
const { DatabaseMigrations } = require('../apps/admin/src/DatabaseMigrations')
const s = {
  displayName: 'Flash Studio',
  branding: { logoUrl: null, accentColor: '#765432', receiptFooter: '' },
  status: 'active',
  version: 1,
  shopId: 'shop_fixture',
  installationId: 'a'.repeat(24),
  host: 'flash.localhost',
  slug: 'flash',
}
const data = {
  base: 'localhost',
  environment: 'local',
  shops: [s],
  jobs: [
    {
      id: '1',
      name: s.displayName,
      host: s.host,
      shopId: s.shopId,
      action: 'create',
      step: 'complete',
      done: ['roles', 'database', 'schema', 'storage', 'welcome', 'invitation'],
    },
  ],
  releases: [
    {
      id: '1',
      attemptAt: new Date(0).toISOString(),
      commit: '1'.repeat(40),
      phase: 'complete',
      changes: { web: true, mobile: false },
      targets: {
        shop_fixture: {
          status: 'passed',
          current: '20261228000002',
          history: ['20261228000002'],
          pending: [],
        },
      },
      web: { verified: true },
    },
  ],
}
for (const [Page, heading] of [
  [Operator, 'Operator sign in'],
  [ShopDirectory, 'Flash Studio'],
  [AddShop, 'Create new on this server'],
  [SetupQueue, 'View shop'],
  [DatabaseMigrations, 'Shop databases'],
  [Releases, 'Verified'],
]) {
  assert.ok(renderToStaticMarkup(<Page data={data} />).includes(heading), heading)
}
for (const page of [
  'Overview',
  'Appointments',
  'Customers',
  'Catalog',
  'Employees',
  'Bills & payments',
  'Expenses',
  'Cash & bank',
  'Reports',
]) {
  const markup = renderToStaticMarkup(
    <ShopContext.Provider value={s}>
      <Workspace initialSection={page} me={{ name: 'Studio owner' }} client={{}} />
    </ShopContext.Provider>,
  )
  assert.match(markup, /aria-current="page"/)
  assert.ok(
    markup.match(/aria-current="page".*?<\/button>/)?.[0].includes(page.replace('&', '&amp;')),
    page,
  )
  assert.ok(markup.includes('Flash Studio') && /<main tabindex="-1">/i.test(markup), page)
}
