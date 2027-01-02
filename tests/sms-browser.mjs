import assert from 'node:assert/strict'
import { locked } from '../apps/worker/migrate.mjs'
import { issueOperator } from '../apps/worker/provision.mjs'
import { tick } from '../apps/worker/main.mjs'

export async function checkSettings(page, cfg, button, destination, shot) {
  const toggle = (name) => page.getByRole('switch', { name, exact: true })
  const fits = async () =>
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await destination('Settings').click()
  await page.getByText(/This salon has no website subscription/).waitFor()
  await page.getByAltText(/activation QR code/).waitFor()
  const permission = toggle('Allow staff to record deposits')
  assert.equal(await permission.isChecked(), false)
  await permission.click()
  await page.getByText(/Staff deposits enabled/).waitFor()
  await page.getByAltText(/activation QR code/).waitFor()
  await shot('shop-settings')
  await destination('SMS').click()
  assert.equal(await toggle('Set up SMS').isChecked(), false)
  await toggle('Set up SMS').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await fits()
  await shot('sms-registration')
  for (const [key, value] of Object.entries({
    registration: 'BR-1010',
    address: '25 Main Road',
    contact: 'Amali',
    phone: '0771112222',
    email: 'amali@example.test',
    requested: 'Neshe',
  }))
    await page.locator('input[name=' + key + ']').fill(value)
  await page.locator('input[name=certificate]').setInputFiles({
    name: 'br.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\nRegistration test\n%%EOF'),
  })
  await page.locator('input[name=authorized]').check()
  await button('Submit application').click()
  await page.getByText('Sender ID under review').waitFor()
  await tick(cfg)
  const operator = await page.context().newPage()
  try {
    await operator.setViewportSize({ width: 1366, height: 768 })
    await operator.goto('http://admin.localhost:' + new URL(page.url()).port + '/shops')
    await operator.getByRole('button', { name: 'Use operator token' }).click()
    await operator.locator('[name=token]').fill(await locked(cfg, issueOperator))
    const op = (name) => operator.getByRole('button', { name, exact: true })
    await op('Sign in').click()
    await operator.getByLabel('Shop status').selectOption('sms')
    await operator.getByText('SMS review pending').waitFor()
    await operator.getByRole('button', { name: /Neshe Beauty/ }).click()
    await op('Review SMS sender').click()
    await operator.getByText(/BR-1010/).waitFor()
    assert(await op('Approve sender ID').isDisabled())
    await operator.getByLabel(/provider has approved/).check()
    await op('Approve sender ID').click()
    await operator.getByText('Approved sender · Neshe', { exact: true }).waitFor()
    await tick(cfg)
    await op('Refresh directory').click()
    await operator.getByText('No matching shops').waitFor()
    await op('Sign out').click()
  } finally {
    await operator.close()
  }
  await button('Refresh').click()
  assert.equal(await toggle('Enable SMS').isChecked(), false)
  await toggle('Enable SMS').click()
  await page.getByText('SMS enabled.').waitFor()
  await button('Marketing').click()
  await toggle('Allow marketing campaigns').click()
  await button('Save changes').click()
  await page.getByText('Message settings saved.').waitFor()
  await button('Review recipients').click()
  await button('Confirm local preview (1)').waitFor()
  await fits()
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot('sms-templates')
  await button('Confirm local preview (1)').click()
  await page.getByText('Queued 1 for local preview.').waitFor()
  await page.getByText('1 queued').waitFor()
  console.log('Settings, BR upload, operator approval and confirmed marketing preview passed.')
}
