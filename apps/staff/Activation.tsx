import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as SecureStore from 'expo-secure-store'
import {
  apiOrigin,
  appName,
  publicError,
  selector,
  validateShop,
  ConnectionError,
  type Shop,
} from '@beautyos/shared'
import { readBinding, verify, type Activation } from './binding'
import { expoPreview, origin as configuredOrigin, stage } from './runtime'
import { colors } from './theme'
import { s } from './Controls'
import { SalonLogo } from './SalonLogo'
const body = { fontFamily: 'Inter', fontSize: 16, lineHeight: 24, color: colors.noir }
const key = 'beautyos.server.active.' + stage
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const Current = createContext<Shop | null>(null)
export function useShop() {
  return useContext(Current)!
}
class Rejected extends Error {}
async function lookup(code: string, signal: AbortSignal) {
  const parsed = selector.safeParse(code)
  if (!parsed.success) throw new Rejected(publicError(400))
  const origin = apiOrigin(configuredOrigin, stage)
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, 9000)
  if (signal.aborted) abort()
  signal.addEventListener('abort', abort)
  try {
    const res = await fetch(origin + '/api/mobile/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: parsed.data }),
      signal: controller.signal,
      redirect: 'error',
    }).catch(() => {
      throw new ConnectionError()
    })
    if (res.status >= 500 || res.status === 429) throw new ConnectionError()
    if (!res.ok) throw new Rejected(publicError(res.status))
    const raw = await res.json()
    if (raw.apiOrigin !== origin && stage !== 'local')
      throw new Rejected('Check the configured API address.')
    if (
      stage === 'local' &&
      raw.branding?.logoUrl?.startsWith('http://api.localhost:5173/api/branding/')
    ) {
      raw.branding.logoUrl = origin + new URL(raw.branding.logoUrl).pathname
    }
    return { code: parsed.data, shop: validateShop({ ...raw, apiOrigin: origin }, stage) }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
export type ActiveProps = {
  shop: Shop
  recheck: (signal: AbortSignal) => Promise<void>
  switchShop: () => void
}
export function ActivationGate({ children }: { children: (props: ActiveProps) => ReactNode }) {
  const [active, activate] = useState<Activation>()
  const current = useRef<Activation | undefined>(undefined)
  current.current = active
  const [candidate, select] = useState<Activation>()
  const [code, enter] = useState('')
  const [busy, wait] = useState(true)
  const [error, say] = useState('')
  const [locked, lock] = useState(false)
  const [permission, request] = useCameraPermissions()
  const { width } = useWindowDimensions()
  const showPrimary = width >= 400
  const [scan, camera] = useState(false)
  const [attempt, retry] = useState(0)
  const controller = useRef(new AbortController())
  const running = useRef(false)
  function save(value: Activation) {
    if (!expoPreview) SecureStore.setItem(key, JSON.stringify(value), options)
    activate(value)
    select(undefined)
    enter('')
    say('')
  }
  useEffect(() => {
    const c = new AbortController()
    controller.current = c
    async function start() {
      wait(true)
      lock(false)
      say('')
      try {
        if (expoPreview) return
        const raw = SecureStore.getItem(key)
        if (!raw) return
        const old = readBinding(raw, stage)
        try {
          const next = await lookup(old.code, c.signal)
          if (!c.signal.aborted) save(verify(old, next.shop))
        } catch (e) {
          if (e instanceof ConnectionError && !c.signal.aborted) activate(old)
          else throw e
        }
      } catch (e) {
        if (!c.signal.aborted) {
          lock(true)
          say(
            e instanceof Rejected
              ? e.message
              : 'Cannot verify the saved shop. Contact the owner. Saved work stays on this device.',
          )
        }
      } finally {
        if (!c.signal.aborted) wait(false)
      }
    }
    void start()
    return () => c.abort()
  }, [attempt])
  async function resolve(value: string) {
    if (running.current) return
    running.current = true
    wait(true)
    say('')
    camera(false)
    try {
      select(await lookup(value, controller.current.signal))
    } catch (e) {
      say(
        e instanceof Rejected
          ? e.message
          : `Connect to the ${appName} directory and retry. Check the API environment.`,
      )
    } finally {
      wait(false)
      running.current = false
    }
  }
  if (active)
    return (
      <Current.Provider value={active.shop}>
        {children({
          shop: active.shop,
          async recheck(signal) {
            const { shop } = await lookup(active.code, signal)
            if (signal.aborted || !current.current) throw new ConnectionError()
            const next = verify(current.current, shop)
            if (next.shop.configVersion > current.current.shop.configVersion) save(next)
          },
          switchShop() {
            try {
              if (!expoPreview) SecureStore.setItem(key, '', options)
              activate(undefined)
            } catch {
              Alert.alert('Could not switch shops.')
            }
          },
        })}
      </Current.Provider>
    )
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        flexGrow: 1,
        backgroundColor: colors.ivory,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        gap: 24,
      }}
    >
      <Image
        accessibilityLabel={appName}
        accessible
        resizeMode="contain"
        source={
          showPrimary
            ? require('./assets/BeautyLedger_Primary.png')
            : require('./assets/BeautyLedger_Wordmark.png')
        }
        style={{ width: '100%', maxWidth: 430, aspectRatio: showPrimary ? 1600 / 384 : 1440 / 408 }}
      />
      <View
        style={{
          width: '100%',
          maxWidth: 430,
          backgroundColor: 'white',
          borderRadius: 22,
          padding: 28,
          gap: 16,
        }}
      >
        {candidate?.shop.branding.logoUrl && (
          <SalonLogo url={candidate.shop.branding.logoUrl} style={{ width: 62, height: 62 }} />
        )}
        {expoPreview && <Text style={s.accent}>Staging · Use a test shop only</Text>}
        {busy ? (
          <Text style={body}>Checking shop…</Text>
        ) : locked ? (
          <Pressable onPress={() => retry(attempt + 1)}>
            <Text style={s.accent}>Retry verification</Text>
          </Pressable>
        ) : candidate ? (
          <>
            <Text style={s.title}>{candidate.shop.displayName}</Text>
            <Text style={body}>Confirm this is your shop before signing in.</Text>
            <Pressable
              onPress={() => {
                try {
                  save(candidate)
                } catch {
                  say('Could not save this shop securely.')
                }
              }}
            >
              <Text style={s.accent}>Confirm shop</Text>
            </Pressable>
            <Pressable onPress={() => select(undefined)}>
              <Text style={s.accent}>Use another code</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={body}>Enter the shop code provided by your owner.</Text>
            <TextInput
              accessibilityLabel="Shop code"
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="Shop code"
              style={s.input}
              maxLength={64}
              value={code}
              onChangeText={enter}
              onSubmitEditing={() => resolve(code)}
            />
            <Pressable onPress={() => resolve(code)} style={s.button}>
              <Text style={s.action}>Find shop</Text>
            </Pressable>
            {scan && permission?.granted && (
              <CameraView
                style={{ height: 225 }}
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={(result) => resolve(result.data)}
              />
            )}
            <Pressable
              onPress={async () => {
                try {
                  if (scan) camera(false)
                  else if (permission?.granted || (await request()).granted) camera(true)
                  else say('Camera unavailable. Enter the code above.')
                } catch {
                  say('Enter your code manually.')
                }
              }}
            >
              <Text style={[s.accent, { textAlign: 'center' }]}>
                {scan ? 'Close camera' : 'Scan QR code'}
              </Text>
            </Pressable>
            <Text style={s.meta}>
              Changing systems? Sync the previous app and check pending sales with the owner before
              entering the new code. Keep the previous app and its data until reconciled.
            </Text>
          </>
        )}
        {!!error && (
          <Text accessibilityLiveRegion="polite" style={s.warning}>
            {error}
          </Text>
        )}
      </View>
    </ScrollView>
  )
}
