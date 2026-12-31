import { renderToStaticMarkup } from 'react-dom/server'
import { createMemoryRouter, RouterProvider } from 'react-router'
import {
  matchesDestination,
  operatorPaths,
  readTarget,
  salonPaths,
  staffPaths,
  salonURL,
  webRoutes,
} from '../apps/admin/src/navigation'
import assert from 'node:assert/strict'
globalThis.location = new URL('http://admin.localhost:5173')
assert.equal(
  salonURL('Reports', readTarget('Reports', '?day=2024-02-29&period=monthly&topic=Sales&extra=x')),
  '/reports?day=2024-02-29&period=monthly&topic=Sales',
)
for (const query of [
  '?day=2025-02-29',
  '?day=9999-12-31',
  '?day=2025-01-01T00:00',
  '?period=weekly&topic=unknown',
  '?record=10000000-0000-4000-a000-000000000000',
])
  assert.equal(salonURL('Reports', readTarget('Reports', query)), '/reports')
assert.deepEqual(readTarget('Bills & payments', '?record=bad&day=2024-01-01'), {})
const report = new URL('/reports?topic=Sales&period=monthly#details', location.origin)
assert(matchesDestination(report, '/reports?period=monthly&topic=Sales'))
report.searchParams.append('topic', 'Sales')
assert(!matchesDestination(report, '/reports?period=monthly&topic=Sales'))
assert(matchesDestination(new URL('/staff/bill#items', location.origin), '/staff/bill'))
assert(!matchesDestination(new URL('/staff/bill#token=invalid', location.origin), '/staff/bill'))
const { Workspace } = require('../apps/admin/src/Workspace')
const { default: StaffWorkspace } = require('../apps/admin/src/StaffWorkspace')
const { ShopContext } = require('../apps/admin/src/shop')
const { Operator } = require('../apps/admin/src/Operator')
const { ShopDirectory } = require('../apps/admin/src/ShopDirectory')
const { AddShop, SetupQueue, Releases } = require('../apps/admin/src/OperatorWorkflows')
const { DatabaseMigrations } = require('../apps/admin/src/DatabaseMigrations')
const api = { demo: false }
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
function render(element, path = '/', paths = operatorPaths) {
  const router = createMemoryRouter(webRoutes(paths, element), { initialEntries: [path] })
  try {
    return renderToStaticMarkup(<RouterProvider router={router} />)
  } finally {
    router.dispose()
  }
}
for (const [Page, heading] of [
  [Operator, 'Operator sign in'],
  [ShopDirectory, 'Flash Studio'],
  [AddShop, 'Create new on this server'],
  [SetupQueue, 'View shop'],
  [DatabaseMigrations, 'Shop databases'],
  [Releases, 'Verified'],
]) {
  assert.ok(render(<Page data={data} api={api} />).includes(heading), heading)
}
for (const [page, path] of Object.entries(salonPaths)) {
  const markup = render(
    <ShopContext.Provider value={s}>
      <Workspace me={{ name: 'Studio owner' }} client={{}} />
    </ShopContext.Provider>,
    path,
    salonPaths,
  )
  assert.match(markup, /aria-current="page"/)
  assert.match(markup, /<aside>.*?<img [^>]*src="\/BeautyLedger_Ivory\.svg"/)
  assert.ok(
    markup.match(/aria-current="page".*?<\/a>/)?.[0].includes(page.replace('&', '&amp;')),
    page,
  )
  assert.ok(markup.includes('Flash Studio') && /<main tabindex="-1">/i.test(markup), page)
}
for (const path of Object.values(staffPaths)) {
  const markup = render(
    <ShopContext.Provider value={s}>
      <StaffWorkspace me={{ name: 'Studio stylist', role: 'staff' }} client={{}} />
    </ShopContext.Provider>,
    path,
    { ...salonPaths, ...staffPaths },
  )
  assert.match(markup, /aria-label="Staff"/)
  assert.equal(markup.match(/aria-current="page"/g)?.length, 1)
  assert.ok(
    markup.match(/<a [^>]*aria-current="page"[^>]*>/)?.[0].includes('href="' + path + '"'),
    path,
  )
  assert.doesNotMatch(
    markup,
    /href="\/(reports|employees|cash-bank|setup-tour|catalog|sms|settings)"/,
  )
}
assert.match(
  render(<ShopDirectory api={api} data={data} />),
  /href="http:\/\/flash\.localhost:5173\/staff"/,
)
const pending = { ...data, shops: [{ ...s, schema: '20261231000001', smsPending: true }] }
assert.match(render(<ShopDirectory api={api} data={pending} />), /Review SMS sender/)
assert.doesNotMatch(
  render(<ShopDirectory api={{ demo: true }} data={pending} />),
  /Review SMS sender/,
)
assert.doesNotMatch(
  render(<ShopDirectory api={api} data={{ ...data, shops: [{ ...s, status: 'suspended' }] }} />),
  /Staff web sign-in/,
)
