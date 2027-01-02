import { ShopContext, useShop } from './shop'
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, useNavigate } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import {
  operatorPaths,
  salonPaths,
  staffPaths,
  usePage,
  useSessionBoundary,
  webRoutes,
} from './navigation'
import { ArrowRight, Eye, EyeOff, LockKeyhole } from 'lucide-react'
import {
  publicError,
  validateShop,
  type Shop,
  appName,
  connect,
  ConnectionError,
  formatLkr,
  idleMs,
  minPasswordLength,
  readAccess,
  signIn,
  type Client,
  type Member,
} from '@beautyos/shared'
import { Workspace } from './Workspace'
import { Brand, ProductLogo } from './Brand'
import { accentColors } from './branding'
import { checkPasswordLink, passwordLink } from './passwordLink'
import './style.css'

type Challenge = { id: string; qr?: string; secret?: string }
async function challenge(client: Client, issuer: string): Promise<Challenge> {
  const mfa = client.auth.mfa
  const factors = await mfa.listFactors()
  if (factors.error) throw factors.error
  const verified = factors.data.totp[0]
  if (verified) return { id: verified.id }
  for (const factor of factors.data.all) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified')
      await mfa.unenroll({ factorId: factor.id })
  }
  const enrollment = await mfa.enroll({ factorType: 'totp', issuer })
  if (enrollment.error) throw enrollment.error
  return {
    id: enrollment.data.id,
    qr: enrollment.data.totp.qr_code,
    secret: enrollment.data.totp.secret,
  }
}

function Portal({
  restore,
  reset,
  notice,
  dismiss,
}: {
  restore: boolean
  reset: (notice: string) => void
  notice: string
  dismiss: () => void
}) {
  const shop = useShop()
  const [link] = useState(() => passwordLink(location))
  const staffPage = usePage(staffPaths)
  const navigate = useNavigate()
  const [linkStatus, setLinkStatus] = useState<'checking' | 'ready' | 'invalid'>(
    link ? 'checking' : 'ready',
  )
  const ready = linkStatus === 'ready'
  const [client] = useState(() => {
    try {
      return connect(shop, { callback: link === 'invite' || link === 'recovery' })
    } catch {
      return null
    }
  })
  const [member, setMember] = useState<Member>()
  const [boot, setBoot] = useState<'checking' | 'retry' | 'ready'>(
    restore && client && !link ? 'checking' : 'ready',
  )
  const pending = useRef<ReturnType<typeof readAccess> | null>(null)
  const refreshAccess = useRef<(() => void) | null>(null)
  const [leaving, setLeaving] = useState<string>()
  const [logoutFailed, setLogoutFailed] = useState(false)
  const [firstSignIn, setFirstSignIn] = useState(false)
  const [factor, setFactor] = useState<Challenge>()
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const changed = useSessionBoundary(boot !== 'ready' || !!(member || factor || link), () =>
    reset('Session ended. Sign in again.'),
  )
  useEffect(() => {
    if (!client || boot !== 'checking') return
    let active = true
    // Share one validation across effect remounts. A reset after logout must stay signed out.
    pending.current ??= readAccess(client)
    pending.current.then(
      (account) => {
        if (!active) return
        if (account.role !== 'mfa') setMember(account)
        setBoot('ready')
      },
      (error) => {
        if (!active) return
        pending.current = null
        setBoot(error instanceof ConnectionError ? 'retry' : 'ready')
      },
    )
    return () => {
      active = false
    }
  }, [client, boot])
  function logout(notice = '') {
    changed()
    setLeaving(notice)
    setLogoutFailed(false)
    if (!client) return reset(notice)
    void client.auth.signOut().then(({ error }) => {
      if (error && error.status !== 401) setLogoutFailed(true)
      else reset(notice)
    })
  }
  useEffect(() => {
    if (!link || !client) return
    let active = true
    // connect() captured the fragment. Remove it before any further navigation.
    void navigate(location.pathname, { replace: true })
    checkPasswordLink(client, link)
      .catch(() => null)
      .then((result) => {
        if (!active) return
        if (result) changed()
        setFactor(result?.factor)
        setLinkStatus(result ? 'ready' : 'invalid')
      })
    return () => {
      active = false
    }
  }, [client, link, navigate])
  useEffect(() => {
    if (!client || leaving !== undefined || !(member || factor || link)) return
    // Pending MFA and password setup keep the shorter sign-in window.
    const timeout = member ? idleMs : 5 * 60 * 1000
    let last = Date.now()
    let alive = true
    const check = () => {
      if (alive && Date.now() - last >= timeout) logout('Locked after inactivity. Sign in again.')
    }
    const activity = () => {
      check()
      last = Date.now()
    }
    const events = ['pointerdown', 'keydown', 'wheel']
    events.forEach((e) => window.addEventListener(e, activity, true))
    document.addEventListener('visibilitychange', check)
    const timer = setInterval(check, 1000)
    let accessRequest = 0
    const checkAccess = async () => {
      if (!member) return
      const request = ++accessRequest
      try {
        const current = await readAccess(client)
        if (current.role === member.role && current.id === member.id) {
          if (
            alive &&
            request === accessRequest &&
            (current.trialExpired !== member.trialExpired ||
              current.paymentPlan?.cycle !== member.paymentPlan?.cycle ||
              current.paymentPlan?.amountCents !== member.paymentPlan?.amountCents ||
              current.paidUntil !== member.paidUntil ||
              current.trialEndsAt !== member.trialEndsAt)
          )
            setMember(current)
          return
        }
      } catch (error) {
        if (error instanceof ConnectionError) return
      }
      if (alive && request === accessRequest) reset('Session ended. Sign in again.')
    }
    refreshAccess.current = checkAccess
    const poll = setInterval(checkAccess, 30000)
    return () => {
      alive = false
      refreshAccess.current = null
      clearInterval(timer)
      clearInterval(poll)
      document.removeEventListener('visibilitychange', check)
      events.forEach((e) => window.removeEventListener(e, activity, true))
    }
  }, [client, member, factor, link, leaving])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client || busy || !ready) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '')
    setError('')
    setBusy(true)
    try {
      if (factor) {
        const { error } = await client.auth.mfa.challengeAndVerify({
          factorId: factor.id,
          code: value('code'),
        })
        if (error) return setError('Check the latest six-digit code and try again.')
        if (link) return setFactor(undefined)
      }
      if (link) {
        if (value('password') !== value('repeat')) return setError('Passwords must match.')
        const { error } = await client.auth.updateUser({ password: value('password') })
        if (error?.code === 'same_password')
          return setError('Choose a password different from your current password.')
        if (error)
          return setError(
            'Unable to save this password. Try a different password or check your connection.',
          )
        return logout('Password saved. Sign in here with your new password.')
      }
      const account = factor
        ? await readAccess(client)
        : await signIn(client, value('email'), value('password'))
      if (!factor) changed()
      dismiss()
      if (account.role === 'mfa') setFactor(await challenge(client, shop.displayName))
      else {
        setFirstSignIn(!!factor?.qr)
        setFactor(undefined)
        setMember(account)
      }
    } catch {
      if (!factor && !link) logout('Unable to sign in. Check your account and connection.')
      else setError('Unable to verify your account. Try again.')
    } finally {
      setBusy(false)
    }
  }
  if (leaving !== undefined)
    return (
      <OpeningShop error={logoutFailed ? publicError(503) : ''} retry={() => logout(leaving)} />
    )
  if (boot !== 'ready')
    return (
      <OpeningShop
        error={boot === 'retry' ? publicError(503) : ''}
        retry={() => setBoot('checking')}
      />
    )
  if (member?.trialExpired)
    return (
      <main className="login">
        <aside>
          <Brand placement="welcome" />
        </aside>
        <section>
          <div className="auth">
            <h1>{member.paidUntil ? 'Your subscription has ended' : 'Your trial has ended'}</h1>
            {member.paymentPlan && (
              <p>
                <strong>
                  {member.paymentPlan.cycle === 'annual' ? 'Annual' : 'Monthly'} plan ·{' '}
                  {formatLkr(member.paymentPlan.amountCents)}
                </strong>
              </p>
            )}
            <p>
              Contact BeautyLedger to {member.paidUntil ? 'renew' : 'activate'} the plan for{' '}
              {shop.displayName}.
            </p>
            <a href="https://beautyledger.app/contact" rel="noreferrer">
              Contact BeautyLedger
            </a>
            <button className="primary" onClick={() => logout()}>
              Sign out
            </button>
          </div>
        </section>
      </main>
    )
  if (member?.role === 'staff' && client)
    return (
      <Suspense fallback={<main role="status">Opening your workspace…</main>}>
        <StaffWorkspace client={client} me={member} logout={logout} />
      </Suspense>
    )
  if (member?.role === 'admin' && client)
    return (
      <Workspace
        client={client}
        me={member}
        logout={logout}
        firstSignIn={firstSignIn}
        refreshAccess={() => refreshAccess.current?.()}
      />
    )
  function title() {
    if (linkStatus === 'invalid') return 'Link unavailable'
    if (factor?.qr) return 'Set up verification'
    if (factor) return link ? 'Verify your identity' : 'Verify your sign-in'
    if (link === 'recovery') return 'Reset your password'
    if (link === 'invite') return 'Set your password'
    return 'Sign in'
  }
  return (
    <main className="login">
      <aside>
        <Brand placement="welcome" />
        <p>{shop.displayName}</p>
      </aside>
      <section>
        <form className="auth" onSubmit={submit} key={factor?.id}>
          <div className="eyebrow">
            <LockKeyhole size={16} />
            {link === 'invite'
              ? 'Employee invitation'
              : link
                ? 'Account recovery'
                : factor
                  ? 'Studio administration'
                  : staffPage
                    ? 'Staff workspace'
                    : 'Staff and administrators'}
          </div>
          <strong>{shop.displayName}</strong>
          <h1>{title()}</h1>
          {notice && (
            <div className="notice">
              <p role="status">{notice}</p>
              <button type="button" onClick={dismiss}>
                Dismiss
              </button>
            </div>
          )}
          {shop.environment !== 'production' && (
            <p>Test environment. Use fictional client details only.</p>
          )}
          {client && linkStatus === 'checking' && <p role="status">Checking your link…</p>}
          {linkStatus === 'invalid' && (
            <p role="alert">This email link is invalid or has expired. Request a new link.</p>
          )}
          {ready && factor && (
            <>
              {factor.qr && (
                <>
                  <p>Scan with your authenticator app or enter this setup key.</p>
                  <img width="180" alt="Authenticator setup code" src={factor.qr} />
                  <code>{factor.secret}</code>
                </>
              )}
              <label>
                Authenticator code
                <input
                  name="code"
                  autoFocus
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                />
              </label>
            </>
          )}
          {ready && !factor && (
            <>
              {!link && (
                <label>
                  Email
                  <input
                    type="email"
                    name="email"
                    required
                    placeholder="you@example.com"
                    autoComplete="username"
                  />
                </label>
              )}
              <label>
                {link ? 'New password' : 'Password'}
                <div className="password">
                  <input
                    name="password"
                    type={show ? 'text' : 'password'}
                    autoComplete={link ? 'new-password' : 'current-password'}
                    minLength={link ? minPasswordLength : 1}
                    placeholder={
                      link ? `At least ${minPasswordLength} characters` : 'Enter your password'
                    }
                    required
                  />
                  <button
                    type="button"
                    aria-label={show ? 'Hide password' : 'Show password'}
                    onClick={() => setShow(!show)}
                  >
                    {show ? <EyeOff /> : <Eye />}
                  </button>
                </div>
              </label>
              {link && (
                <label>
                  Confirm password
                  <input
                    name="repeat"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={minPasswordLength}
                  />
                </label>
              )}
            </>
          )}
          {!client && <p role="alert">Shop connection unavailable. Reload to try again.</p>}
          {error && <p role="alert">{error}</p>}
          {ready && (
            <button className="primary" disabled={busy || !client}>
              {busy ? 'Please wait…' : factor ? 'Verify' : link ? 'Save password' : 'Sign in'}
              <ArrowRight size={17} />
            </button>
          )}
          {!factor && !link && (
            <button
              type="button"
              onClick={async () => {
                const email = prompt('Account email')
                if (email && client) {
                  await client.auth.recover(email)
                  setError('If this account is eligible, check your email.')
                }
              }}
            >
              Forgot password?
            </button>
          )}
          {(factor || link) && (
            <button type="button" onClick={() => logout()}>
              Back to sign in
            </button>
          )}
        </form>
      </section>
    </main>
  )
}
function App() {
  const [state, set] = useState({ key: 0, notice: '' })
  const navigate = useNavigate()
  useEffect(() => {
    // Opening a root recovery link on the sign-in page can change only the fragment.
    // Give that callback a fresh client just like a full /welcome request.
    function receiveLink() {
      if (location.hash && passwordLink(location))
        set((current) => ({ key: current.key + 1, notice: '' }))
    }
    window.addEventListener('hashchange', receiveLink)
    return () => window.removeEventListener('hashchange', receiveLink)
  }, [])
  return (
    <Portal
      key={state.key}
      restore={state.key === 0}
      notice={state.notice}
      dismiss={() => set((current) => ({ ...current, notice: '' }))}
      reset={(notice) => {
        void navigate('/', { replace: true })
        set((current) => (current.key === state.key ? { key: current.key + 1, notice } : current))
      }}
    />
  )
}
function ShopPortal() {
  const [shop, setShop] = useState<Shop>()
  const [error, setError] = useState('')
  const [retry, reload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10000)
    let active = true
    setError('')
    fetch('/api/shop-config', { cache: 'no-store', redirect: 'error', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          if (active) setError(publicError(res.status))
          return
        }
        const value = validateShop(
          await res.json(),
          import.meta.env.DEV ? 'local' : import.meta.env.VITE_ENVIRONMENT || 'local',
        )
        if (!active) return
        document.title = value.displayName + ' · ' + appName
        const accent = accentColors(value.branding.accentColor)
        document.documentElement.style.setProperty('--accent', accent.text)
        document.documentElement.style.setProperty('--focus', accent.focus)
        setShop(value)
      })
      .catch(() => {
        if (active) setError(publicError(503))
      })
      .finally(() => clearTimeout(timer))
    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [retry])
  return shop ? (
    <ShopContext.Provider value={shop}>
      <App />
    </ShopContext.Provider>
  ) : (
    <OpeningShop error={error} retry={() => reload(retry + 1)} />
  )
}
function OpeningShop({ error, retry }: { error: string; retry: () => void }) {
  return (
    <main className="login">
      <aside>
        <ProductLogo welcome />
      </aside>
      <section>
        <div className="auth">
          <h1>{appName}</h1>
          <p role="status">{error || 'Opening your shop…'}</p>
          {error && (
            <button className="primary" onClick={retry}>
              Retry
            </button>
          )}
        </div>
      </section>
    </main>
  )
}
const StaffWorkspace = lazy(() => import('./StaffWorkspace'))
const Operator = lazy(async () => ({ default: (await import('./Operator')).Operator }))
if (typeof document !== 'undefined') {
  const operator = location.hostname.startsWith('admin.')
  const routes = operator
    ? webRoutes(
        operatorPaths,
        <Suspense fallback={<main>Opening {appName}…</main>}>
          <Operator />
        </Suspense>,
      )
    : webRoutes({ ...salonPaths, ...staffPaths }, <ShopPortal />)
  createRoot(document.getElementById('root')!).render(
    <RouterProvider router={createBrowserRouter(routes)} />,
  )
}
