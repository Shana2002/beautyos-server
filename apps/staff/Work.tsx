import { getRandomBytes } from 'expo-crypto'
import { createContext, useContext, useSyncExternalStore } from 'react'
import { Alert, Text, View, Pressable } from 'react-native'
import { openDatabaseSync } from 'expo-sqlite'
import * as SecureStore from 'expo-secure-store'
import { type Client, type Member, formatLkr, localTime, salonDay } from '@beautyos/shared'
import { Action, s } from './Controls'
import { u } from './Layout'
import { device } from './device'
import { expired, related, type Entry } from './offline'
import { StaffWork } from './sync'

import { binding, type Shop } from '@beautyos/shared'
import { database, pending } from './binding'
import { expoPreview } from './runtime'
type Access = {
  project: string
  member: Member
  authId: string
  refresh: string
  last: number
  checked: number
}
const sessionKey = (shop: Shop) => 'beautyos.server.session.' + binding(shop)
export function remember(
  shop: Shop,
  member: Member,
  authId: string,
  refresh: string,
  last: number,
  checked = Date.now(),
) {
  if (expoPreview) return
  SecureStore.setItem(
    sessionKey(shop),
    JSON.stringify({ project: binding(shop), member, authId, refresh, last, checked }),
    { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
  )
}
export function forget(shop: Shop) {
  if (expoPreview) return
  SecureStore.setItem(sessionKey(shop), '')
}
export function restore(shop: Shop): Access | undefined {
  if (expoPreview) return
  const raw = SecureStore.getItem(sessionKey(shop))
  if (!raw) return
  const saved: Access = JSON.parse(raw)
  if (
    saved.project === binding(shop) &&
    saved.member.role === 'staff' &&
    saved.authId &&
    saved.refresh &&
    saved.checked <= Date.now() &&
    !expired(saved.checked) &&
    !expired(saved.last)
  )
    return saved
  forget(shop)
}
export function storageFor(shop: Shop) {
  const { file, prefix, encrypted } = database(shop, expoPreview)
  const db = openDatabaseSync(file, { useNewConnection: true })
  if (encrypted) {
    const slot = 'beautyos.db.' + prefix
    let key = SecureStore.getItem(slot)
    if (!key) {
      key = Array.from(getRandomBytes(32), (n) => n.toString(16).padStart(2, '0')).join('')
      SecureStore.setItem(slot, key, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      })
    }
    if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid local storage key')
    db.execSync('PRAGMA key = "x\'' + key + '\'";')
    if (!db.getFirstSync('PRAGMA cipher_version')) throw Error('Encrypted device storage required')
  }
  let closed = false
  return {
    pending() {
      if (!db.getFirstSync("select name from sqlite_master where type='table' and name='work'"))
        return false
      return pending(
        db.getAllSync<{ owner: string; ledger: string; draft: string }>(
          'select owner,ledger,draft from work',
        ),
        shop,
      )
    },
    open(client: Client, member: Member, authId: string) {
      return new StaffWork(client, authId, device(db, [prefix, authId, member.id].join('|')))
    },
    close() {
      if (closed) return
      db.closeSync()
      closed = true
    },
  }
}
export const Workspace = createContext<StaffWork | null>(null)
export function useWork() {
  const work = useContext(Workspace)!
  useSyncExternalStore(work.subscribe, work.snapshot)
  return work
}
export function SyncBanner({ open }: { open: () => void }) {
  const work = useWork()
  const queue = work.state.queue
  const issues = queue.filter((e) => e.error).length
  if (work.online && !queue.length && !work.warning) return null
  return (
    <Pressable
      accessibilityRole="button"
      onPress={open}
      style={{
        backgroundColor: issues ? '#fae5e7' : '#fff1d8',
        paddingVertical: 10,
        paddingHorizontal: 18,
      }}
    >
      <Text style={issues ? s.warning : s.accent} accessibilityLiveRegion="polite">
        {!work.online ? 'Offline · ' : work.syncing ? 'Syncing · ' : ''}
        {queue.length ? queue.length + ' saved on device · ' : ''}
        {issues ? issues + ' need attention · ' : ''}View sync status
      </Text>
      {!!work.warning && <Text style={s.warning}>{work.warning}</Text>}
    </Pressable>
  )
}
function details(entry: Entry, work: StaffWork) {
  const c = entry.change
  if (c.op === 'customer') return 'Customer profile'
  if (c.op === 'status') return c.row.lines.map((l) => l.name).join(', ')
  if (c.op === 'booking')
    return c.form.lines
      .map((l) => work.view.catalog?.items.find((i) => i.id === l.item_id)?.name)
      .join(', ')
  if (c.op === 'record_expense')
    return [c.payload.paid_on, c.payload.note, c.payload.evidence ? 'Receipt attached' : '']
      .filter(Boolean)
      .join(' · ')
  const lines =
    c.op === 'issue_invoice'
      ? c.payload.bill.lines.map(
          (l) =>
            l.quantity +
            ' × ' +
            (work.view.catalog?.items.find((i) => i.id === l.item_id)?.name ?? l.item_id) +
            ' · ' +
            formatLkr(l.unit_cents),
        )
      : []
  return [
    ...lines,
    'transfer' in c.payload
      ? 'Reference ' + c.payload.transfer.reference
      : 'Tendered ' + formatLkr(c.payload.tendered_cents),
  ].join('\n')
}
export function syncSummary(work: StaffWork) {
  const { queue } = work.state
  const issues = queue.filter((e) => e.error).length
  if (issues)
    return {
      message: `${issues} ${issues === 1 ? 'entry needs' : 'entries need'} attention`,
      warning: true,
    }
  const message = work.syncing
    ? 'Syncing changes…'
    : queue.length
      ? queue.length + ' waiting to sync'
      : 'No changes waiting to sync'
  return { message, warning: !!work.warning }
}
export function SyncStatus() {
  const work = useWork()
  const { queue, recent } = work.state
  const sync = syncSummary(work)
  function resolve(entry: Entry) {
    const key = entry.change.key
    const group = related(queue, key)
    Alert.alert(
      'Reconciled with the owner?',
      group.map((e) => e.label).join('\n') +
        '\n\nOnly confirm after checking the records and accounting for any money with the owner. These entries will be archived on this device and will stop retrying.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Mark reconciled',
          onPress: () =>
            work.resolve(
              key,
              group.map((e) => e.change.key),
            ),
        },
      ],
    )
  }
  return (
    <View style={{ gap: 14 }}>
      <View style={s.sheet}>
        <Text
          style={sync.warning ? s.warning : work.online ? s.good : s.accent}
          accessibilityLiveRegion="polite"
        >
          {work.online ? 'Online' : 'Offline'} · {sync.message}
        </Text>
        {!!work.warning && <Text style={s.warning}>{work.warning}</Text>}
        {!!queue.length && (
          <Text style={s.meta}>
            {expoPreview
              ? 'Keep this preview open until all entries sync. Signing out or reloading discards unsynced changes.'
              : 'Keep this device until all entries sync. Sign back into this account to continue after signing out.'}
          </Text>
        )}
        {!work.online && queue.some((entry) => entry.error) && (
          <Text style={s.accent}>Reconnect to retry or reconcile an entry.</Text>
        )}
      </View>
      {!!queue.length && (
        <Text style={u.sub} accessibilityRole="header">
          Pending changes
        </Text>
      )}
      {queue.map((entry) => (
        <View key={entry.change.key} style={s.sheet}>
          <Text style={s.name}>{entry.label}</Text>
          <Text style={s.meta}>
            {salonDay(new Date(entry.at))} · {localTime(new Date(entry.at).toISOString())} ·{' '}
            {entry.change.key.slice(0, 8)}
          </Text>
          <Text style={s.meta}>{details(entry, work)}</Text>
          {entry.error ? (
            <>
              <Text style={s.warning}>Needs attention · {entry.error}</Text>
              <Action
                disabled={!work.online || work.syncing}
                title="Retry original request"
                onPress={() => work.retry(entry.change.key)}
              />
              <Action
                disabled={!work.online || work.syncing}
                subtle
                title="Reconciled with owner"
                onPress={() => resolve(entry)}
              />
            </>
          ) : (
            <Text style={s.accent}>
              {entry.depends.some((k) => queue.some((e) => e.change.key === k))
                ? 'Waiting for a linked entry'
                : 'Waiting to sync'}
            </Text>
          )}
        </View>
      ))}
      {!!recent.length && (
        <>
          <Text style={u.sub} accessibilityRole="header">
            Recent activity
          </Text>
          <View style={u.list}>
            {recent.slice(0, 10).map((r) => (
              <View key={r.key} style={{ gap: 4, paddingVertical: 10 }}>
                <Text style={s.name}>{r.label}</Text>
                <Text style={s.meta}>
                  {r.resolved ? 'Reconciled' : 'Synced'} · {salonDay(new Date(r.at))} ·{' '}
                  {r.key.slice(0, 8)}
                </Text>
              </View>
            ))}
          </View>
        </>
      )}
    </View>
  )
}
