import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

async function swipe(page, x, y, dx, dy) {
  const session = await page.context().newCDPSession(page)
  const touch = (type, touchPoints) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints })
  try {
    await touch('touchStart', [{ x, y }])
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }])
      await delay(18)
    }
    await delay(100)
    await touch('touchEnd', [])
    await delay(150)
  } finally {
    await session.detach()
  }
}

export async function checkShopDialog(page, button) {
  await page.setViewportSize({ width: 320, height: 480 })
  const opener = button('Add shop')
  await opener.focus()
  const start = await page.evaluate(() => scrollY)
  await opener.press('Enter')
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  await swipe(page, 150, 395, 0, -300)
  assert(await dialog.evaluate((el) => el.scrollTop > 0))
  await swipe(page, 150, 395, 0, -300)
  assert.equal(await page.evaluate(() => scrollY), start, 'Page moved behind Add shop')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert(await opener.evaluate((el) => document.activeElement === el))
  assert.equal(await page.evaluate(() => scrollY), start)
}

async function checkLargeText(page) {
  await page.evaluate(() => {
    const elements = [...document.querySelectorAll('body *')].filter(
      (el) => el instanceof HTMLElement,
    )
    const sizes = elements.map((el) => parseFloat(getComputedStyle(el).fontSize))
    const previous = elements.map((el) => el.style.fontSize)
    try {
      elements.forEach((el, i) => (el.style.fontSize = 2 * sizes[i] + 'px'))
      if (document.documentElement.scrollWidth > innerWidth)
        throw new Error(
          'Horizontal overflow at twice normal size on ' +
            document.querySelector('main h1').textContent,
        )
    } finally {
      elements.forEach((el, i) => (el.style.fontSize = previous[i]))
    }
  })
}

async function roundTrip(page, row, back, input = 'Enter') {
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const before = await row.boundingBox()
  const id = await row.getAttribute('data-record')
  if (input === 'tap') await row.tap()
  else await row.press('Enter')
  await page.locator('main h1:focus').waitFor()
  assert.equal(await page.evaluate(() => scrollY), 0, 'Detail heading must be visible')
  await page.getByRole('button', { name: back, exact: true }).click()
  await page.locator('main [data-record]:focus').waitFor()
  assert.equal(await page.locator('main :focus').getAttribute('data-record'), id)
  assert(await row.evaluate((el) => el === document.activeElement), 'Wrong row on return')
  const after = await row.boundingBox()
  assert(
    Math.abs(after.y - before.y) < 2,
    back + ' moved the row from ' + before.y + ' to ' + after.y,
  )
}

export async function checkOwnerScroll(page, button) {
  const nav = async (name) => {
    const menu = button('Menu')
    if (await menu.isVisible()) await menu.click()
    await page.getByRole('navigation').getByRole('link', { name, exact: true }).click()
    // Customers and bills both contain .record rows. Wait for the requested list
    // before measuring a row so a transition cannot capture the outgoing list.
    await page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
  }
  await nav('Overview')
  await page.setViewportSize({ width: 320, height: 568 })
  const menu = button('Menu')
  await menu.waitFor()
  assert.equal(await page.locator('.notice').count(), 0)
  assert((await page.locator('.report-amount').first().boundingBox()).y < 520)
  await menu.press('Enter')
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert(await menu.evaluate((el) => el === document.activeElement))
  await nav('Appointments')
  await page.getByRole('heading', { name: 'Appointments' }).waitFor()
  await checkLargeText(page)
  await nav('Catalog')
  await page.locator('.segments').waitFor()
  await checkLargeText(page)
  await nav('Bills & payments')
  await page.getByLabel('Payment filter').waitFor()
  await checkLargeText(page)
  await nav('Customers')
  const record = page.locator('.record').nth(24)
  await roundTrip(page, record, 'Cancel')
  await page.setViewportSize({ width: 390, height: 844 })
  await roundTrip(page, record, 'Save customer', 'tap')
  await nav('Bills & payments')
  await button('All dates').click()
  await roundTrip(page, record, 'Back to bills', 'tap')
  assert.equal(await page.getByLabel('Choose date').inputValue(), '')
  await nav('Reports')
  await button('Monthly').click()
  const chart = page.locator('.bar-chart.month')
  await chart.waitFor()
  assert(
    await chart
      .locator('button')
      .evaluateAll(
        (els) => els.length > 0 && els.every((el) => el.getBoundingClientRect().width >= 44),
      ),
  )
  await chart.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const offset = await chart.evaluate((el) => el.scrollLeft)
  if (offset > 0) {
    await swipe(page, 80, Math.round((await chart.boundingBox()).y + 70), 190, 0)
    assert((await chart.evaluate((el) => el.scrollLeft)) < offset)
  }
  const month = await page.getByLabel('Choose month').inputValue()
  await page.locator('.report-tabs').getByText('Cash & bank', { exact: true }).click()
  const drawer = page.getByRole('table', { name: 'Daily cash counts' }).locator('a').first()
  await roundTrip(page, drawer, 'Back to Cash & bank report', 'tap')
  assert.equal(await page.getByLabel('Choose month').inputValue(), month)
  assert.equal(await page.locator('.report-tabs [aria-pressed=true]').innerText(), 'Cash & bank')
  await page.locator('.report-tabs').getByText('Sales', { exact: true }).click()
  const bills = page.getByRole('table', { name: /Issued bills/ })
  await bills.waitFor()
  await page.setViewportSize({ width: 320, height: 568 })
  await checkLargeText(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: /^Issued bills/ }).click()
  assert.match(await page.locator('h2:focus').innerText(), /Issued bills/)
  assert.equal(await bills.locator('tbody tr:visible').count(), 5)
  const range = page.getByLabel(/^Rows in Issued bills/)
  await range.selectOption('3')
  await page.getByRole('button', { name: /^Next page of Issued bills/ }).click()
  assert.equal(await range.inputValue(), '4')
  const link = bills.locator('a').nth(24)
  await link.waitFor()
  assert.match(await link.innerText(), /#FS-/)
  const amount = bills.locator('.report-value').nth(24)
  const price = await amount.boundingBox()
  assert(price.x + price.width <= 390)
  assert(Math.abs((await link.boundingBox()).y - price.y) < 44)
  await roundTrip(page, link, 'Back to Sales', 'tap')
  assert.equal(await range.inputValue(), '4')
  await page.emulateMedia({ media: 'print' })
  assert.equal(await bills.locator('tbody tr:visible').count(), 35)
  assert.equal(await page.locator('.report-pager:visible, .report-jumps:visible').count(), 0)
  await page.emulateMedia({ media: 'screen' })
  assert.equal(await page.getByLabel('Choose month').inputValue(), month)
  assert.equal(await page.locator('.report-tabs [aria-pressed=true]').innerText(), 'Sales')
  await page.locator('.report-tabs').getByText('Summary', { exact: true }).click()
  const days = page.getByLabel('View daily sales')
  const latest = await days.locator('option').last().getAttribute('value')
  await chart.locator('button').last().tap()
  assert.equal(await page.getByLabel('Choose date').inputValue(), latest)
  assert.equal(await page.locator('.report-tabs [aria-pressed=true]').innerText(), 'Sales')
  await button('Monthly').click()
  await page.locator('.report-tabs').getByText('Summary', { exact: true }).click()
  await days.selectOption({ index: 1 })
  assert.equal(await page.getByLabel('Choose date').inputValue(), month + '-01')
  await button('Monthly').click()
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.locator('aside nav a').first().waitFor()
  await bills.waitFor()
  assert.equal(await bills.locator('tbody tr:visible').count(), 35)
  await roundTrip(
    page,
    page.getByRole('table', { name: 'Sales and credits' }).locator('a').nth(24),
    'Back to Sales',
  )
  await nav('Customers')
  await roundTrip(page, record, 'Cancel')
  await page.locator('nav a').first().focus()
  await page.keyboard.press('Tab')
  assert.equal(
    await page.locator('nav :focus').evaluate((el) => getComputedStyle(el).outlineColor),
    'rgb(196, 164, 124)',
  )
}
