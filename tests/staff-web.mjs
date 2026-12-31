import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deliver } from '../apps/worker/mail.mjs'
import { privileged } from '../apps/worker/migrate.mjs'
import { using } from '../packages/db/runtime.mjs'
import { staffPaths } from '../packages/shared/src/webRoutes.ts'

const email = 'web-stylist@example.test'
const nav = (page, name) => page.locator('nav a[href="' + name + '"]')
const button = (page, name) => page.getByRole('button', { name, exact: true })

export async function inviteStaff(page, cfg, rows) {
  assert(cfg.disposable)
  const origin = new URL(page.url())
  const shop = rows.find((row) => row.host === origin.hostname)
  await nav(page, '/employees').click()
  await button(page, 'Invite employee').click()
  await page.getByLabel('Name', { exact: true }).fill('Anu Silva')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Job', { exact: true }).fill('Stylist')
  assert.equal(await page.getByRole('combobox', { name: 'Access' }).inputValue(), 'staff')
  await button(page, 'Send invitation').click()
  await page.getByRole('status').filter({ hasText: 'Invitation sent.' }).waitFor()
  const mail = await deliver(cfg, shop)
  assert(mail)
  const link = new URL(
    readFileSync(join(cfg.root, 'inbox', mail + '.eml'), 'utf8')
      .trim()
      .split('\n')
      .at(-1),
  )
  link.port = origin.port
  await nav(page, '/expenses').click()
  await page.getByRole('heading', { level: 1, name: 'Expenses', exact: true }).waitFor()
  return link
}

export async function checkStaff(page, link, shot, app, checkReceipt, cfg, shop) {
  assert(cfg.disposable && shop.host === link.hostname)
  const password = 'Local-staff-' + crypto.randomUUID()
  const click = (name) => button(page, name).click()
  const go = async (name) => {
    if (page.viewportSize().width <= 980) await click('Menu')
    await nav(page, staffPaths[name]).click()
    await page.waitForURL((url) => url.pathname === staffPaths[name])
  }
  const fits = async () =>
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      page.url(),
    )
  const signIn = async () => {
    await page.locator('[name=email]').fill(email)
    await page.locator('[name=password]').fill(password)
    await click('Sign in')
    await page.locator('.staff-web').waitFor()
  }
  await page.setViewportSize({ width: 1400, height: 940 })
  await page.goto(link.href)
  await page.locator('[name=password]').fill(password)
  await page.locator('[name=repeat]').fill(password)
  await click('Save password')
  await page.locator('form .notice [role=status]').waitFor()
  const calls = []
  page.on('request', (req) => {
    if (req.url().includes('/operations/'))
      calls.push({ op: req.url().split('/').at(-1), body: req.postDataJSON() })
  })
  await page.goto(link.origin + '/reports')
  await signIn()
  await page.getByRole('heading', { name: 'Today', exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/staff')
  await page.getByText('Today’s schedule').waitFor()
  assert.equal(await button(page, 'Staff availability').count(), 0)
  assert.equal(await page.locator('nav a').count(), 6)
  assert.equal(await nav(page, '/reports').count(), 0)
  const cookies = await page.context().cookies(link.origin)
  const cookie = cookies.map((c) => c.name + '=' + c.value).join('; ')
  for (const op of ['owner_summary', 'list_employees']) {
    const denial = await app.inject({
      method: 'POST',
      url: '/api/v1/operations/' + op,
      headers: { host: link.host, cookie, 'x-beautyos': '1' },
      payload: {},
    })
    assert.equal(denial.statusCode, 403)
  }
  await go('My bills & payments')
  await page.getByText('No bills recorded by you today.').waitFor()
  await go('My expenses')
  await page.getByText('No expenses recorded by you today.').waitFor()
  await go('Customer directory')
  await page.locator('.record').first().waitFor()
  assert.equal(await button(page, 'Birthdays').count(), 0)
  await go('Today')
  await click('New appointment')
  const select = (label) => page.getByRole('combobox', { name: label, exact: true })
  await select('Customer').selectOption({ index: 1 })
  await select('Service').selectOption({ index: 1 })
  const stylist = select('Stylist')
  await stylist.selectOption(
    await stylist.locator('option').filter({ hasText: 'Anu Silva' }).getAttribute('value'),
  )
  await click('Save appointment')
  await page.locator('.record').first().waitFor()
  await click('My appointments')
  await page.locator('.record').filter({ hasText: 'Anu Silva' }).waitFor()
  await shot('staff-today')
  await page.locator('.record').first().click()
  for (const step of ['Check in', 'Start service', 'Complete', 'Create bill']) await click(step)
  await button(page, 'Take payment').waitFor()
  assert(await page.getByLabel('Employee for Blow-dry').isDisabled())
  await page.getByRole('button', { name: /Hair oil/ }).click()
  await click('Increase Hair oil')
  await page.getByText(/Check quantities/).waitFor()
  await click('Undo')
  await page.getByText('LKR 3,300', { exact: true }).waitFor()
  await go('Cash')
  await button(page, 'Start count').waitFor()
  await go('New bill')
  await page.getByText('LKR 3,300', { exact: true }).waitFor()
  await shot('staff-checkout')
  await page.setViewportSize({ width: 390, height: 844 })
  await fits()
  await shot('staff-phone')
  await click('Take payment')
  await page.getByLabel('Cash received (LKR)').fill('3500')
  await click('Review payment')
  await fits()
  await page.getByText('LKR 200', { exact: true }).waitFor()
  await page.evaluate(() => {
    const fetch = window.fetch
    window.fetch = async (...args) => {
      const response = await fetch(...args)
      if (!response.url.endsWith('/issue_invoice') || !response.ok) return response
      window.fetch = fetch
      throw new TypeError('Response lost after commit')
    }
  })
  await click('Confirm cash')
  await button(page, 'Check and retry').waitFor()
  await click('Check and retry')
  await page.getByRole('heading', { name: /Receipt #FS-/ }).waitFor()
  await checkReceipt()
  await fits()
  await shot('branding-staff-receipt')
  const writes = calls.filter((c) => c.op === 'issue_invoice')
  const checks = calls.filter((c) => c.op === 'posting_result')
  assert.equal(writes.length, 1)
  assert.equal(checks.length, 1)
  assert.deepEqual(checks[0].body, { ...writes[0].body, operation: 'issue_invoice' })
  await go('My bills & payments')
  await page.locator('.record').click()
  await checkReceipt()
  await fits()
  await click('Report billing mistake')
  await select('What went wrong?').selectOption('quantity')
  await page.getByLabel('What should change?').fill('Check the hair oil quantity')
  await click('Send for review')
  await page.getByText(/Awaiting owner review/).waitFor()
  await fits()
  await go('My expenses')
  await click('Add expense')
  await page.getByLabel('Category').selectOption({ index: 1 })
  await page.getByLabel('Amount (LKR)').fill('100')
  await page.getByLabel('Description').fill('Staff test purchase')
  await click('Save expense')
  await page.getByText('Staff test purchase').waitFor()
  await go('Cash')
  await click('Record deposit')
  await page.getByLabel('Amount (LKR)').fill('500')
  await page.getByLabel('Deposit slip reference').fill('Staff web receipt')
  await fits()
  await click('Mark cash in transit')
  await page.getByText(/marked in transit/).waitFor()
  await click('Start count')
  await button(page, 'Cancel count and unlock').waitFor()
  assert.equal(await button(page, 'Record deposit').count(), 0)
  await fits()
  await click('Cancel count and unlock')
  await button(page, 'Start count').waitFor()
  await go('New bill')
  await page.getByRole('button', { name: /Blow-dry/ }).click()
  await click('Adjust price')
  assert(await button(page, 'Take payment').isDisabled())
  await page.getByLabel('Unit price (LKR)').fill('1450')
  await page.getByLabel('Reason for price change').fill('Test promotion')
  await click('Apply price')
  await click('Take payment')
  await click('Bank transfer')
  await page.getByLabel('Transfer reference').fill('WEB-TEST')
  assert.equal(await page.getByLabel('Reported amount (LKR)').inputValue(), '1450')
  await click('Review payment')
  await click('Record transfer')
  await page.getByRole('status').filter({ hasText: 'Awaiting verification' }).waitFor()
  await go('My bills & payments')
  await page.locator('.record').filter({ hasText: 'Awaiting verification' }).click()
  await page.getByText('Outstanding · LKR 1,450').waitFor()
  assert.equal(await button(page, 'Report billing mistake').count(), 0)
  await fits()
  await click('Menu')
  await click('Sign out')
  await page.locator('[name=email]').waitFor()
  await page.goBack()
  assert.equal(await page.locator('.shell').count(), 0)
  await page.goto(link.origin + staffPaths['New bill'])
  await page.getByText('Staff workspace', { exact: true }).waitFor()
  await signIn()
  await button(page, 'Take payment').waitFor()
  assert(await button(page, 'Take payment').isDisabled())
  await page.getByRole('button', { name: /Hair oil/ }).click()
  assert(await button(page, 'Take payment').isEnabled())
  const start = calls.length
  const url = page.url()
  await page.reload()
  await page.getByRole('heading', { name: 'New bill' }).waitFor()
  await button(page, 'Take payment').waitFor()
  assert.equal(page.url(), url)
  assert(await button(page, 'Take payment').isDisabled())
  const reads = calls.slice(start).map((c) => c.op)
  assert.deepEqual(reads.slice(0, 2), ['my_access', 'catalog_snapshot'])
  assert(reads.slice(2).every((op) => op === 'find_customers'))
  await page.goto(link.origin + '/reports')
  await page.getByRole('heading', { name: 'Today', exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, staffPaths.Today)
  await go('New bill')
  await button(page, 'Take payment').waitFor()
  for (const sql of [
    "update identity.sessions set not_after = now() - interval '1 minute'",
    'delete from identity.sessions',
  ]) {
    const result = await using(privileged(cfg, shop.dbname), (c) =>
      c.query(sql + ' where user_id=(select id from identity.users where email=$1)', [email]),
    )
    assert(result.rowCount > 0)
    await page.reload()
    await page.locator('[name=email]').waitFor()
    assert.equal(await page.locator('.shell').count(), 0)
    assert.equal(page.url(), url)
    if (sql.startsWith('update')) {
      await signIn()
      await button(page, 'Take payment').waitFor()
    }
  }
  assert(
    !calls.some((c) =>
      [
        'owner_summary',
        'list_employees',
        'owner_report',
        'cash_overview',
        'set_availability',
        'checkout_action',
      ].includes(c.op),
    ),
  )
  console.log(
    'Staff web invitation, access boundaries, appointment billing, lost acknowledgement, correction, expenses and drawer passed',
  )
}
