import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readProgress, rememberProgress, setupKey } from '../apps/admin/src/setupProgress.ts'

const shop = { shopId: 'shop_test', installationId: 'a'.repeat(24), environment: 'local' }

test('setup progress is independent for each administrator, installation and environment', () => {
  const key = setupKey(shop, 'owner')
  assert.notEqual(key, setupKey(shop, 'second-admin'))
  assert.notEqual(key, setupKey({ ...shop, shopId: 'shop_other' }, 'owner'))
  assert.notEqual(key, setupKey({ ...shop, installationId: 'b'.repeat(24) }, 'owner'))
  assert.notEqual(key, setupKey({ ...shop, environment: 'staging' }, 'owner'))
  assert.equal(key, setupKey({ ...shop, displayName: 'Renamed salon' }, 'owner'))
})

test('only known setup states resume and unavailable browser storage is harmless', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  const values = new Map()
  const key = setupKey(shop, 'owner')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      setItem: (k, value) => values.set(k, value),
      getItem: (k) => values.get(k) ?? null,
    },
  })
  assert.equal(readProgress(key), undefined)
  for (const step of ['profile', 'services', 'team', 'finished', 'skipped']) {
    rememberProgress(key, step)
    assert.equal(readProgress(key), step)
    assert.equal(readProgress(setupKey(shop, 'second-admin')), undefined)
  }
  values.set(key, 'unknown')
  assert.equal(readProgress(key), undefined)
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('Storage disabled')
    },
  })
  assert.equal(readProgress(key), undefined)
  assert.doesNotThrow(() => rememberProgress(key, 'finished'))
})
