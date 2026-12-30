import assert from 'node:assert/strict'
import { receipt, pendingCorrection } from '../packages/shared/src/checkout.ts'
export async function sale(s, admin, staff, call) {
  const uuid = () => crypto.randomUUID()
  const owner = async (op, args = {}) =>
    (await call(s.host, 'v1/operations/' + op, args, admin)).data
  const mobile = async (op, args = {}) =>
    (await call('api.localhost', 'v1/operations/' + op, args, '', 200, staff.auth)).data
  const items = [
    {
      code: 'OIL',
      kind: 'product',
      name: 'Hair oil',
      category: 'Hair',
      low_stock: 3,
      price_cents: 180000,
    },
    {
      code: 'WASH',
      kind: 'service',
      name: 'Wash',
      duration_min: 30,
      category: 'Hair',
      price_cents: 180000,
    },
  ]
  await owner('import_catalog', { request_key: uuid(), items })
  const catalog = await owner('catalog_snapshot')
  for (const item of catalog.items)
    await owner('save_catalog_item', {
      request_key: uuid(),
      item: { ...item, active: true, ...(item.kind === 'product' ? { opening_units: 12 } : {}) },
    })
  await mobile('open_drawer', { request_key: uuid(), opening: { opening_cents: 500000 } })
  const session_id = (await mobile('drawer_status')).session.id
  const lines = catalog.items.map((i) => ({
    item_id: i.id,
    quantity: 1,
    list_cents: 180000,
    unit_cents: 180000,
    ...(i.kind === 'service'
      ? { provider: staff.employee, unit_cents: 210000, reason: 'Extra styling time' }
      : {}),
  }))
  const args = {
    request_key: uuid(),
    payload: { bill: { session_id, version: uuid(), lines }, tendered_cents: 400000 },
  }
  const result = await mobile('issue_invoice', args)
  assert.deepEqual(await mobile('posting_result', { ...args, operation: 'issue_invoice' }), result)
  assert.deepEqual(await mobile('issue_invoice', args), result)
  assert.equal(result.total_cents, 390000)
  assert.equal(result.change_cents, 10000)
  assert.equal((await mobile('catalog_snapshot')).items.find((x) => x.kind === 'product').units, 11)
  assert.equal((await mobile('drawer_status')).session.expected_cents, 890000)
  const policy = await mobile('checkout_settings')
  const expense = await mobile('record_expense', {
    request_key: uuid(),
    payload: {
      session_id,
      category_id: policy.categories[0].id,
      amount_cents: 250000,
      source: 'drawer',
      paid_on: policy.today,
      note: 'Towels',
      evidence: staff.path,
    },
  })
  await owner('checkout_action', {
    request_key: uuid(),
    action: 'review_expense',
    payload: expense,
  })
  assert.equal((await mobile('drawer_status')).session.expected_cents, 640000)
  const proposal = {
    request_key: uuid(),
    payload: {
      invoice_id: result.id,
      category: 'item',
      reason: 'Extra oil on bill',
      lines: [{ line_id: result.lines.find((line) => !line.provider_name).id, quantity: 1 }],
      amount_cents: 180000,
      credit_count: 0,
    },
  }
  const correction_id = await mobile('request_bill_correction', proposal)
  assert.equal(await mobile('request_bill_correction', proposal), correction_id)
  const query = { kind: 'bills', search: '' }
  const bill = receipt.parse((await owner('transaction_history', query))[0])
  assert.equal(pendingCorrection(bill).id, correction_id)
  const decision = {
    request_key: uuid(),
    payload: {
      invoice_id: result.id,
      correction_id,
      action: 'approve',
      note: 'Confirmed extra unit',
    },
  }
  await call('api.localhost', 'v1/operations/decide_bill_correction', decision, '', 403, staff.auth)
  const approve = () => owner('decide_bill_correction', decision)
  assert.deepEqual(await Promise.all([approve(), approve()]), [correction_id, correction_id])
  const corrected = receipt.parse((await mobile('transaction_history', query))[0])
  assert.equal(corrected.corrections[0].state, 'approved')
  assert.equal(corrected.credits.length, 1)
  assert.equal(corrected.credits[0].source, null)
  assert.equal(corrected.credits[0].id, corrected.corrections[0].credit_id)
  assert.equal((await mobile('drawer_status')).session.expected_cents, 640000)
  console.log(
    'HTTP checkout retried once. LKR 3,900, change 100, stock 11, balance after review 6,400.',
  )
}
