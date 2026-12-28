import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { staticWeb } from '../tools/local-web.mjs'
import { tick } from '../apps/worker/main.mjs'
import { using } from '../packages/db/runtime.mjs'
import { privileged } from '../apps/worker/migrate.mjs'
import { totp } from '../apps/api/auth.mjs'
export async function browser(cfg, app, key) {
  assert(cfg.disposable)

  await app.listen({ port: 0, host: '127.0.0.1' })
  const port = app.server.address().port
  cfg.webPort = port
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
    const page = await browser.newPage({ viewport: { width: 1400, height: 960 } })
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (r) => {
      if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname)
    })
    const button = (name) => page.getByRole('button', { name, exact: true }).first()
    const shot = async (name) => {
      await page.evaluate(() => document.fonts.ready)
      const file = proof + '/' + name + '.png'
      const snap = await page.screenshot({
        path: file,
        animations: 'disabled',
        mask: [
          page.locator(
            '.op-code, img[alt*="activation QR"], input[type=password], form code, img[alt*="Authenticator"]',
          ),
        ],
      })
      assert(snap.length > 9000)
      if (process.env.VISUAL_BASELINE)
        assert.deepEqual(snap, readFileSync(join(process.env.VISUAL_BASELINE, name + '.png')))
    }
    await page.goto('http://admin.localhost:' + port)
    await page.getByText('Operator sign in').waitFor()
    await shot('sign-in')
    await page.locator('[name=token]').fill(key)
    await button('Sign in').click()
    await button('Add shop').waitFor()
    await shot('empty')
    for (const name of ['Flash Studio', 'Neshe Beauty']) {
      await button('Add shop').click()
      await page.locator('input[name=name]').fill(name)
      await page.locator('input[name=owner]').fill('owner@example.test')
      await button('Review setup').click()
      await button('Confirm and queue').click()
      await page
        .getByText(name.toLowerCase().replaceAll(' ', '-') + '.localhost added to the setup queue.')
        .waitFor()
      await tick(cfg)
      await tick(cfg)
      await button('Refresh directory').click()
      await page.getByText('Directory refreshed.').waitFor()
    }
    await button('Shops').click()
    await page.getByAltText(/activation QR/).waitFor()
    await shot('directory')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('compact')
    await page.setViewportSize({ width: 1400, height: 960 })
    const rows = await using(
      privileged(cfg),
      async (c) => (await c.query('select * from registry')).rows,
    )
    assert.equal(new Set(rows.map((r) => r.dbname)).size, 2)
    const inbox = join(cfg.root, 'inbox')
    assert.equal(readdirSync(inbox).length, 2)
    const link = readFileSync(join(inbox, readdirSync(inbox)[0]), 'utf8')
      .trim()
      .split('\n')
      .at(-1)
    await page.goto(link)
    const password = 'Local-browser-' + crypto.randomUUID()
    await page.locator('[name=password]').fill(password)
    await page.locator('[name=repeat]').fill(password)
    await button('Save password').click()
    await page.locator('[name=email]').fill('owner@example.test')
    await page.locator('[name=password]').fill(password)
    await button('Sign in').click()
    const seed = await page.locator('form code').textContent()
    await page.locator('[name=code]').fill(totp(seed))
    await button('Verify').click()
    await page.getByText('Overview', { exact: true }).first().waitFor()
    await delay(500)
    await shot('overview')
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
      await button(topic).click()
      await delay(300)
      await shot(topic.toLowerCase().replace(/[^a-z]/g, ''))
    }
    assert.deepEqual(errors, [])
    console.log('Browser provisioned two salons, enrolled owner MFA and opened nine portal views')
  } finally {
    await browser?.close()
    child?.kill()
  }
}
