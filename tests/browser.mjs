import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { tick } from '../apps/worker/main.mjs'
import { inboxMail, nextMail } from './account-mail.mjs'
import { using } from '../packages/db/runtime.mjs'
import { privileged } from '../apps/worker/migrate.mjs'
import { totp } from '../apps/api/auth.mjs'
import { checkOwnerScroll, checkShopDialog } from './admin-scroll.mjs'
import { checkSetup } from './admin-setup.mjs'
import { inviteStaff, checkStaff } from './staff-web.mjs'
import { checkRestore } from './session-restore.mjs'
import { signup } from './website.mjs'
import {
  checkDocuments,
  checkOperator,
  checkSalon,
  checkExpense,
  checkReturn,
} from './admin-navigation.mjs'
export async function browser(cfg, app, key) {
  assert(cfg.disposable)

  await app.listen({ port: 0, host: '127.0.0.1' })
  const port = app.server.address().port
  let browser, child
  const proof = '.local/visual'
  mkdirSync(proof, { recursive: true })
  try {
    if (process.env.BROWSER_BIN) {
      const dir = join(cfg.root, 'chrome')
      mkdirSync(dir, { recursive: true })
      child = spawn(
        process.env.BROWSER_BIN,
        [
          '--headless=new',
          '--remote-debugging-port=0',
          '--user-data-dir=' + dir,
          '--disable-background-networking',
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-gpu',
          'about:blank',
        ],
        { stdio: 'inherit', windowsHide: true },
      )
      for (let i = 0; i < 100 && !browser; i++) {
        await delay(150)
        try {
          const debug = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]
          browser = await chromium.connectOverCDP('http://127.0.0.1:' + debug, { timeout: 3000 })
        } catch (e) {
          if (i === 90) console.log(e.message)
        }
      }
      assert(browser, 'Chromium debugging endpoint unavailable')
    } else browser = await chromium.launch()
    const context = await browser.newContext({
      viewport: { width: 1400, height: 960 },
      hasTouch: true,
    })
    context.setDefaultTimeout(7000)
    // Keep the validated API origin in the config, but send logo requests to this test server.
    await context.route('http://api.localhost:' + cfg.webPort + '/api/branding/**', (route) => {
      const url = new URL(route.request().url())
      url.port = String(port)
      return route.continue({ url: url.href })
    })
    const errors = []
    context.on('page', (tab) => {
      tab.on('pageerror', (e) => errors.push(e.message))
      tab.on('console', (message) => {
        if (message.type() !== 'error') return
        const url = message.location().url
        // Saving a password already revoked the temporary cookie before sign-out.
        if (url.endsWith('/auth/logout') && message.text().includes('401')) return
        // Anonymous/expired cookies and the explicit failure cases in checkRestore.
        if (url.endsWith('/operations/my_access') && /401|503/.test(message.text())) return
        if (url.endsWith('/operations/owner_summary') && message.text().includes('403')) return
        errors.push(message.text())
      })
    })
    const page = await context.newPage()
    page.on('response', (r) => {
      if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname)
    })
    const button = (name) => page.getByRole('button', { name, exact: true }).first()
    const destination = (name) =>
      page.getByRole('navigation').getByRole('link', { name, exact: true })
    const shot = async (name, tab = page) => {
      await tab.evaluate(() => document.fonts.ready)
      const mismatchedHeadings = await tab.locator('h1,h2,h3,h4,h5,h6').evaluateAll((headings) =>
        headings
          .filter((heading) => {
            const style = getComputedStyle(heading)
            return style.fontFamily.split(',')[0] !== 'Inter' || style.fontWeight !== '600'
          })
          .map((heading) => heading.textContent),
      )
      assert.deepEqual(mismatchedHeadings, [], name + ' headings should use Inter Semibold')
      const file = proof + '/' + name + '.png'
      const snap = await tab.screenshot({
        path: file,
        animations: 'disabled',
        mask: [
          tab.locator(
            '.op-code, .shop-code code, img[alt*="activation QR"], input[type=password], form code, img[alt*="Authenticator"]',
          ),
        ],
      })
      assert(snap.length > 9000)
      if (process.env.VISUAL_BASELINE)
        assert.deepEqual(snap, readFileSync(join(process.env.VISUAL_BASELINE, name + '.png')))
    }
    await page.goto('http://admin.localhost:' + port)
    await page.getByText('Operator sign in').waitFor()
    assert.equal(await page.title(), 'BeautyLedger · Admin')
    const logo = page.locator('picture.brand img[alt="BeautyLedger"]')
    for (const [width, variant] of [
      [320, 'Wordmark'],
      [430, 'Primary'],
      [1400, 'Ivory'],
    ]) {
      await page.setViewportSize({ width, height: 960 })
      await page.waitForFunction(
        (src) => document.querySelector('picture.brand img')?.currentSrc.endsWith(src),
        `/BeautyLedger_${variant}.svg`,
      )
      await logo.evaluate((img) => img.decode())
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    const manifest = await page.evaluate(async () => {
      const response = await fetch(document.querySelector('link[rel=manifest]').href)
      return { type: response.headers.get('content-type'), ...(await response.json()) }
    })
    assert.match(manifest.type, /^application\/manifest\+json/)
    assert.equal(manifest.name, 'BeautyLedger')
    await shot('sign-in')
    await button('Use operator token').click()
    await page.locator('[name=token]').fill(key)
    await button('Sign in').click()
    await button('Set up operator login').click()
    const account = page.getByRole('dialog')
    await account.locator('[name=email]').waitFor()
    await shot('operator-login-setup')
    await page.setViewportSize({ width: 360, height: 800 })
    assert(await account.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth))
    await shot('operator-login-phone')
    await page.setViewportSize({ width: 1400, height: 960 })
    const operatorPassword = 'Local-' + crypto.randomUUID()
    const operatorEmail = 'operator@example.test'
    await account.locator('[name=email]').fill(operatorEmail)
    await account.locator('[name=password]').fill(operatorPassword)
    await account.locator('[name=repeat]').fill(operatorPassword + 'x')
    await button('Create login').click()
    await account.getByText('The passwords do not match.').waitFor()
    await account.locator('[name=repeat]').fill(operatorPassword)
    await button('Create login').click()
    await page.getByText(/Operator login saved/).waitFor()
    await page.locator('[name=email]').fill(operatorEmail)
    await page.locator('[name=password]').fill(operatorPassword)
    await button('Sign in').click()
    await button('Operator login').click()
    assert.equal(await account.locator('[name=email]').inputValue(), operatorEmail)
    await account.locator('[name=currentPassword]').waitFor()
    await button('Cancel').click()
    await button('Add shop').waitFor()
    await shot('empty')
    for (const name of ['Flash Studio', 'Neshe Beauty']) {
      await button('Add shop').click()
      await page.locator('input[name=name]').fill(name)
      await page.locator('input[name=owner]').fill('owner@example.test')
      await button('Review setup').click()
      await button('Confirm and queue').click()
      await page.waitForURL((url) => url.pathname === '/setup-queue')
      await page
        .getByText(name.toLowerCase().replaceAll(' ', '-') + '.localhost added to the setup queue.')
        .waitFor()
      await tick(cfg)
      await tick(cfg)
      await button('Refresh directory').click()
      await page.getByText('Directory refreshed.').waitFor()
    }
    await destination('Shops').click()
    await page.getByAltText(/activation QR/).waitFor()
    await shot('directory')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('compact')
    await checkShopDialog(page, button)
    await page.setViewportSize({ width: 1400, height: 960 })
    await checkOperator(page, cfg)
    const rows = await using(
      privileged(cfg),
      async (c) => (await c.query('select * from registry')).rows,
    )
    assert.equal(new Set(rows.map((r) => r.dbname)).size, 2)
    const inbox = join(cfg.root, 'inbox')
    assert.equal(readdirSync(inbox).length, 2)
    const salon = rows.find((row) => row.host === 'neshe-beauty.localhost')
    const { logoUrl, receiptFooter } = salon.branding
    assert(logoUrl && receiptFooter)
    const checkLogo = async (selector) => {
      const logo = page.locator(selector)
      await logo.evaluate((img) => img.decode())
      assert.equal(await logo.getAttribute('src'), logoUrl)
    }
    const checkReceipt = async () => {
      await checkLogo('.receipt-logo')
      await page.locator('main').getByText(receiptFooter, { exact: true }).waitFor()
    }
    // Preserve the validated local API origin. Only the test browser uses the ephemeral port.
    const invitation = readdirSync(inbox)
      .map((file) => inboxMail(cfg, file))
      .find((mail) => mail.url.hostname === salon.host)
    await checkDocuments(app, invitation.url.hostname, cfg)
    await page.goto('about:blank')
    await page.setContent(invitation.html)
    const accept = page.getByRole('link', { name: 'Set up my account', exact: true })
    await accept.evaluate((a, port) => {
      a.port = String(port)
    }, port)
    await accept.click()
    const password = 'Local-browser-' + crypto.randomUUID()
    await page.locator('[name=password]').fill(password)
    await page.locator('[name=repeat]').fill(password)
    assert.equal(new URL(page.url()).hash, '')
    await button('Save password').click()
    await page.locator('form .notice [role=status]').waitFor()
    await nextMail(cfg, salon, 'Sign in')
    await page.locator('[name=email]').fill('owner@example.test')
    await page.locator('[name=password]').fill(password)
    await button('Sign in').click()
    const seed = await page.locator('form code').textContent()
    assert.equal(await page.locator('.notice').count(), 0)
    await page.locator('[name=code]').fill(totp(seed))
    await button('Verify').click()
    await button('Start setup').waitFor()
    await checkLogo('aside img.brand')
    assert.equal(new URL(page.url()).pathname, '/setup-tour')
    await page.getByText('No active services yet').waitFor()
    await page.getByText('Only you so far').waitFor()
    await shot('first-setup')
    await button('Skip setup').click()
    await page.getByText('Overview', { exact: true }).first().waitFor()
    await delay(500)
    await shot('overview')
    await checkRestore(page)
    for (const topic of [
      'Appointments',
      'Customers',
      'Catalog',
      'Employees',
      'Bills & payments',
      'Expenses',
      'Cash & bank',
      'Reports',
    ]) {
      await destination(topic).click()
      await delay(300)
      await shot(topic.toLowerCase().replace(/[^a-z]/g, ''))
    }
    const invoiceId = await page.evaluate(async () => {
      async function rpc(op, args = {}) {
        const res = await fetch('/api/v1/operations/' + op, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-BeautyOS': '1' },
          body: JSON.stringify(args),
        })
        if (!res.ok) throw Error(op + ' failed ' + res.status + ' ' + (await res.text()))
        return res.json()
      }
      const write = (op, data) => rpc(op, { request_key: crypto.randomUUID(), ...data })
      await write('import_catalog', {
        items: [
          {
            code: 'OIL',
            kind: 'product',
            name: 'Hair oil',
            category: 'Hair',
            low_stock: 3,
            price_cents: 180000,
          },
        ],
      })
      const item = (await rpc('catalog_snapshot')).items.find((i) => i.code === 'OIL')
      await write('save_catalog_item', { item: { ...item, active: true, opening_units: 100 } })
      await write('open_drawer', { opening: { opening_cents: 500000 } })
      const session_id = (await rpc('drawer_status')).session.id
      const issueSale = () =>
        write('issue_invoice', {
          payload: {
            bill: {
              session_id,
              version: crypto.randomUUID(),
              lines: [{ item_id: item.id, quantity: 2, unit_cents: 180000, list_cents: 180000 }],
            },
            tendered_cents: 400000,
          },
        })
      // Exercise the return paths well beyond the first screen of records.
      for (let i = 10; i < 44; i++) {
        await write('save_customer', {
          profile: {
            name: 'Test customer ' + i,
            mobile: '+947700000' + i,
            birthday: null,
            marketing: i === 10,
            allow_shared: false,
          },
        })
        await issueSale()
      }
      const sale = await issueSale()
      await write('request_bill_correction', {
        payload: {
          invoice_id: sale.id,
          category: 'quantity',
          reason: 'Only one bottle sold',
          credit_count: 0,
          amount_cents: 180000,
          lines: [{ line_id: sale.lines[0].id, quantity: 1 }],
        },
      })
      return sale.id
    })
    await destination('Bills & payments').click()
    await button('Review all dates').click()
    await page.getByText('Correction requested').click()
    await checkReceipt()
    await button('Approve credit').click()
    const issue = button('Issue credit · LKR 1,800')
    assert(await issue.isDisabled())
    await page.getByLabel('Decision note for staff').fill('Confirmed one extra bottle')
    await page.getByLabel(/Sellable units back in stock/).fill('1')
    await issue.click()
    await page.getByText('Correction · approved').waitFor()
    await page.getByText('After credits').filter({ hasText: 'LKR 1,800' }).waitFor()
    await page.getByText('Record payout').waitFor()
    await shot('approved-correction')
    await page.evaluate(async (invoice_id) => {
      const response = await fetch('/api/v1/operations/request_bill_correction', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BeautyOS': '1' },
        body: JSON.stringify({
          request_key: crypto.randomUUID(),
          payload: {
            invoice_id,
            category: 'customer',
            reason: 'Verify customer',
            credit_count: 1,
            lines: [],
            amount_cents: 0,
          },
        }),
      })
      if (!response.ok) throw Error('Could not request review')
    }, invoiceId)
    await button('Refresh').click()
    await button('Reject request').click()
    await page.getByLabel('Decision note for staff').fill('Customer already correct')
    await button('Confirm rejection').click()
    await page.getByText('Correction · rejected').waitFor()
    assert.equal(await page.getByText('Record payout').count(), 1)
    await checkOwnerScroll(page, button)
    await checkSetup(page, button, shot)
    await (await import('./sms-browser.mjs')).checkSettings(page, cfg, button, destination, shot)
    const receipt = await checkSalon(page, cfg, rows)
    await checkExpense(page)
    const staffInvite = await inviteStaff(page, cfg, rows)
    await checkReturn(page, cfg, rows, receipt, password, seed)
    await checkStaff(page, staffInvite, shot, app, checkReceipt, cfg, salon)
    await page.goto('http://admin.localhost:' + port)
    await page.locator('[name=email]').fill(operatorEmail)
    await page.locator('[name=password]').fill(operatorPassword)
    await button('Sign in').click()
    const applied = await app.inject({
      method: 'POST',
      url: '/api/affiliate-applications',
      headers: {
        host: 'www.localhost',
        origin: 'http://www.localhost',
        'x-beautyos': '1',
        'idempotency-key': crypto.randomUUID(),
      },
      payload: {
        fullName: 'Anu Perera',
        email: 'partner@example.test',
        country: 'Sri Lanka',
        message: 'I run training workshops for salon owners.',
      },
    })
    assert.equal(applied.statusCode, 202)
    await destination('Affiliates').click()
    await button('Refresh status').click()
    await page.getByText('Anu Perera').waitFor()
    await page.getByText('LKR 4,500', { exact: true }).waitFor()
    await button('Dismiss').click()
    for (const width of [1366, 360]) {
      await page.setViewportSize({ width, height: 920 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert(
        await page
          .locator('.op-commission-summary')
          .evaluate((el) =>
            [...el.querySelectorAll('h2,span,strong')].every(
              (node) => getComputedStyle(node).color !== getComputedStyle(el).backgroundColor,
            ),
          ),
      )
      await shot('affiliates-' + width)
    }
    await button('Approve').click()
    await button('Approve and invite').click()
    await page.getByText(/Affiliate approved/).waitFor()
    await page.locator('article code').filter({ hasText: /^BL-/ }).waitFor()
    const referralCode = await page.locator('article code').textContent()
    const submitted = await app.inject({
      method: 'POST',
      url: '/api/registrations',
      payload: { ...signup, referralCode },
      headers: {
        host: 'www.localhost',
        origin: 'http://www.localhost',
        'x-beautyos': '1',
        'idempotency-key': crypto.randomUUID(),
      },
    })
    assert.equal(submitted.statusCode, 202)
    await destination('Shops').click()
    await button('Refresh directory').click()
    await page.getByLabel('Shop status').selectOption('annual')
    const details = page.getByRole('region', { name: 'Subscription' })
    await details.getByText('Annual · LKR 36,000').waitFor()
    await details.getByText('Awaiting first sign-in').waitFor()
    await details.getByText(referralCode).waitFor()
    await page.getByLabel('Search shops').fill(signup.owner.email)
    await details.getByText(/accounts@example.test/).waitFor()
    for (const width of [1366, 360]) {
      await page.setViewportSize({ width, height: 920 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await shot('subscription-' + width)
    }
    await page.getByLabel('Shop status').selectOption('expired')
    await page.getByRole('heading', { name: 'No matching shops' }).waitFor()
    await tick(cfg)
    const owner = await context.newPage()
    const lotus = await using(
      privileged(cfg),
      async (c) =>
        (await c.query('select * from registry where slug=$1', [signup.company.slug])).rows[0],
    )
    const { url } = await nextMail(cfg, lotus, 'Set up my account')
    url.port = String(port)
    await owner.goto(url.href)
    await owner.locator('[name=password]').fill(password)
    await owner.locator('[name=repeat]').fill(password)
    await owner.getByRole('button', { name: 'Save password' }).click()
    await owner.locator('form .notice [role=status]').waitFor()
    await owner.locator('[name=email]').fill(signup.owner.email)
    await owner.locator('[name=password]').fill(password)
    await owner.getByRole('button', { name: 'Sign in' }).click()
    await owner.locator('[name=code]').fill(totp(await owner.locator('form code').textContent()))
    await owner.getByRole('button', { name: 'Verify' }).click()
    await owner.getByRole('link', { name: 'View payment plan' }).click()
    const plan = owner.getByRole('region', { name: 'Payment plan' })
    await plan.getByText('Annual', { exact: true }).waitFor()
    await plan.getByText('LKR 36,000').waitFor()
    await plan.getByText(/Free trial ends/).waitFor()
    const android = owner.getByRole('region', { name: 'Android staff app' })
    await android.getByText(lotus.code).waitFor()
    const qr = android.getByAltText('Lotus Studio activation QR code')
    await qr.evaluate((img) => img.decode())
    for (const width of [1366, 360, 320]) {
      await owner.setViewportSize({ width, height: 970 })
      assert(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await shot('owner-plan-' + width, owner)
    }
    await owner.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.copied = text
          },
        },
      })
    })
    await android.getByRole('button', { name: 'Copy shop code' }).click()
    await android.getByText('Shop code copied.').waitFor()
    assert.equal(await owner.evaluate(() => window.copied), lotus.code)
    const [download] = await Promise.all([
      owner.waitForEvent('download'),
      android.getByRole('link', { name: 'Download QR' }).click(),
    ])
    assert.equal(download.suggestedFilename(), 'BeautyLedger-lotus-QR.png')
    assert.equal(
      readFileSync(await download.path()).toString('base64'),
      (await qr.getAttribute('src')).split(',')[1],
    )
    await using(privileged(cfg), (c) =>
      c.query(
        "update web_subscriptions set trial_started_at=now()-interval '8 days' where affiliate_code=$1",
        [referralCode],
      ),
    )
    await owner.reload()
    await owner.getByText('Your trial has ended').waitFor()
    await owner.getByText('Annual plan · LKR 36,000').waitFor()
    assert.equal(await android.count(), 0)
    await button('Refresh directory').click()
    await details.getByText('Record subscription payment').click()
    await details.getByLabel('Payment reference').fill('test-annual-01')
    await details.getByRole('checkbox').check()
    await button('Confirm payment').click()
    await page.getByText('Subscription payment recorded.').waitFor()
    await page.getByLabel('Shop status').selectOption('paid')
    await details.getByText('Paid until').waitFor()
    await owner.reload()
    await plan.getByText(/Paid until/).waitFor()
    await Promise.all([
      owner.waitForResponse((r) => r.url().endsWith('/operations/my_access') && r.ok()),
      owner.waitForResponse((r) => r.url().endsWith('/operations/shop_settings') && r.ok()),
      owner.getByRole('button', { name: 'Refresh', exact: true }).click(),
    ])
    await android.getByText(lotus.code).waitFor()
    await owner.evaluate(() => {
      navigator.clipboard.writeText = async () => {
        throw Error('Clipboard unavailable')
      }
    })
    await android.getByRole('button', { name: 'Copy shop code' }).click()
    await android.getByText(/copy it manually/).waitFor()
    await owner.close()
    await destination('Affiliates').click()
    await page.getByText('Commission history (1)').click()
    await page.getByText('Record payout').click()
    await page.getByLabel('Payout reference').fill('transfer-annual-01')
    await page.getByRole('checkbox').check()
    await button('Confirm payout').click()
    await page.getByText('Commission payout recorded.').waitFor()
    await page.getByText(/transfer-annual-01/).waitFor()
    await page.setViewportSize({ width: 1366, height: 920 })
    await shot('affiliate-payout')
    console.log('Operator approval, referred signup, confirmed annual payment and payout passed')
    assert.deepEqual(errors, [])
    console.log(
      'Browser provisioned two salons, enrolled owner MFA and tested setup, tour, corrections, touch scrolling, report returns and keyboard focus',
    )
  } finally {
    await browser?.close()
    child?.kill()
  }
}
