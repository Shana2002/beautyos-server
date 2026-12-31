import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { operatorPaths, salonPaths, staffPaths } from '../packages/shared/src/webRoutes.ts'
import { totp } from '../apps/api/auth.mjs'
import { locked, privileged } from '../apps/worker/migrate.mjs'
import { issueOperator } from '../apps/worker/provision.mjs'
import { deliver } from '../apps/worker/mail.mjs'
import { using } from '../packages/db/runtime.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const link = (page, name) => page.getByRole('link', { name, exact: true })
const nav = (page, name) => link(page.getByRole('navigation'), name)
const path = (page) => new URL(page.url()).pathname

async function current(page, name, paths) {
  const expected = paths[name]
  await page
    .locator('nav a[aria-current=page][href="' + expected + '"]')
    .waitFor({ state: 'attached' })
  // A receipt and its list share the same path and active link across renders.
  const title = name === 'Setup & tour' ? /^Set up |^Setup & tour$/ : name
  await page.locator('main').getByRole('heading', { level: 1, name: title, exact: true }).waitFor()
  assert.equal(path(page), expected)
  assert.equal(await page.locator('nav [aria-current]').count(), 1)
}

async function checkHistory(page, paths, selector) {
  const shell = await page.locator(selector).elementHandle()
  const navBar = await page.locator('nav').elementHandle()
  const unexpected = []
  const track = (request) => {
    const url = new URL(request.url())
    if (request.resourceType() === 'document' || url.pathname === '/api/shop-config')
      unexpected.push(url.pathname)
    if (request.method() === 'POST') {
      const body = request.postDataJSON()
      // The existing QR lookup is a read-only POST.
      if (url.pathname === '/api/operator' && !body.activation) unexpected.push('operator command')
      if (body.request_key || url.pathname.includes('/auth/')) unexpected.push(url.pathname)
    }
  }
  page.on('request', track)
  try {
    const names = Object.keys(paths)
    assert.deepEqual(await page.locator('nav a').allTextContents(), names)
    for (const name of names) {
      await nav(page, name).click()
      await current(page, name, paths)
    }
    const length = await page.evaluate(() => history.length)
    await nav(page, names.at(-1)).press(' ')
    assert.equal(await page.evaluate(() => history.length), length)
    for (const index of [-2, -3]) {
      await page.goBack()
      await current(page, names.at(index), paths)
    }
    for (const index of [-2, -1]) {
      await page.goForward()
      await current(page, names.at(index), paths)
    }
    for (const node of [shell, navBar]) assert(await node.evaluate((el) => el.isConnected))
    assert.deepEqual(unexpected, [])
  } finally {
    page.off('request', track)
  }
}

async function checkBrandEditor(page) {
  const port = new URL(page.url()).port
  const context = page.context()
  const editor = page.locator('.op-editor')
  const picker = editor.locator('input[type=file]')
  const edit = button(page, 'Edit branding')
  const save = button(editor, 'Save branding')
  const identity = page.locator('.op-identity img')
  const tab = await context.newPage()
  try {
    await edit.click()
    await picker.setInputFiles({
      name: 'bad.png',
      mimeType: 'image/png',
      buffer: Buffer.from('not an image'),
    })
    await editor
      .getByRole('alert')
      .filter({ hasText: /Choose a PNG/ })
      .waitFor()
    await picker.setInputFiles({
      name: 'too-large.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.alloc(5 * 1024 * 1024 + 1),
    })
    await editor.getByRole('alert').filter({ hasText: /5 MB/ }).waitFor()
    const jpg = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg'))
    await picker.setInputFiles({
      name: 'unsaved.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(jpg.split(',')[1], 'base64'),
    })
    await editor.getByText(/unsaved.jpg/).waitFor()
    await button(editor, 'Cancel').click()
    await edit.click()
    await editor.getByAltText('BeautyLedger default').waitFor()
    await picker.setInputFiles('apps/admin/public/apple-touch-icon.png')
    await editor.getByText(/Ready to save/).waitFor()
    await editor.getByAltText('Shop logo').evaluate((img) => img.decode())
    await page.setViewportSize({ width: 390, height: 844 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await editor.screenshot({ path: '.local/visual/branding-compact.png' })
    await page.setViewportSize({ width: 1400, height: 960 })
    await editor.screenshot({ path: '.local/visual/branding.png' })
    await save.click()
    await identity.evaluate((img) => img.decode())
    const first = await identity.getAttribute('src')
    assert.match(first, /\/api\/branding\/[a-f0-9]{24}\/logo-[a-f0-9]{64}\.png$/)
    await tab.goto('http://neshe-beauty.localhost:' + port + '/staff')
    const brand = tab.locator('img.brand')
    await brand.evaluate((img) => img.decode())
    assert.equal(await brand.getAttribute('src'), first)
    await tab.route(first, (route) => route.fulfill({ contentType: 'image/png', body: 'broken' }), {
      times: 1,
    })
    await tab.reload()
    await tab.locator('picture.brand img').evaluate((img) => img.decode())
    await edit.click()
    const wide = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 1024
      canvas.height = 320
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#765432'
      ctx.font = '600 122px Inter'
      ctx.fillText('Neshe Beauty', 65, 195)
      return canvas.toDataURL('image/webp').split(',')[1]
    })
    const wideLogo = {
      name: 'Wide logo.webp',
      mimeType: 'image/webp',
      buffer: Buffer.from(wide, 'base64'),
    }
    await picker.setInputFiles(wideLogo)
    await editor.getByText(/Ready to save/).waitFor()
    await save.click()
    await edit.waitFor()
    await identity.evaluate((img) => img.decode())
    const second = await identity.getAttribute('src')
    assert.notEqual(second, first)
    await tab.reload()
    await brand.evaluate((img) => img.decode())
    assert.deepEqual(
      await brand.evaluate((img) => [img.naturalWidth, img.naturalHeight]),
      [512, 160],
    )
    await tab.screenshot({ path: '.local/visual/branding-sign-in.png' })
    await edit.click()
    await button(editor, 'Use default').click()
    await editor.getByAltText('BeautyLedger default').waitFor()
    await save.click()
    await edit.waitFor()
    await tab.reload()
    await tab.locator('[name=email]').waitFor()
    const restored = tab.getByAltText('BeautyLedger', { exact: true })
    await restored.evaluate((img) => img.decode())
    await tab.evaluate(() => document.fonts.ready)
    await tab.screenshot({ path: '.local/visual/beautyledger-desktop.png' })
    await tab.setViewportSize({ width: 390, height: 844 })
    await tab.waitForFunction(() =>
      document.querySelector('picture.brand img')?.currentSrc.endsWith('/BeautyLedger_Wordmark.svg'),
    )
    await restored.evaluate((img) => img.decode())
    assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await tab.screenshot({ path: '.local/visual/beautyledger-phone.png' })
    assert.equal(await identity.count(), 0)
    // Reusing the same artwork should restore the same URL for the salon and receipt checks.
    await edit.click()
    await picker.setInputFiles(wideLogo)
    await editor.getByText(/Ready to save/).waitFor()
    await editor.getByLabel('Receipt footer').fill('Thank you for visiting Neshe Beauty')
    await save.click()
    await identity.evaluate((img) => img.decode())
    assert.equal(await identity.getAttribute('src'), second)
    console.log(
      'Operator upload, preview, replace, responsive branding, sign-in, fallback and reset passed',
    )
  } finally {
    await tab.close()
  }
}

export async function checkOperator(page, cfg) {
  await checkHistory(page, operatorPaths, '.ops')
  const history = page.getByLabel('Search release history')
  await history.fill('no-such-release')
  await page.getByRole('heading', { name: 'No matching releases' }).waitFor()
  await button(page, 'Clear search').click()
  assert(await history.evaluate((el) => el === document.activeElement))
  await link(page, 'Neshe Beauty').click()
  await current(page, 'Shops', operatorPaths)
  await page.getByRole('heading', { name: 'Neshe Beauty' }).waitFor()
  const staffLink = link(page, 'Staff web sign-in')
  assert.equal(
    await staffLink.getAttribute('href'),
    'http://neshe-beauty.localhost:5173' + staffPaths.Today,
  )
  assert.equal(await staffLink.getAttribute('rel'), 'noreferrer')
  const status = page.getByLabel('Shop status')
  const search = page.getByLabel('Search shops')
  await status.selectOption('suspended')
  await page.getByRole('heading', { name: 'No matching shops' }).waitFor()
  await button(page, 'Clear filters').click()
  assert.equal(await status.inputValue(), 'all')
  assert(await search.evaluate((el) => el === document.activeElement))
  const edit = button(page, 'Edit branding')
  await edit.press('Enter')
  await page.locator('.op-editor h3:focus').waitFor()
  assert(await status.isDisabled())
  assert(await search.isDisabled())
  assert.equal(await page.getByLabel('Shop name').inputValue(), 'Neshe Beauty')
  await button(page, 'Cancel').click()
  assert(await edit.evaluate((el) => el === document.activeElement))
  assert(await status.isEnabled())
  await checkBrandEditor(page)
  await link(page, 'View releases').click()
  await current(page, 'Releases', operatorPaths)
  await nav(page, 'Setup queue').click()
  await link(page, 'View shop').first().click()
  await current(page, 'Shops', operatorPaths)
  await nav(page, 'Database migrations').click()
  const database = page.getByRole('article', { name: 'Neshe Beauty' })
  await button(database, 'Details').click()
  await database.getByRole('heading', { name: 'Migration history' }).waitFor()
  assert.equal(await button(database, 'Details').getAttribute('aria-expanded'), 'true')
  await page.reload()
  await button(page, 'Sign in').waitFor()
  assert.equal(path(page), operatorPaths['Database migrations'])
  assert.equal(await page.locator('.ops').count(), 0)
  await page.locator('[name=token]').fill(await locked(cfg, issueOperator))
  await button(page, 'Sign in').click()
  await current(page, 'Database migrations', operatorPaths)
  await nav(page, 'Releases').click()
  await button(page, 'Sign out').click()
  await page.waitForURL((url) => url.pathname === '/')
  await page.goBack()
  await button(page, 'Sign in').waitFor()
  assert.equal(await page.locator('.ops').count(), 0)
}

export async function checkDocuments(app, host, cfg) {
  assert(cfg.disposable)
  const admin = 'admin.localhost'
  const get = (host, url, headers = {}) =>
    app.inject({ method: 'GET', url, headers: { host, ...headers } })
  for (const [domain, other, paths] of [
    [host, admin, { ...salonPaths, ...staffPaths }],
    [admin, host, operatorPaths],
  ]) {
    for (const route of Object.values(paths)) {
      const res = await get(domain, route, { 'sec-fetch-dest': 'document' })
      assert.equal(res.statusCode, 200, route)
      assert.match(res.headers['content-type'], /^text\/html/)
      assert.match(res.body, /src="\/[^"]+\.js"/)
      assert.equal((await get(other, route)).statusCode, 404)
      assert.equal((await get(domain, route, { 'sec-fetch-dest': 'script' })).statusCode, 404)
      assert.equal((await get(domain, route, { accept: 'application/json' })).statusCode, 404)
    }
    for (const url of [
      '/no-such-page',
      '/bills/extra',
      '/api/missing',
      '/api/v1/auth/login',
      '/assets/chunk-missing.js',
    ]) {
      const res = await get(domain, url)
      assert(res.statusCode >= 400)
      assert.doesNotMatch(res.headers['content-type'], /html/)
    }
  }
  assert.equal((await get('unknown.localhost', '/reports')).statusCode, 404)
  assert.equal((await get('api.localhost', '/reports')).statusCode, 404)
  assert.equal((await get(host, '/api/operator')).statusCode, 403)
  assert.equal((await get(host, '/api/ready')).statusCode, 200)
  assert.equal((await get(host, '/welcome')).statusCode, 200)
  await using(privileged(cfg), async (c) => {
    const setStatus = (status) =>
      c.query('update registry set status=$1 where host=$2', [status, host])
    try {
      for (const status of ['disabled', 'suspended', 'incomplete']) {
        await setStatus(status)
        assert.equal((await get(host, '/api/shop-config')).statusCode, 403)
        assert.equal((await get(host, '/bills')).statusCode, 404)
        assert.equal((await get(host, '/staff')).statusCode, 404)
        assert.equal((await get(host, '/welcome')).statusCode, status === 'incomplete' ? 200 : 404)
      }
    } finally {
      await setStatus('active')
    }
  })
}

async function checkCalendar(page, cfg, shop) {
  const subscription = (req) => req.url().endsWith('/calendar/subscribe')
  const subscriptions = []
  const observe = (req) => {
    if (subscription(req)) subscriptions.push(req)
  }
  page.on('request', observe)
  const watching = page.waitForRequest(
    (req) => subscription(req) && req.postDataJSON().revision !== '',
  )
  await link(page, 'Schedule').click()
  await current(page, 'Appointments', salonPaths)
  const day = new URL(page.url()).searchParams.get('day')
  assert.equal(await page.getByLabel('Choose date').inputValue(), day)
  const poll = await watching
  // Simulate the invalidation generated by another device in this disposable salon.
  const [next, schedule] = await Promise.all([
    page.waitForRequest(
      (req) => subscription(req) && req.postDataJSON().revision !== poll.postDataJSON().revision,
    ),
    page.waitForResponse(
      (res) => subscriptions.length >= 3 && res.url().endsWith('/operations/day_schedule'),
    ),
    using(privileged(cfg, shop.dbname), (c) =>
      c.query('update public.calendar_revision set revision=revision+1'),
    ),
  ])
  assert.equal(schedule.request().postDataJSON().day, day)
  assert.equal(schedule.status(), 200)
  const closed = page.waitForEvent('requestfailed', (req) => req === next)
  await nav(page, 'Expenses').click()
  await closed
  page.off('request', observe)
  assert.equal(subscriptions.length, 3)
}

export async function checkSalon(page, cfg, rows) {
  await checkHistory(page, salonPaths, '.shell')
  await nav(page, 'Overview').click()
  await page.locator('.metrics a').first().click()
  await current(page, 'Employees', salonPaths)
  await page.goBack()
  await current(page, 'Overview', salonPaths)
  await checkCalendar(
    page,
    cfg,
    rows.find((row) => row.host === new URL(page.url()).hostname),
  )
  await link(page, 'View cash & bank').click()
  await current(page, 'Cash & bank', salonPaths)
  await nav(page, 'Reports').click()
  await button(page, 'Monthly').click()
  await page.getByLabel('Choose month').waitFor()
  await button(page, 'Sales').click()
  const row = page
    .getByRole('table', { name: /Issued bills/ })
    .locator('a')
    .nth(9)
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const before = await row.boundingBox()
  const id = await row.getAttribute('data-record')
  await row.click()
  await page.locator('main h1:focus').waitFor()
  const url = new URL(page.url())
  assert.equal(url.pathname, '/bills')
  assert.equal(url.searchParams.get('record'), id)
  await page.goBack()
  await page.locator('a[data-record]:focus').waitFor()
  assert.equal(await page.locator('a[data-record]:focus').getAttribute('data-record'), id)
  assert(Math.abs((await row.boundingBox()).y - before.y) < 2)
  assert.equal(await page.locator('.report-tabs [aria-pressed=true]').innerText(), 'Sales')
  assert.equal(new URL(page.url()).searchParams.get('period'), 'monthly')
  await page.goForward()
  await button(page, 'Back to Sales').click()
  await page.locator('a[data-record]:focus').waitFor()
  return url.href
}

export async function checkExpense(page) {
  await nav(page, 'Expenses').click()
  await button(page, 'Add expense').click()
  await page.getByLabel('Category').selectOption({ label: 'Supplies' })
  await page.getByLabel('Amount (LKR)').fill('123.45')
  await page.getByLabel('Description').fill('Synthetic receipt')
  await button(page, 'Bank transfer').click()
  const date = await page.getByLabel('Paid on').inputValue()
  await page.getByLabel(/Upload receipt/).setInputFiles({
    name: 'receipt.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\nTest\n%%EOF'),
  })
  async function draft() {
    await page.getByRole('heading', { name: 'Add expense' }).waitFor()
    assert.equal(
      await page.getByLabel('Category').locator('option:checked').innerText(),
      'Supplies',
    )
    assert.equal(await page.getByLabel('Amount (LKR)').inputValue(), '123.45')
    assert.equal(await page.getByLabel('Description').inputValue(), 'Synthetic receipt')
    assert.equal(await page.getByLabel('Paid on').inputValue(), date)
    assert.equal(await button(page, 'Bank transfer').getAttribute('aria-pressed'), 'true')
    assert.match(await page.getByLabel(/Upload receipt/).inputValue(), /receipt\.pdf$/)
    assert(
      !(await page.evaluate(() =>
        /Synthetic|123\.45|receipt\.pdf/.test(location.href + JSON.stringify(history.state)),
      )),
    )
  }
  await nav(page, 'Customers').click()
  await current(page, 'Customers', salonPaths)
  await page.goBack()
  await draft()
  await nav(page, 'Employees').click()
  await nav(page, 'Expenses').click()
  await draft()

  const writes = []
  const checks = []
  const watch = (req) => {
    if (req.url().endsWith('/record_expense')) writes.push(req.postDataJSON())
    if (req.url().endsWith('/posting_result')) checks.push(req.postDataJSON())
  }
  page.on('request', watch)
  // Commit for real, but lose the acknowledgement. Only an explicit retry may reconcile it.
  await page.evaluate(() => {
    const fetch = window.fetch
    window.fetch = async (...args) => {
      const response = await fetch(...args)
      if (!response.url.endsWith('/record_expense') || !response.ok) return response
      window.fetch = fetch
      await new Promise((resolve) => {
        window.releaseExpense = resolve
      })
      throw new TypeError('Lost acknowledgement')
    }
  })
  await button(page, 'Save expense').click()
  await page.waitForFunction(() => !!window.releaseExpense)
  await nav(page, 'Catalog').click()
  await draft()
  assert.equal(path(page), '/expenses')
  // A cancelled browser traversal must also restore the current history index.
  await page.evaluate(() => {
    addEventListener(
      'popstate',
      () => {
        window.attemptedBack = true
      },
      { once: true },
    )
    history.back()
  })
  await page.waitForFunction(() => window.attemptedBack && location.pathname === '/expenses')
  await draft()
  await page.evaluate(() => window.releaseExpense())
  await button(page, 'Check and retry').waitFor()
  await nav(page, 'Catalog').click()
  await current(page, 'Catalog', salonPaths)
  await page.goBack()
  await draft()
  assert(await button(page, 'Cancel').isDisabled())
  assert.equal(writes.length, 1)
  assert.equal(checks.length, 0)
  await button(page, 'Check and retry').click()
  const posted = page.locator('.record').filter({ hasText: 'Supplies' })
  await posted.waitFor()
  assert.equal(await posted.count(), 1)
  assert.match(await posted.innerText(), /123\.45/)
  assert.equal(checks.length, 1)
  assert.equal(writes[0].request_key, checks[0].request_key)
  assert.deepEqual(writes[0].payload, checks[0].payload)
  await page.goForward()
  await current(page, 'Catalog', salonPaths)
  await page.goBack()
  await posted.waitFor()
  await button(page, 'Add expense').click()
  assert.equal(await page.getByLabel('Description').inputValue(), '')
  await button(page, 'Cancel').click()
  await posted.waitFor()
  assert.equal(writes.length, 1)
  assert.equal(checks.length, 1)
  page.off('request', watch)
}

export async function checkReturn(page, cfg, rows, receipt, password, seed) {
  const host = new URL(receipt).hostname
  const shop = rows.find((row) => row.host === host)
  const other = rows.find((row) => row.host !== host)
  const opened = page.context().waitForEvent('page')
  await nav(page, 'Bills & payments').click({ modifiers: ['ControlOrMeta'] })
  const tab = await opened
  try {
    await current(tab, 'Bills & payments', salonPaths)
    assert.equal(path(page), '/expenses')
    await tab.goto(receipt + '#details')
    const receiptHeading = tab.getByRole('heading', { name: 'Receipt', exact: true })
    await receiptHeading.waitFor()
    const cdp = await tab.context().newCDPSession(tab)
    await Promise.all([tab.waitForEvent('load'), cdp.send('Page.reload', { ignoreCache: true })])
    await cdp.detach()
    await receiptHeading.waitFor()
    assert.equal(tab.url(), receipt + '#details')
    await tab.goBack()
    await current(tab, 'Bills & payments', salonPaths)
    await tab.goForward()
    await receiptHeading.waitFor()
    assert.equal(tab.url(), receipt + '#details')
    assert.equal(path(page), '/expenses')
    const otherUrl = new URL(receipt)
    otherUrl.hostname = other.host
    await tab.goto(otherUrl.href)
    await tab.locator('[name=email]').waitFor()
    await tab.locator('picture.brand').waitFor()
    assert.equal(await tab.locator('.shell').count(), 0)
    assert.equal(await tab.title(), other.name + ' · BeautyLedger')
    const inbox = join(cfg.root, 'inbox')
    const invitation = readdirSync(inbox)
      .map((file) => readFileSync(join(inbox, file), 'utf8').trim().split('\n').at(-1))
      .find((url) => new URL(url).hostname === other.host)
    const welcome = new URL(invitation)
    welcome.port = otherUrl.port
    await tab.goto(welcome.href)
    const alternate = 'Second-local-' + crypto.randomUUID()
    await tab.locator('[name=password]').fill(alternate)
    await tab.locator('[name=repeat]').fill(alternate)
    await button(tab, 'Save password').click()
    await tab.locator('form .notice [role=status]').waitFor()
    await tab.goto(otherUrl.href)
    await tab.locator('[name=email]').fill('owner@example.test')
    await tab.locator('[name=password]').fill(alternate)
    await button(tab, 'Sign in').click()
    await tab.locator('[name=code]').fill(totp(await tab.locator('form code').textContent()))
    await button(tab, 'Verify').click()
    await tab.getByText('This record is no longer available.').waitFor()
    assert.equal(await tab.locator('.settlement').count(), 0)
    assert.equal(await page.locator('.shell').count(), 1)
    await button(tab, 'Sign out').click()
    await tab.locator('[name=email]').waitFor()
    await tab.goto(receipt)
    await receiptHeading.waitFor()
    assert.equal(tab.url(), receipt)
    // Hold an already validated reply while the other tab signs out.
    await page.addInitScript(() => {
      if (location.pathname !== '/expenses') return
      const fetch = window.fetch
      window.fetch = async (...args) => {
        const response = await fetch(...args)
        if (!response.url.endsWith('/operations/my_access')) return response
        window.fetch = fetch
        await new Promise((resolve) => {
          window.releaseAccess = resolve
        })
        return response
      }
    })
    const validated = page.waitForResponse((r) => r.url().endsWith('/operations/my_access'))
    await page.reload()
    assert.equal((await validated).status(), 200)
    await page.waitForFunction(() => !!window.releaseAccess)
    await button(tab, 'Sign out').click()
    await page.locator('[name=email]').waitFor()
    await tab.locator('[name=email]').waitFor()
    await page.evaluate(() => window.releaseAccess())
    await tab.goto(receipt)
    await tab.locator('[name=email]').waitFor()
    assert.equal(await page.locator('.shell').count(), 0)
    async function verify() {
      const last = await using(privileged(cfg, shop.dbname), async (c) =>
        Number(
          (
            await c.query('select last_counter from identity.users where email=$1', [
              'owner@example.test',
            ])
          ).rows[0].last_counter,
        ),
      )
      const next = Math.max(last + 1, Math.floor(Date.now() / 30000))
      const wait = (next - 1) * 30000 - Date.now()
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait + 50))
      await tab.locator('[name=code]').fill(totp(seed, next))
      await button(tab, 'Verify').click()
    }
    await tab.locator('[name=email]').fill('owner@example.test')
    await tab.locator('[name=password]').fill(password)
    await button(tab, 'Sign in').click()
    await tab.locator('[name=code]').waitFor()
    await page.goto(receipt)
    await page.locator('[name=email]').waitFor()
    assert.equal(await page.locator('.shell').count(), 0)
    await verify()
    await tab.getByRole('heading', { name: 'Receipt', exact: true }).waitFor()
    assert.equal(tab.url(), receipt)
    await page.locator('[name=email]').waitFor()
    assert.equal(await page.locator('.shell').count(), 0)
    await button(tab, 'Back to bills').click()
    await current(tab, 'Bills & payments', salonPaths)
    assert.equal(tab.url(), new URL(salonPaths['Bills & payments'], receipt).href)
    await tab.locator('main .records[aria-busy="false"]').waitFor()
    await nav(tab, 'Expenses').click()
    await tab.locator('.record').filter({ hasText: 'Supplies' }).waitFor()
    assert.equal(await tab.locator('.record').count(), 1)
    await button(tab, 'Add expense').click()
    await tab.getByLabel('Description').fill('Must disappear on logout')
    await button(tab, 'Sign out').click()
    await tab.waitForURL((url) => url.pathname === '/')
    await tab.goBack()
    await tab.reload()
    await tab.locator('[name=email]').waitFor()
    assert.equal(await tab.locator('.shell').count(), 0)
    await tab.goto(new URL('/welcome#type=invalid', receipt).href)
    await tab.getByText('Link unavailable', { exact: true }).waitFor()
    assert.equal(new URL(tab.url()).hash, '')
    await button(tab, 'Back to sign in').click()
    tab.once('dialog', (d) => d.accept('owner@example.test'))
    await button(tab, 'Forgot password?').click()
    await tab.getByText(/If this account is eligible/).waitFor()
    const mail = await deliver(cfg, shop)
    assert(mail)
    const reset = new URL(
      readFileSync(join(cfg.root, 'inbox', mail + '.eml'), 'utf8')
        .trim()
        .split('\n')
        .at(-1),
    )
    reset.port = new URL(receipt).port
    reset.pathname = '/'
    await tab.goto(reset.href)
    await verify()
    await tab.locator('[name=repeat]').waitFor()
    assert.equal(new URL(tab.url()).hash, '')
    assert.equal(
      await tab.locator('[name=password]').getAttribute('placeholder'),
      'At least 8 characters',
    )
    const replacement = 'Test!7' + crypto.randomUUID().slice(-2)
    for (const field of ['password', 'repeat']) {
      const input = tab.locator(`[name=${field}]`)
      await input.fill(replacement.slice(0, 7))
      assert(await input.evaluate((el) => el.validity.tooShort))
      await input.fill(replacement)
      assert(await input.evaluate((el) => el.validity.valid))
    }
    await button(tab, 'Save password').click()
    await tab.locator('form .notice [role=status]').waitFor()
  } finally {
    await tab.close()
  }
  console.log(
    'Navigation, history, salon boundaries, operator login, draft recovery, receipt links and password reset passed',
  )
}
