import {
  binding,
  sameShop,
  selector,
  validateShop,
  type Shop,
} from '../../packages/shared/src/shop.ts'
export type Activation = { code: string; shop: Shop }
export function readBinding(raw: string, stage: string) {
  const { code, shop } = JSON.parse(raw)
  return { code: selector.parse(code), shop: validateShop(shop, stage) }
}
export function verify(old: Activation, next: Shop) {
  if (!sameShop(old.shop, next)) throw Error('Shop identity changed.')
  return { code: old.code, shop: next }
}
export function database(shop: Shop, expoPreview = false) {
  const prefix = binding(shop)
  const memory = expoPreview && shop.environment === 'staging'
  return {
    file: memory ? ':memory:' : prefix + '.db',
    prefix,
    encrypted: !memory && shop.environment !== 'local',
  }
}
export function pending(rows: { owner: string; ledger: string; draft: string }[], shop: Shop) {
  const prefix = database(shop).prefix + '|'
  return rows.some((row) => {
    if (!row.owner.startsWith(prefix)) return false
    const draft = JSON.parse(row.draft)
    return !!(JSON.parse(row.ledger).queue.length || draft.lines.length || draft.customer)
  })
}
export function safeUpdate(signedIn: boolean, unsynced: boolean, online: boolean) {
  return online && !signedIn && !unsynced
}
