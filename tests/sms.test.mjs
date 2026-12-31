import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sendGateway } from '../apps/worker/sms.mjs'
import { smsMode } from '../packages/db/sms.mjs'
import { defaultSms, renderSms, smsConfig, senderId } from '../packages/shared/src/sms.ts'

test('SMS templates reject unsupported fields and keep the receipt number and total', () => {
  const bad = (kind, text) =>
    smsConfig.safeParse({ ...defaultSms, [kind]: { on: true, text } }).success
  assert.equal(bad('bill', '{bill}'), false)
  assert.equal(bad('birthday', '{amount}'), false)
  assert.equal(bad('marketing', '{name}{secret}'), false)
  assert.equal(bad('marketing', 'x'.repeat(481)), false)
  assert.equal(bad('marketing', '  '), false)
  assert.equal(senderId.safeParse('12345').success, false)
  assert.equal(senderId.safeParse('MySalon').success, true)
  assert.deepEqual(smsConfig.parse(defaultSms), defaultSms)
  assert.equal(
    renderSms('{shop}: {name} {bill} {amount}', 'Shop', '{bill}', '17', '250050'),
    'Shop: {bill} #FS-17 2500.50',
  )
})
test('SMS requires a configured HTTPS endpoint and keeps local delivery offline', () => {
  const target = 'https://sms.example.test/messages'
  assert.equal(smsMode({ env: 'local' }, target), 'preview')
  assert.equal(smsMode({ env: 'staging', disposable: true }, target), 'unavailable')
  for (const url of [
    '',
    'http://sms.example.test',
    'https://abc@sms.example.test',
    'https://sms.example.test/?key=test',
    'invalid',
  ])
    assert.equal(smsMode({ env: 'production' }, url), 'unavailable')
  assert.equal(smsMode({ env: 'production' }, target), 'live')
})
test('Gateway contract distinguishes acknowledged, rejected and uncertain sends with one request', async () => {
  const target = 'https://sms.example.test/messages'
  const message = {
    id: crypto.randomUUID(),
    sender: 'Shop',
    kind: 'marketing',
    to: '+94770000000',
    text: 'Test',
  }
  let calls = 0
  const send = (response) =>
    sendGateway(target, 'fixture', message, async (url, options) => {
      calls++
      assert.equal(url, target)
      assert.equal(options.redirect, 'error')
      assert.equal(options.headers.Authorization, 'Bearer fixture')
      assert.equal(options.headers['Idempotency-Key'], message.id)
      assert.deepEqual(JSON.parse(options.body), message)
      if (!response) throw Error('timeout')
      return response
    })
  assert.equal(await send(Response.json({ accepted: true })), 'accepted')
  assert.equal(await send(Response.json({ accepted: false })), 'failed')
  assert.equal(await send(new Response(null, { status: 403 })), 'failed')
  assert.equal(await send(Response.json({ ok: true })), 'unknown')
  assert.equal(await send(new Response(null, { status: 503 })), 'unknown')
  assert.equal(await send(), 'unknown')
  assert.equal(calls, 6)
})
