import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deliver } from '../apps/worker/mail.mjs'

export function parseMail(raw) {
  const boundary = raw.match(/^Content-Type: multipart\/alternative; boundary="([^"]+)"$/m)?.[1]
  assert.ok(boundary)
  const parts = raw.split('--' + boundary)
  assert.equal(parts.length, 4)
  const decode = (part, type) => {
    const end = part.indexOf('\r\n\r\n')
    assert.ok(part.startsWith('\r\nContent-Type: text/' + type + '; charset=UTF-8'))
    const body = part.slice(end + 4).trim()
    return part.slice(0, end).includes('Content-Transfer-Encoding: base64')
      ? Buffer.from(body, 'base64').toString('utf8')
      : body
  }
  const text = decode(parts[1], 'plain')
  const html = decode(parts[2], 'html')
  const action = html.match(/<a class="action" href="([^"]+)"[^>]*>([^<]+)<\/a>/)
  assert.ok(action)
  const url = new URL(action[1].replaceAll('&amp;', '&'))
  assert.ok(text.split('\r\n').includes(url.href))
  assert.ok(text.includes(action[2]))
  assert.ok([...html.matchAll(/href="([^"]+)"/g)].every((link) => link[1] === action[1]))
  return { url, html, text, action: action[2], headers: parts[0] }
}

export function inboxMail(cfg, file) {
  assert.ok(cfg.disposable)
  return parseMail(readFileSync(join(cfg.root, 'inbox', file), 'utf8'))
}

export async function nextMail(cfg, shop, action) {
  const id = await deliver(cfg, shop)
  assert.ok(id)
  const mail = inboxMail(cfg, id + '.eml')
  assert.equal(mail.action, action)
  assert.equal(mail.url.hostname, shop.host)
  assert.match(mail.headers, /^From: BeautyLedger <beautyledger@example\.test>$/m)
  assert.ok(mail.headers.includes('Message-ID: <' + id + '@localhost>'))
  assert.ok(mail.text.includes(shop.name))
  return mail
}
