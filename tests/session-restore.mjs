import assert from 'node:assert/strict'

const access = '/api/v1/operations/my_access'
const report = '/api/v1/operations/owner_report'
const button = (page, name) => page.getByRole('button', { name, exact: true })

export async function checkRestore(page) {
  await page.getByRole('navigation').getByRole('link', { name: 'Reports' }).click()
  await button(page, 'Monthly').click()
  const month = page.getByLabel('Choose month')
  await month.fill('2025-02')
  await button(page, 'Sales').click()
  const ready = page.locator('.report-body')
  await ready.waitFor()
  const url = page.url()
  const user = await page.locator('.me').textContent()
  const account = (await page.context().cookies(url)).find((c) => c.name === 'bos_account')
  assert(account?.httpOnly && account.sameSite === 'Strict' && account.path === '/')
  assert.equal(account.domain, new URL(url).hostname)
  const trace = []
  const track = (r) => {
    const path = new URL(r.url()).pathname
    if (r.request().isNavigationRequest() || ['/api/shop-config', access, report].includes(path))
      trace.push(path + ' ' + r.status())
  }
  page.on('response', track)
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(report)),
    button(page, 'Refresh report').click(),
  ])
  await ready.waitFor()
  assert.deepEqual(trace.splice(0), [report + ' 200'])
  assert.equal(new URL(url).search, '?day=2025-02-01&period=monthly&topic=Sales')

  // Observe each new document before React starts, including short-lived intermediate screens.
  await page.addInitScript(() => {
    if (location.pathname !== '/reports') return
    window.wrongScreen = false
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue
          const selector = 'form.auth, nav a[href="/overview"][aria-current]'
          if (node.matches(selector) || node.querySelector(selector)) window.wrongScreen = true
        }
    }).observe(document, { childList: true, subtree: true })
  })
  const checkView = async () => {
    await ready.waitFor()
    assert.equal(page.url(), url)
    assert.equal(await page.evaluate(() => window.wrongScreen), false)
    assert.equal(await month.inputValue(), '2025-02')
    assert.equal(await page.locator('.report-tabs [aria-pressed=true]').innerText(), 'Sales')
    assert.equal(await page.locator('nav a[aria-current]').textContent(), 'Reports')
    assert.equal(await page.locator('.me').textContent(), user)
    await page.getByRole('heading', { name: 'Reports', exact: true }).waitFor()
  }
  const snapshot = async () => {
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    return page.screenshot({ animations: 'disabled' })
  }
  const desktop = page.viewportSize()
  for (const viewport of [desktop, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    const before = await snapshot()
    const requests = []
    const watch = (req) => {
      const path = new URL(req.url()).pathname
      if (path.startsWith('/api/v1/')) requests.push(path)
    }
    page.on('request', watch)
    const release = Promise.withResolvers()
    await page.route(
      '**' + access,
      async (route) => {
        await release.promise
        await route.continue()
      },
      { times: 1 },
    )
    try {
      const [, document] = await Promise.all([page.waitForRequest('**' + access), page.reload()])
      assert.equal(document.status(), 200)
      assert(!document.request().redirectedFrom())
      assert((await document.request().headerValue('cookie'))?.includes('bos_account='))
      assert.deepEqual(requests, [access])
      assert.equal(await page.locator('.shell, form.auth').count(), 0)
      assert.equal(page.url(), url)
    } finally {
      release.resolve()
    }
    await checkView()
    page.off('request', watch)
    assert.deepEqual(trace.splice(0), [
      '/reports 200',
      '/api/shop-config 200',
      access + ' 200',
      report + ' 200',
    ])
    assert(
      (await snapshot()).equals(before),
      'Report appearance changed after reload at width ' + viewport.width,
    )
  }
  await page.setViewportSize(desktop)

  await page.route('**' + access, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
  await page.reload()
  await button(page, 'Retry').waitFor()
  assert.equal(page.url(), url)
  assert.equal(await page.locator('.shell, form.auth').count(), 0)
  assert.deepEqual(trace.splice(0), ['/reports 200', '/api/shop-config 200', access + ' 503'])
  await button(page, 'Retry').click()
  await checkView()
  assert.deepEqual(trace.splice(0), [access + ' 200', report + ' 200'])
  await page.route(
    '**/operations/owner_summary',
    (route) => route.fulfill({ status: 403, json: {} }),
    { times: 1 },
  )
  await page.reload()
  await page.getByText('Could not load the team. Check your connection and refresh.').waitFor()
  await checkView()
  page.off('response', track)
  console.log(
    'Monthly Sales, refresh icon, desktop and phone reload, delayed access, retry and denied business read passed',
  )
}
