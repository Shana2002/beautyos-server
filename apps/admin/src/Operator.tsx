import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate, useNavigationType } from 'react-router'
import {
  Destination,
  operatorPaths,
  usePage,
  usePostingGuard,
  useSessionBoundary,
} from './navigation'
import {
  KeyRound,
  Database,
  CircleHelp,
  ListChecks,
  LogOut,
  Plus,
  RefreshCw,
  Rocket,
  Handshake,
  Store,
  X,
} from 'lucide-react'
import {
  localDemo,
  message,
  operatorSession,
  type Credentials,
  type Directory,
  type Session,
  type Update,
} from './operatorApi'
import { DatabaseMigrations } from './DatabaseMigrations'
import { ShopDirectory } from './ShopDirectory'
import { OperatorAffiliates } from './OperatorAffiliates'
import { AddShop, SetupQueue, Releases } from './OperatorWorkflows'
import { appName, endorsement } from '@beautyos/shared'
import { ProductLogo } from './Brand'
import { OperatorLoginForm, OperatorSignIn } from './OperatorLogin'
import './operator.css'

const pages = {
  Shops: Store,
  'Setup queue': ListChecks,
  Affiliates: Handshake,
  'Database migrations': Database,
  Releases: Rocket,
}
type Page = keyof typeof pages

export function Operator() {
  const navigate = useNavigate()
  const page = usePage(operatorPaths)
  const location = useLocation()
  const [login, enter] = useState<{ api: Session; data: Directory }>()
  const [busy, setBusy] = useState(false)
  const [notice, say] = useState('')
  const [canDemo, allowDemo] = useState(false)
  useEffect(() => {
    if (!localDemo || login) return
    const controller = new AbortController()
    void fetch('/api/operator-demo/available', { cache: 'no-store', signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((result) => {
        if (!controller.signal.aborted) allowDemo(result?.available === true)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [login])
  const changed = useSessionBoundary(!!login, () => enter(undefined))
  useEffect(() => {
    if (!login || login.api.demo) return
    const timer = setTimeout(() => enter(undefined), 20 * 60 * 1000)
    return () => clearTimeout(timer)
  }, [login])
  async function signIn(access?: string | Credentials) {
    const api = operatorSession(access, () => {
      enter((current) => (current?.api === api ? undefined : current))
    })
    setBusy(true)
    say('')
    try {
      const data = await api.read()
      if (data.operatorEmail) allowDemo(false)
      if (!api.demo) changed()
      enter({ api, data })
    } catch (e) {
      if (api.demo) allowDemo(false)
      throw e
    } finally {
      setBusy(false)
    }
  }
  if (login && (!page || location.hash || location.search))
    return <Navigate replace to={operatorPaths[page ?? 'Shops']} />
  if (login && page)
    return (
      <Panel
        api={login.api}
        page={page}
        initial={login.data}
        leave={(saved = false) => {
          changed()
          if (saved) {
            allowDemo(false)
            say('Operator login saved. Sign in with your email and password.')
          } else void login.api.post({ logout: true }).catch(() => {})
          enter(undefined)
          void navigate('/', { replace: true })
        }}
      />
    )
  return (
    <main className="login op-login">
      <aside>
        <ProductLogo welcome />
        <p>{endorsement}</p>
      </aside>
      <section>
        <OperatorSignIn signIn={signIn} busy={busy} demo={canDemo} notice={notice} />
      </section>
    </main>
  )
}

function Panel({
  api,
  page,
  initial,
  leave,
}: {
  api: Session
  page: Page
  initial: Directory
  leave: (saved?: boolean) => void
}) {
  const [data, setData] = useState(initial)
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const [selected, select] = useState<string>()
  const [modal, open] = useState<'guide' | 'add' | 'account'>()
  const [notice, say] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  usePostingGuard(!!modal && busy, true)
  const count = data.jobs.filter((j) => j.step !== 'complete').length
  function clear() {
    say('')
    setError('')
  }
  useLayoutEffect(() => {
    open(undefined)
    if (navigationType === 'POP') clear()
  }, [page, navigationType])
  async function refresh() {
    setBusy(true)
    setError('')
    say('')
    try {
      setData(await api.read())
      say('Directory refreshed.')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  const update: Update = async (body, success) => {
    setBusy(true)
    setError('')
    say('')
    try {
      await api.post(body)
      try {
        setData(await api.read())
      } catch {
        setError('Request accepted. Refresh to see the latest changes.')
      }
      say(success)
    } finally {
      setBusy(false)
    }
  }
  function showShop(id: string) {
    select(id)
    clear()
    void navigate(operatorPaths.Shops)
  }
  return (
    <div className="ops">
      <header className="op-bar">
        <div className="op-wrap op-toolbar">
          <ProductLogo />
          <nav aria-label="Operator">
            {(Object.keys(pages) as Page[]).map((name) => {
              const Icon = pages[name]
              return (
                <Destination
                  key={name}
                  current={page === name}
                  to={operatorPaths[name]}
                  onVisit={() => {
                    clear()
                    if (page !== name) void navigate(operatorPaths[name])
                  }}
                >
                  <Icon size={17} />
                  {name}
                  {name === 'Setup queue' && count > 0 && <span>{count}</span>}
                </Destination>
              )
            })}
          </nav>
          <div className="op-tools">
            <span className="op-env">{api.demo ? 'Local demo' : data.environment}</span>
            <button
              title="Refresh directory"
              aria-label="Refresh directory"
              onClick={refresh}
              disabled={busy}
            >
              <RefreshCw size={17} />
            </button>
            <button
              title="Operator guide"
              aria-label="Operator guide"
              onClick={() => open('guide')}
            >
              <CircleHelp size={19} />
            </button>
            {!api.demo && (
              <button
                title="Operator login"
                aria-label="Operator login"
                onClick={() => open('account')}
                disabled={busy}
              >
                <KeyRound size={18} />
              </button>
            )}
            <button title="Sign out" aria-label="Sign out" onClick={() => leave()}>
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>
      <main className="op-wrap">
        <div className="op-title">
          <div>
            <h1>{page}</h1>
            <p>
              {page === 'Shops'
                ? data.shops.length +
                  ' ' +
                  (data.shops.length === 1 ? 'shop' : 'shops') +
                  ' · ' +
                  data.shops.filter((s) => s.status === 'active').length +
                  ' active' +
                  (count ? ' · ' + count + ' in setup' : '')
                : page === 'Setup queue'
                  ? 'Track new shops and retry failed setup steps.'
                  : page === 'Affiliates'
                    ? 'Review applications, track referrals and record commission payouts.'
                    : page === 'Database migrations'
                      ? 'Check schema versions and review migration history across shops.'
                      : 'Check web, mobile and database updates across shops.'}
            </p>
          </div>
          {page === 'Database migrations' || page === 'Affiliates' ? (
            <button disabled={busy} onClick={refresh}>
              <RefreshCw size={16} />
              Refresh status
            </button>
          ) : page !== 'Releases' ? (
            <button className="primary" onClick={() => open('add')} disabled={busy}>
              <Plus size={18} />
              Add shop
            </button>
          ) : (
            <button onClick={() => open('guide')}>
              <CircleHelp size={17} />
              Release guide
            </button>
          )}
        </div>
        {data.tokenAccess && page === 'Shops' && (
          <div className="op-note op-line op-login-prompt">
            {data.operatorEmail
              ? 'Signed in with an operator token.'
              : 'Use an email and password for future sign-ins.'}
            <button onClick={() => open('account')} disabled={busy}>
              {data.operatorEmail ? 'Reset operator login' : 'Set up operator login'}
            </button>
          </div>
        )}
        {error && (
          <p className="op-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <div className="op-notice" role="status">
            {notice}
            <button aria-label="Dismiss" onClick={() => say('')}>
              <X size={16} />
            </button>
          </div>
        )}
        {page === 'Shops' ? (
          <ShopDirectory
            {...{ data, api, selected, select, update, busy }}
            releases={() => {
              clear()
              void navigate(operatorPaths.Releases)
            }}
            add={() => open('add')}
          />
        ) : page === 'Setup queue' ? (
          <SetupQueue {...{ data, showShop, update, busy }} />
        ) : page === 'Affiliates' ? (
          <OperatorAffiliates {...{ data, busy, update }} />
        ) : page === 'Database migrations' ? (
          <DatabaseMigrations {...{ data, busy, update }} />
        ) : (
          <Releases {...{ data, showShop }} />
        )}
      </main>
      {modal && (
        <Dialog
          title={
            modal === 'guide'
              ? 'Operator guide'
              : modal === 'account'
                ? data.operatorEmail
                  ? 'Operator login'
                  : 'Set up operator login'
                : 'Add shop'
          }
          close={() => open(undefined)}
          busy={busy}
        >
          {modal === 'guide' ? (
            <Guide local={data.environment === 'local'} />
          ) : modal === 'account' ? (
            <OperatorLoginForm
              {...{ api, data, busy, setBusy }}
              saved={() => leave(true)}
              cancel={() => open(undefined)}
            />
          ) : (
            <AddShop
              {...{ api, data, update, busy }}
              finish={() => {
                open(undefined)
                if (page !== 'Setup queue') void navigate(operatorPaths['Setup queue'])
              }}
            />
          )}
        </Dialog>
      )}
    </div>
  )
}

function Dialog({
  title,
  children,
  close,
  busy,
}: {
  title: string
  children: ReactNode
  close: () => void
  busy: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const opener = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="op-line">
        <h2 id="dialog-title">{title}</h2>
        <button className="op-quiet" disabled={busy} aria-label="Close" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  )
}
function Guide({ local }: { local: boolean }) {
  return (
    <div className="op-guide">
      {local && (
        <p className="op-note">
          Local shops persist across restarts. The local mail catcher holds invitations.
        </p>
      )}
      <h3>Operator login</h3>
      <p>
        Sign in with a one-time server token and choose Operator login to set up or reset your
        credentials. When signed in by email, enter your current password to make changes.
      </p>
      <h3>Register a shop</h3>
      <p>
        Choose Add shop. Enter the business details and review the domain, region and cost. Confirm
        once. Check Setup queue for the next step.
      </p>
      <h3>Update branding</h3>
      <p>
        Choose a shop and select Edit branding. Upload a salon logo or choose Use default to restore{' '}
        {appName}. Check the preview, name, accent color and receipt footer, then choose Save
        branding. Refresh the website or reconnect the staff app to see the changes.
      </p>
      <h3>Staff sign-in</h3>
      <p>
        In Shops, select the salon and copy the Staff web sign-in link under Access. Staff use their
        own email and password at that address.
      </p>
      <p>
        Download the QR or copy the shop code. In the {appName} staff app, scan or enter it. Confirm
        the shop name and sign in with a staff account.
      </p>
      <h3>Manage releases</h3>
      <p>
        Use the approved release branch in GitHub Actions. Review the staging checks before
        approving production. Open Releases to check each shop, web verification and mobile builds.
        If a step fails, resolve it and rerun the same commit in Actions.
      </p>
    </div>
  )
}
