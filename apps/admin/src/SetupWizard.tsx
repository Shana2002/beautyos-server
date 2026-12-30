import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Compass,
  Scissors,
  UserRound,
  Users,
} from 'lucide-react'
import {
  formatLkr,
  loadCatalog,
  timeLabel,
  type CatalogItem,
  type Client,
  type Employee,
} from '@beautyos/shared'
import { EditItem } from './Catalog'
import { useShop } from './shop'
import { steps, type Progress, type SetupStep } from './setupProgress'
import './onboarding.css'

type Props = {
  client: Client
  memberId: string
  employees?: Employee[]
  teamError: boolean
  reloadTeam: () => void
  employeeForm: (person: Employee | null, done: (message: string) => void) => ReactNode
  progress?: Progress
  remember: (value: Progress) => void
  exit: () => void
  tour: () => void
}

const labels = {
  profile: { title: 'Your profile and hours', Icon: UserRound },
  services: { title: 'Services and prices', Icon: Scissors },
  team: { title: 'Team access', Icon: Users },
}

export function SetupWizard({
  client,
  memberId,
  employees,
  teamError,
  reloadTeam,
  employeeForm,
  progress,
  remember,
  exit,
  tour,
}: Props) {
  const shop = useShop()
  const heading = useRef<HTMLHeadingElement>(null)
  const [step, select] = useState<SetupStep>()
  const [editing, edit] = useState<
    { service: CatalogItem | undefined } | { employee: Employee | null }
  >()
  const [message, notify] = useState('')
  const [services, setServices] = useState<CatalogItem[] | null>()
  const [version, refresh] = useState(0)
  useEffect(() => {
    let current = true
    loadCatalog(client).then(
      ({ items }) => {
        if (current) setServices(items.filter((i) => i.kind === 'service'))
      },
      () => {
        if (current) setServices(null)
      },
    )
    return () => {
      current = false
    }
  }, [client, version])
  useLayoutEffect(() => {
    if (!editing) heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [step, editing])

  const owner = employees?.find((employee) => employee.id === memberId)
  const others = employees?.filter((employee) => employee.active && employee.id !== memberId)
  const active = services?.filter((service) => service.active)
  const finished = progress === 'finished'
  const resume = steps.find((s) => s === progress)
  const index = step ? steps.indexOf(step) : -1

  function move(next?: SetupStep) {
    notify('')
    select(next)
    if (next && !finished) remember(next)
  }
  function leave() {
    if (!progress) remember('skipped')
    exit()
  }
  function reloadServices() {
    setServices(undefined)
    refresh((v) => v + 1)
  }
  function done(text = '') {
    edit(undefined)
    notify(text)
    if (!text) return
    if (step === 'services') reloadServices()
    else reloadTeam()
  }
  if (editing) {
    return (
      <>
        <p className="setup-context">
          Salon setup · Step {index + 1} of {steps.length} · {shop.displayName}
        </p>
        {'employee' in editing ? (
          employeeForm(editing.employee, done)
        ) : (
          <EditItem client={client} kind="service" current={editing.service} done={done} />
        )}
      </>
    )
  }

  const deferService = step === 'services' && !active?.length
  const summary = {
    profile: owner
      ? owner.name + ' · ' + timeLabel(owner.start) + ' – ' + timeLabel(owner.end)
      : teamError
        ? 'Profile unavailable'
        : 'Checking profile…',
    services: active
      ? active.length === 0
        ? 'No active services yet'
        : active.length + (active.length === 1 ? ' active service' : ' active services')
      : services === null
        ? 'Catalog unavailable'
        : 'Checking catalog…',
    team: others
      ? !others.length
        ? 'Only you so far'
        : others.length + (others.length === 1 ? ' other team member' : ' other team members')
      : teamError
        ? 'Team unavailable'
        : 'Checking team…',
  }

  function stepContent() {
    if (step === 'services') {
      if (services === undefined) return <p role="status">Checking the catalog…</p>
      if (services === null)
        return (
          <p role="alert">
            Could not load services. <button onClick={reloadServices}>Retry</button>
          </p>
        )
      return (
        <>
          <p>
            Set a price in LKR and a duration for each service. Select{' '}
            <strong>Active at checkout</strong> to make it available for bookings and bills.
          </p>
          <h2>{summary.services}</h2>
          {services.slice(0, 3).map((item) => (
            <button className="setup-row" key={item.id} onClick={() => edit({ service: item })}>
              <span>
                {item.name}
                <small>
                  {item.duration_min} min · {item.active ? 'Active' : 'Inactive'}
                </small>
              </span>
              <strong>{formatLkr(item.price_cents)}</strong>
              <ChevronRight size={17} />
            </button>
          ))}
          {services.length > 3 && <p>View all {services.length} services in Catalog.</p>}
          <button
            className={active?.length ? undefined : 'primary'}
            onClick={() => edit({ service: undefined })}
          >
            Add service
          </button>
        </>
      )
    }
    if (teamError || (employees && !owner))
      return (
        <p role="alert">
          Could not load your team. <button onClick={reloadTeam}>Retry</button>
        </p>
      )
    if (!owner || !others) return <p role="status">Loading your team…</p>
    if (step === 'profile')
      return (
        <>
          <p>
            Check how your name and usual shift will appear on the appointment schedule. Times use
            Asia/Colombo.
          </p>
          <dl>
            <div>
              <dt>Name</dt>
              <dd>{owner.name}</dd>
            </div>
            <div>
              <dt>Job</dt>
              <dd>{owner.job}</dd>
            </div>
            <div>
              <dt>Usual shift</dt>
              <dd>
                {timeLabel(owner.start)} – {timeLabel(owner.end)}
              </dd>
            </div>
          </dl>
          <button onClick={() => edit({ employee: owner })}>Edit profile</button>
        </>
      )
    return (
      <>
        <p>
          Invite staff to book visits and take payments. Choose <strong>No login</strong> for
          scheduling only. If you work alone, you can finish here.
        </p>
        <h2>{summary.team}</h2>
        {others.slice(0, 3).map((person) => (
          <button key={person.id} className="setup-row" onClick={() => edit({ employee: person })}>
            <span>
              {person.name}
              <small>
                {person.role === 'none'
                  ? 'Scheduling only'
                  : !person.linked
                    ? 'Invite pending'
                    : person.role === 'staff'
                      ? 'Staff'
                      : 'Administrator'}
              </small>
            </span>
            <ChevronRight size={17} />
          </button>
        ))}
        {others.length > 3 && <p>View the full team in Employees.</p>}
        <button onClick={() => edit({ employee: null })}>Invite employee</button>
      </>
    )
  }

  return (
    <div className="setup">
      <header>
        <h1 ref={heading} tabIndex={-1}>
          {step ? labels[step].title : finished ? 'Setup & tour' : 'Set up ' + shop.displayName}
        </h1>
        <button className="setup-exit" onClick={leave}>
          {step ? 'Finish later' : progress ? 'Go to overview' : 'Skip setup'}
        </button>
      </header>
      {step ? (
        <section className="setup-sheet panel">
          <div className="setup-progress">
            <span>
              Step {index + 1} of {steps.length} · {shop.displayName}
            </span>
            <progress aria-label="Setup progress" value={index + 1} max={steps.length} />
          </div>
          {message && (
            <p role="status" className="setup-saved">
              {message}
            </p>
          )}
          {stepContent()}
          <footer>
            <button onClick={() => move(steps[index - 1])}>
              <ArrowLeft size={17} /> Back
            </button>
            {step === 'team' ? (
              <button
                className="primary"
                onClick={() => {
                  remember('finished')
                  move()
                }}
              >
                Finish setup <Check size={17} />
              </button>
            ) : (
              <button
                className={deferService ? undefined : 'primary'}
                onClick={() => move(steps[index + 1])}
              >
                {deferService ? 'Do this later' : 'Continue'} <ArrowRight size={17} />
              </button>
            )}
          </footer>
        </section>
      ) : (
        <>
          <p>
            {finished
              ? 'Review your settings for ' +
                shop.displayName +
                ' or take a guided tour of the workspace.'
              : 'Check your hours, set prices and invite your team. Resume anytime from Setup & tour.'}
          </p>
          <section className="setup-sheet panel" aria-label="Salon setup">
            {steps.map((name) => {
              const { Icon, title } = labels[name]
              return (
                <button key={name} className="setup-row" onClick={() => move(name)}>
                  <Icon size={21} />
                  <span>
                    {title}
                    <small>{summary[name]}</small>
                  </span>
                  <ChevronRight size={18} />
                </button>
              )
            })}
            <footer>
              {!finished && (
                <button className="primary" onClick={() => move(resume ?? 'profile')}>
                  {resume ? 'Resume setup' : 'Start setup'} <ArrowRight size={17} />
                </button>
              )}
              <button
                className={finished ? 'primary' : undefined}
                onClick={() => {
                  if (!progress) remember('skipped')
                  tour()
                }}
              >
                <Compass size={18} /> Take a tour
              </button>
            </footer>
          </section>
        </>
      )}
    </div>
  )
}
