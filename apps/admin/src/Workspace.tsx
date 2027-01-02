import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type FormEvent,
  type RefObject,
  type ReactNode,
} from 'react'
import { Navigate, useLocation, useNavigate, useNavigationType } from 'react-router'
import {
  Destination,
  matchesDestination,
  readTarget,
  salonPaths,
  salonURL,
  usePage,
  type Section,
} from './navigation'
import { useExpenseDraft } from './AddExpense'
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  Compass,
  ContactRound,
  LayoutGrid,
  LogOut,
  Mail,
  MessageSquareText,
  Settings2,
  MapPin,
  Menu,
  Plus,
  ReceiptText,
  Users,
  Box,
  Wallet,
  ChartNoAxesColumn,
  FileText,
  Info,
  UserRound,
  X,
} from 'lucide-react'
import {
  team,
  profile,
  initials,
  timeLabel,
  summary,
  type Client,
  type Employee,
  type Member,
  type Profile,
} from '@beautyos/shared'
import { AppointmentsPage } from './Appointments'
import { CustomersPage } from './Customers'
import { Transactions } from './Transactions'
import { useShop } from './shop'
import { Brand } from './Brand'
import { CatalogPage } from './Catalog'
import { Reports, type ReportLink } from './Reports'
import { CashPage } from './CashPage'
import { ShopSettings, planDate } from './ShopSettings'
import { SmsPage } from './SmsPage'
import { SetupWizard } from './SetupWizard'
import { readProgress, rememberProgress, setupKey, type Progress } from './setupProgress'
import { ProductTour, stops } from './ProductTour'

const links = [
  ['Overview', LayoutGrid],
  ['Appointments', CalendarDays],
  ['Customers', Users],
  ['Catalog', Box],
  ['Employees', ContactRound],
  ['Bills & payments', ReceiptText],
  ['Expenses', FileText],
  ['Cash & bank', Wallet],
  ['Reports', ChartNoAxesColumn],
  ['SMS', MessageSquareText],
  ['Settings', Settings2],
  ['Setup & tour', Compass],
] as const
const compactMenu = () => window.matchMedia('(max-width: 980px)')
function watchMenu(change: () => void) {
  const query = compactMenu()
  query.addEventListener('change', change)
  return () => query.removeEventListener('change', change)
}

export function SalonMenu({
  menu,
  section,
  memberName,
  role,
  logout,
  children,
}: {
  menu: RefObject<HTMLDialogElement | null>
  section: string
  memberName: string
  role: Member['role']
  logout: () => void
  children: ReactNode
}) {
  const shop = useShop()
  const mobile = useSyncExternalStore(
    watchMenu,
    () => compactMenu().matches,
    () => false,
  )
  const navigation = (
    <>
      {children}
      <div className="foot">
        <p>
          <MapPin size={15} /> {shop.displayName}
        </p>
        <div className="me">
          <span className="avatar">{initials(memberName)}</span>
          <div>
            {memberName}
            <small>{role === 'staff' ? 'Staff' : 'Administrator'}</small>
          </div>
          <button title="Sign out" aria-label="Sign out" onClick={() => logout()}>
            <LogOut size={18} />
          </button>
        </div>
      </div>
    </>
  )
  return mobile ? (
    <aside className="mobile-bar">
      <div className="mobile-title">
        <strong>{shop.displayName}</strong>
        <small>{section}</small>
      </div>
      <button aria-label="Menu" aria-haspopup="dialog" onClick={() => menu.current?.showModal()}>
        <Menu size={19} /> <span>Menu</span>
      </button>
      <dialog className="salon-menu" ref={menu} aria-label="Salon menu">
        <div className="menu-heading">
          <Brand />
          <button aria-label="Close menu" onClick={() => menu.current?.close()}>
            <X size={20} />
          </button>
        </div>
        {navigation}
      </dialog>
    </aside>
  ) : (
    <aside>
      <Brand />
      {navigation}
    </aside>
  )
}

type Props = {
  me: Member
  client: Client
  logout: () => void
  refreshAccess: () => void
  firstSignIn?: boolean
}
export function Workspace(props: Props) {
  const shop = useShop()
  const section = usePage(salonPaths)
  const location = useLocation()
  if (!section) {
    const first = props.firstSignIn && !readProgress(setupKey(shop, props.me.id))
    return <Navigate replace to={salonPaths[first ? 'Setup & tour' : 'Overview']} />
  }
  const target = readTarget(section, location.search)
  const canonical = salonURL(section, target)
  if (!matchesDestination(location, canonical)) return <Navigate replace to={canonical} />
  return <Salon {...props} section={section} target={target} />
}

function Salon({
  me,
  client,
  logout,
  refreshAccess,
  section,
  target,
}: Props & { section: Section; target: ReportLink }) {
  const shop = useShop()
  const location = useLocation()
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const expenseDraft = useExpenseDraft()
  const menu = useRef<HTMLDialogElement>(null)
  const main = useRef<HTMLElement>(null)
  const key = setupKey(shop, me.id)
  const [progress, setProgress] = useState(() => readProgress(key))
  const [tour, setTour] = useState<number>()
  function remember(value: Progress) {
    setProgress(value)
    rememberProgress(key, value)
  }
  const [editor, edit] = useState<Employee | null>()
  const [employees, setTeam] = useState<Employee[]>()
  const memberName = employees?.find((person) => person.id === me.id)?.name ?? me.name
  const [counts, setCounts] = useState<ReturnType<typeof summary.parse>>()
  const [message, notify] = useState('')
  const [refresh, reload] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      const [overview, roster] = await Promise.all([
        client.rpc('owner_summary'),
        client.rpc('list_employees'),
      ])
      if (!active) return
      if (overview.error || roster.error) throw Error()
      setCounts(summary.parse(overview.data))
      setTeam(team.parse(roster.data))
    }
    load().catch(() => {
      if (active) {
        setTeam(undefined)
        setCounts(undefined)
        notify('Could not load the team. Check your connection and refresh.')
      }
    })
    return () => {
      active = false
    }
  }, [refresh, client, section])

  // Positions belong to the originating entry and only to this signed-in shell.
  const returns = useRef(new Map<string, NonNullable<ReportLink['source']>>())
  const link = returns.current.get(location.key) ?? target
  const source = returns.current.get(location.state?.from)
  function resetPage() {
    menu.current?.close()
    if (!main.current?.contains(document.activeElement)) {
      main.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }
    edit(undefined)
    notify('')
  }
  const previous = useRef(location)
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = location
    if (
      before.key === location.key ||
      (before.pathname === location.pathname &&
        navigationType === 'REPLACE' &&
        (section === 'Overview' || section === 'Reports'))
    )
      return
    resetPage()
    if (navigationType === 'POP' || (tour !== undefined && stops[tour].page !== section))
      setTour(undefined)
  }, [location, navigationType, section, tour])
  function repeat() {
    resetPage()
    setTour(undefined)
    reload((r) => r + 1)
  }
  function go(page: Section, next: ReportLink = {}, stop?: number) {
    const to = salonURL(page, next)
    if (to === location.pathname + location.search) return repeat()
    if (next.source) returns.current.set(location.key, next.source)
    setTour(stop)
    void navigate(to, { state: next.source ? { from: location.key } : null })
  }
  function visitStop(index: number) {
    const page = stops[index].page
    if (page === section) setTour(index)
    else go(page, {}, index)
  }
  function closeTour() {
    setTour(undefined)
    main.current?.focus({ preventScroll: true })
  }
  const guide = tour !== undefined && stops[tour].page === section && (
    <ProductTour index={tour} move={visitStop} close={closeTour} />
  )
  const reportReturn = source && {
    name: source.section === 'Overview' ? 'Overview' : source.topic,
    back: () => void navigate(-1),
  }
  return (
    <div className="shell">
      <SalonMenu
        menu={menu}
        section={section}
        memberName={memberName}
        role={me.role}
        logout={logout}
      >
        <nav aria-label="Salon">
          {links.map(([name, Icon]) => (
            <Destination
              key={name}
              current={section === name}
              to={salonPaths[name]}
              onVisit={
                source?.section === name
                  ? reportReturn?.back
                  : section === name && !target.record
                    ? repeat
                    : undefined
              }
            >
              <Icon size={18} />
              {name}
            </Destination>
          ))}
        </nav>
      </SalonMenu>
      <main ref={main} tabIndex={-1}>
        {(me.trialEndsAt || me.paidUntil) &&
          (section === 'Overview' || section === 'Setup & tour') && (
            <p className="plan-notice">
              <span>
                {me.paidUntil ? 'Subscription paid until' : 'Free trial ends on'}{' '}
                {planDate.format(new Date(me.paidUntil ?? me.trialEndsAt!))} (Sri Lanka time).
              </span>
              <Destination to={salonPaths.Settings}>View payment plan</Destination>
            </p>
          )}
        {section === 'Setup & tour' ? (
          <SetupWizard
            client={client}
            memberId={me.id}
            employees={employees}
            teamError={!!message}
            reloadTeam={() => {
              notify('')
              setTeam(undefined)
              reload((value) => value + 1)
            }}
            employeeForm={(employee, done) => (
              <Editor client={client} me={me} employee={employee} done={done} />
            )}
            progress={progress}
            remember={remember}
            exit={() => go('Overview')}
            tour={() => visitStop(0)}
          />
        ) : section === 'Appointments' ? (
          <AppointmentsPage
            initialDay={target.day}
            key={target.day}
            client={client}
            source={reportReturn}
            guide={guide}
          />
        ) : section === 'Customers' ? (
          <CustomersPage client={client} />
        ) : section === 'Bills & payments' || section === 'Expenses' ? (
          <Transactions
            initialRecord={target.record}
            source={reportReturn}
            expenseDraft={expenseDraft}
            closeRecord={() => void navigate(salonPaths[section], { replace: true })}
            key={target.record ?? section}
            client={client}
            kind={section === 'Expenses' ? 'expenses' : 'bills'}
          />
        ) : section === 'Catalog' ? (
          <CatalogPage client={client} guide={guide} />
        ) : section === 'Settings' ? (
          <ShopSettings client={client} me={me} refreshAccess={refreshAccess} />
        ) : section === 'SMS' ? (
          <SmsPage client={client} />
        ) : section === 'Cash & bank' ? (
          <CashPage
            key={target.day}
            initialDay={target.day}
            client={client}
            source={reportReturn}
          />
        ) : section === 'Overview' || section === 'Reports' ? (
          <>
            {guide}
            <Reports
              key={section}
              client={client}
              overview={section === 'Overview'}
              link={link}
              setView={(view) => {
                void navigate(salonURL(section, view) + location.hash, { replace: true })
              }}
              go={(page, target) => {
                const followTour =
                  tour !== undefined &&
                  stops[tour].target === 'report' &&
                  page === 'Reports' &&
                  target?.topic === 'Summary'
                go(page, target, followTour ? tour + 1 : undefined)
              }}
              onMonthly={
                tour !== undefined && stops[tour].target === 'monthly'
                  ? () => visitStop(tour + 1)
                  : undefined
              }
            />
            {section === 'Overview' && (
              <section className="panel">
                <h2>Team access</h2>
                {counts && (
                  <div className="metrics">
                    {[
                      ['Active employees', counts.active],
                      ['Linked accounts', counts.accounts],
                      ['Awaiting invitation', counts.pending],
                    ].map(([name, count]) => (
                      <Destination key={name} to={salonPaths.Employees}>
                        {name}
                        <b>{count}</b>
                      </Destination>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        ) : editor !== undefined ? (
          <Editor
            me={me}
            client={client}
            employee={editor}
            done={(msg) => {
              repeat()
              notify(msg)
            }}
          />
        ) : (
          <>
            <header>
              <h1>Employees</h1>
              <button
                className="primary"
                onClick={() => {
                  notify('')
                  edit(null)
                }}
              >
                <Plus size={18} /> Invite employee
              </button>
            </header>
            <section className="panel">
              <h2>Studio team</h2>
              <div className="row heading">
                <span>Employee</span>
                <span>Job</span>
                <span>Typical shift</span>
                <span>Access</span>
              </div>
              {employees?.map((person) => (
                <button
                  className="row"
                  key={person.id}
                  onClick={() => {
                    edit(person)
                    notify('')
                  }}
                >
                  <strong>
                    <span className="avatar">{initials(person.name)}</span>
                    {person.name}
                  </strong>
                  <span>{person.job}</span>
                  <span>
                    {timeLabel(person.start)} – {timeLabel(person.end)}
                  </span>
                  <span>
                    <em>
                      {!person.active
                        ? 'Inactive'
                        : person.role === 'none'
                          ? 'No login'
                          : !person.linked
                            ? 'Invite pending'
                            : person.role === 'admin'
                              ? 'Administrator'
                              : 'Staff'}
                    </em>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
              <p className="hint">
                <Info size={16} /> Employees without a login can still have working hours.
              </p>
            </section>
          </>
        )}
        {message && section !== 'Setup & tour' && (
          <p role="status" className="hint">
            {message}
            <button onClick={() => go(section)}>Refresh</button>
          </p>
        )}
      </main>
    </div>
  )
}

function Editor({
  client,
  me,
  employee,
  done,
}: {
  client: Client
  me: Member
  employee: Employee | null
  done: (message: string) => void
}) {
  const [draft, set] = useState<Profile>(
    employee ?? {
      role: 'staff',
      email: null,
      name: '',
      job: '',
      start: '10:00',
      end: '19:00',
      active: true,
    },
  )
  const [saving, wait] = useState(false)
  const [reset, setReset] = useState<'idle' | 'sending' | 'sent' | 'limited' | 'denied' | 'failed'>(
    'idle',
  )
  const busy = saving || reset === 'sending'
  const [error, report] = useState('')
  const attempt = useRef({ json: '', key: '' })
  const own = me.id === employee?.id
  const inviting = draft.active && draft.role !== 'none' && !employee?.linked
  const canReset =
    employee?.active &&
    employee.linked &&
    employee.role === 'staff' &&
    employee.email &&
    draft.active &&
    draft.role === 'staff'
  async function sendReset() {
    if (!canReset || busy || reset === 'sent') return
    setReset('sending')
    try {
      const { data, error, response } = await client.functions.invoke('invite-employee', {
        body: { employee: employee.id, action: 'reset-password' },
      })
      if (response?.status === 429) return setReset('limited')
      if (response?.status === 403) return setReset('denied')
      setReset(!error && data?.sent === true ? 'sent' : 'failed')
    } catch {
      setReset('failed')
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const parsed = profile.safeParse(draft)
    if (!parsed.success) return report(parsed.error.issues[0].message)
    const json = JSON.stringify(parsed.data)
    if (attempt.current.json !== json) attempt.current = { json, key: crypto.randomUUID() }
    wait(true)
    report('')
    try {
      const { error, data } = await client.rpc('save_employee', {
        request_key: attempt.current.key,
        profile: parsed.data,
      })
      if (error || !data)
        return report(
          error?.code === '23505'
            ? 'This email already belongs to a team member.'
            : error?.code === '40001'
              ? 'This profile changed. Go back and reopen it.'
              : 'Save could not be confirmed. Check the connection and retry.',
        )
      if (inviting) {
        const sent = await client.functions
          .invoke('invite-employee', { body: { employee: data } })
          .catch(() => null)
        if (!sent?.data?.sent)
          return done(
            'Employee saved. Invitation unconfirmed. Check the profile and retry if pending.',
          )
      }
      done(inviting ? 'Invitation sent.' : 'Profile saved.')
    } catch {
      report('Check your connection and try again.')
    } finally {
      wait(false)
    }
  }
  const permissions =
    draft.role === 'admin'
      ? [
          'Manage employees and access',
          'Verify transfers and issue refunds',
          'Close the drawer and view reports',
        ]
      : [
          'Create and adjust bills',
          'Record payments and expenses',
          'Book appointments',
          'Submit a cash count',
        ]
  return (
    <>
      <header>
        <h1>{employee ? 'Employee profile' : 'Invite employee'}</h1>
        <button onClick={() => done('')} disabled={busy}>
          <ArrowLeft size={17} />
          Back
        </button>
      </header>
      <div className="editor">
        <form className="panel" onSubmit={save}>
          <label>
            Name
            <input
              autoFocus
              required
              maxLength={100}
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            Email
            <input
              type="email"
              required={draft.role !== 'none'}
              disabled={!!employee?.email || draft.role === 'none'}
              maxLength={254}
              value={draft.email ?? ''}
              onChange={(e) => set({ ...draft, email: e.target.value })}
            />
          </label>
          <label>
            Job
            <input
              required
              maxLength={80}
              value={draft.job}
              onChange={(e) => set({ ...draft, job: e.target.value })}
            />
          </label>
          <label>
            Access
            <select
              disabled={own}
              value={draft.role}
              onChange={(e) =>
                set({
                  ...draft,
                  role: e.target.value as Profile['role'],
                  email: e.target.value === 'none' ? null : draft.email,
                })
              }
            >
              <option value="staff">Staff</option>
              <option value="admin">Administrator</option>
              {!employee?.email && <option value="none">No login · Scheduling only</option>}
            </select>
          </label>
          <div className="times">
            {(['start', 'end'] as const).map((field) => (
              <label key={field}>
                Shift {field}
                <input
                  type="time"
                  required
                  value={draft[field]}
                  onChange={(e) => set({ ...draft, [field]: e.target.value })}
                />
              </label>
            ))}
          </div>
          {employee && !own && (
            <label className="toggle">
              <input
                type="checkbox"
                checked={draft.active}
                onChange={(e) => set({ ...draft, active: e.target.checked })}
              />
              Active employee
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            {saving ? 'Saving…' : inviting ? 'Send invitation' : 'Save changes'}
          </button>
        </form>
        <section className="panel">
          <h2>
            <UserRound size={18} />{' '}
            {draft.role === 'none'
              ? 'Scheduling only'
              : draft.role === 'admin'
                ? 'Administrator access'
                : 'Staff access'}
          </h2>
          {draft.active &&
            draft.role !== 'none' &&
            permissions.map((item) => (
              <p className="permission" key={item}>
                <Check size={18} />
                {item}
              </p>
            ))}
          <p className="hint">
            <Info size={18} />
            {!draft.active
              ? 'Saving will sign this employee out on every device. Their history will be preserved.'
              : draft.role === 'none'
                ? 'No invitation will be sent.'
                : draft.role === 'admin'
                  ? 'Administrators must verify sign-in with an authenticator app.'
                  : 'Staff can sign in on the salon website or in the staff app. Only administrators can verify transfers, close the drawer and manage employees.'}
          </p>
          {canReset && (
            <div className="staff-reset">
              <h2>Password reset</h2>
              <p>
                Send a link to <strong>{employee.email}</strong> so they can choose a new password.
              </p>
              <button type="button" onClick={sendReset} disabled={busy || reset === 'sent'}>
                <Mail size={17} />
                {reset === 'sending' ? 'Sending…' : 'Send password reset email'}
              </button>
              {reset === 'sent' && (
                <p role="status">
                  Reset email requested. Ask them to check their inbox and spam folder.
                </p>
              )}
              {reset === 'limited' && (
                <p role="alert">Too many requests. Wait a minute and try again.</p>
              )}
              {reset === 'denied' && (
                <p role="alert">Access changed. Reopen the profile and check staff access.</p>
              )}
              {reset === 'failed' && (
                <p role="alert">
                  Could not confirm the reset email. Check your connection and try again.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  )
}
