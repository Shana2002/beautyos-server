import { useState, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import Constants from 'expo-constants'
import {
  ArrowLeft,
  ChevronRight,
  Clock3,
  CloudCheck,
  CloudOff,
  CloudSync,
  LogOut,
  ReceiptText,
  Store,
  TriangleAlert,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react-native'
import Svg, { Path } from 'react-native-svg'
import { appName, initials, timeLabel, type Member } from '@beautyos/shared'
import { s } from './Controls'
import { u } from './Layout'
import { TodaySales, useTodaySales } from './Payment'
import { expoPreview } from './runtime'
import { colors } from './theme'
import { SalonLogo } from './SalonLogo'
import { syncSummary, SyncStatus, useWork } from './Work'

type Props = {
  account: Member
  shopName: string
  shopLogo: string | null
  initialPage: 'profile' | 'sync'
  visible: boolean
  signingOut: boolean
  offline: boolean
  hasDraft: boolean
  touch: () => void
  close: () => void
  leave: (note?: string) => void
  children: ReactNode
}

function Identity({
  account,
  shopName,
  shopLogo,
  columns,
}: Pick<Props, 'account' | 'shopName' | 'shopLogo'> & { columns: boolean }) {
  return (
    <View style={[p.card, columns && p.columns]}>
      <Svg width={122} height={116} style={p.flourish} pointerEvents="none" accessible={false}>
        {Array.from({ length: 9 }, (_, i) => (
          <Path
            key={i}
            d={`M ${8 + 10 * i} -4 C ${66 + 7 * i} 22, ${28 + 8 * i} ${86 - i * 6}, 128 ${100 - i * 9}`}
            fill="none"
            stroke={colors.gold}
            strokeWidth={1}
          />
        ))}
      </Svg>
      <View style={[u.inline, columns && s.grow]}>
        <View style={p.ring} accessible={false}>
          <View style={p.avatar}>
            <Text style={p.initials} maxFontSizeMultiplier={1.2} accessible={false}>
              {initials(account.name)}
            </Text>
          </View>
        </View>
        <View style={[s.grow, p.stack]}>
          <Text style={[s.title, p.light]}>{account.name}</Text>
          <Text style={p.job}>{account.job}</Text>
        </View>
      </View>
      <View style={columns ? p.infoSide : p.info}>
        <View style={u.inline}>
          {shopLogo ? (
            <SalonLogo url={shopLogo} style={{ width: 40, height: 40 }} />
          ) : (
            <Store size={17} color={colors.gold} />
          )}
          <Text style={[s.label, p.light, s.grow]}>{shopName}</Text>
        </View>
        <View style={u.inline}>
          <Clock3 size={17} color={colors.gold} />
          <View style={[p.wrap, s.grow]}>
            <Text style={p.job}>Typical shift</Text>
            <Text style={[s.label, p.light]}>
              {timeLabel(account.start)} – {timeLabel(account.end)}
            </Text>
          </View>
        </View>
      </View>
    </View>
  )
}

function Row({
  title,
  icon: Icon,
  description,
  onPress,
  danger,
  offline,
  warning,
}: {
  title: string
  icon: LucideIcon
  description?: string
  onPress: () => void
  danger?: boolean
  offline?: boolean
  warning?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [u.inline, p.row, pressed && p.pressed]}
    >
      <View style={[p.icon, (danger || warning) && p.danger]}>
        <Icon color={danger || warning ? s.warning.color : colors.accent} size={20} />
      </View>
      <View style={[s.grow, p.stack]}>
        <View style={p.wrap}>
          <Text style={[s.name, danger && p.red]}>{title}</Text>
          {offline !== undefined && (
            <Text style={[p.badge, !offline && p.online]}>{offline ? 'Offline' : 'Online'}</Text>
          )}
        </View>
        {!!description && <Text style={[s.meta, warning && p.red]}>{description}</Text>}
      </View>
      {!danger && <ChevronRight size={18} color={colors.muted} />}
    </Pressable>
  )
}

export function StaffProfile({
  account,
  shopName,
  shopLogo,
  initialPage,
  visible,
  signingOut,
  offline,
  hasDraft,
  touch,
  close,
  leave,
  children,
}: Props) {
  const work = useWork()
  const [page, show] = useState<'profile' | 'bills' | 'sync' | { bill: string }>(initialPage)
  const { width, fontScale } = useWindowDimensions()
  const columns = page === 'profile' && width >= 760 && fontScale <= 1.25
  const sales = useTodaySales(visible && !signingOut, offline)
  const selected = typeof page === 'object' ? sales.rows.find((r) => r.id === page.bill) : undefined
  const { queue } = work.state
  const sync = syncSummary(work)
  const cloud = offline ? CloudOff : queue.length ? CloudSync : CloudCheck

  function back() {
    if (signingOut) return
    if (selected) show('bills')
    else if (page !== 'profile') show('profile')
    else close()
  }
  function confirmExit(switching: boolean) {
    const action = switching ? 'Switch account' : 'Sign out'
    const pending = hasDraft || queue.length > 0
    Alert.alert(
      action + '?',
      pending && expoPreview
        ? 'This staging preview will discard any open bill and unsynced changes.'
        : pending
          ? 'Your work stays on this device. Sign back in with this account to finish it.'
          : switching
            ? 'You’ll be signed out so another staff member can sign in.'
            : 'You’ll need an internet connection to sign back in.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: action,
          style: 'destructive',
          onPress: () => leave(switching ? 'Sign in with your own account.' : ''),
        },
      ],
      { cancelable: true },
    )
  }
  const titles = { profile: 'My profile', sync: 'Sync status', bills: 'My bills & payments' }
  const section = typeof page === 'object' ? 'bills' : page
  const title = selected ? 'Bill details' : titles[section]
  const content =
    page === 'profile' ? (
      <>
        <Identity account={account} shopName={shopName} shopLogo={shopLogo} columns={columns} />
        <View style={[p.sections, columns && p.columns]}>
          <View style={[p.section, columns && s.grow]}>
            <Text accessibilityRole="header" style={u.sub}>
              Activity
            </Text>
            <View style={p.group}>
              <Row
                icon={ReceiptText}
                title="My bills & payments"
                description={sales.summary}
                onPress={() => show('bills')}
              />
              <View style={p.divider} />
              <Row
                icon={sync.warning ? TriangleAlert : cloud}
                title="Sync status"
                offline={offline}
                description={work.warning || sync.message}
                warning={sync.warning}
                onPress={() => show('sync')}
              />
            </View>
          </View>
          <View style={[p.section, columns && s.grow]}>
            <Text accessibilityRole="header" style={u.sub}>
              Account
            </Text>
            <View style={p.group}>
              <Row icon={UsersRound} title="Switch account" onPress={() => confirmExit(true)} />
              <View style={p.divider} />
              <Row icon={LogOut} title="Sign out" danger onPress={() => confirmExit(false)} />
            </View>
            <Text style={s.meta}>
              {expoPreview
                ? 'Staging · Signing out or switching accounts clears drafts and unsynced changes.'
                : 'To switch shops, sign out first.'}
            </Text>
          </View>
        </View>
        <View style={p.footer}>
          <Text style={s.meta}>
            {appName} {require('./app.json').expo.version}
          </Text>
          {children}
        </View>
      </>
    ) : page === 'sync' ? (
      <SyncStatus />
    ) : (
      <TodaySales sales={sales} selected={selected} open={(bill) => show({ bill })} />
    )
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={back} statusBarTranslucent>
      <View style={p.root} onTouchStart={touch} onAccessibilityEscape={back}>
        {signingOut ? (
          <View style={p.signingOut}>
            <ActivityIndicator color={colors.accent} />
            <Text style={s.name} accessibilityLiveRegion="polite">
              Signing out…
            </Text>
          </View>
        ) : (
          <>
            <View style={[p.container, columns && p.wide, u.inline, p.header]}>
              {page !== 'profile' && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                  style={u.square}
                  onPress={back}
                >
                  <ArrowLeft size={20} color={colors.plum} />
                </Pressable>
              )}
              <Text
                accessibilityRole="header"
                style={[s.title, s.grow, page === 'profile' && p.title]}
              >
                {title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close profile"
                style={[u.square, p.close]}
                onPress={close}
              >
                <X size={20} color={colors.plum} />
              </Pressable>
            </View>
            <ScrollView
              key={selected?.id ?? section}
              automaticallyAdjustKeyboardInsets
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[p.container, columns && p.wide, p.body]}
            >
              {content}
            </ScrollView>
          </>
        )}
      </View>
    </Modal>
  )
}

const p = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.ivory,
    paddingTop: StatusBar.currentHeight ?? Constants.statusBarHeight,
  },
  container: { width: '100%', maxWidth: 620, alignSelf: 'center', paddingHorizontal: 20 },
  wide: { maxWidth: 860 },
  columns: { flexDirection: 'row' },
  sections: { gap: 24 },
  signingOut: { flex: 1, gap: 12, alignItems: 'center', justifyContent: 'center' },
  header: { paddingVertical: 14 },
  title: { fontSize: 28, letterSpacing: -0.9 },
  close: { borderRadius: 24 },
  body: { flexGrow: 1, gap: 24, paddingTop: 6, paddingBottom: 46 },
  card: {
    backgroundColor: colors.plum,
    padding: 20,
    borderRadius: 22,
    gap: 18,
    overflow: 'hidden',
  },
  flourish: { position: 'absolute', right: 0, top: 0, opacity: 0.32 },
  ring: { borderRadius: 36, padding: 3, borderColor: colors.gold, borderWidth: 1 },
  avatar: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.highlight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: { fontFamily: 'Manrope', fontSize: 22, fontWeight: '700', color: colors.accent },
  light: { color: colors.ivory },
  job: { fontFamily: 'Inter', fontSize: 14, color: colors.outline },
  info: { gap: 14, borderTopColor: '#4c424d', borderTopWidth: 1, paddingTop: 16 },
  infoSide: {
    gap: 14,
    flex: 1,
    justifyContent: 'center',
    borderLeftColor: '#4c424d',
    borderLeftWidth: 1,
    paddingLeft: 22,
  },
  wrap: { flexDirection: 'row', alignItems: 'center', columnGap: 10, rowGap: 4, flexWrap: 'wrap' },
  stack: { gap: 4 },
  section: { gap: 10 },
  group: {
    backgroundColor: 'white',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  row: { paddingHorizontal: 16, paddingVertical: 14, minHeight: 64 },
  pressed: { backgroundColor: colors.ivory },
  divider: { height: 1, backgroundColor: colors.border, marginLeft: 68 },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.highlight,
  },
  danger: { backgroundColor: '#fbecee' },
  red: { color: s.warning.color },
  badge: {
    ...s.accent,
    fontSize: 12,
    borderRadius: 10,
    overflow: 'hidden',
    paddingVertical: 3,
    paddingHorizontal: 8,
    backgroundColor: colors.highlight,
  },
  online: { color: s.good.color, backgroundColor: '#e5f3ed' },
  footer: { alignItems: 'center', marginTop: 'auto' },
})
