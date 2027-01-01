import { useRef, useState, type FormEvent } from 'react'
import {
  Check,
  CircleAlert,
  Circle,
  CircleDot,
  ListChecks,
  RotateCw,
  ArrowRight,
  ArrowUpRight,
  Rocket,
  Search,
} from 'lucide-react'
import { appName, slug, shopName } from '@beautyos/shared'
import { Destination, operatorPaths } from './navigation'
import {
  message,
  type Directory,
  type Update,
  type Session,
  type Release,
  type Setup,
} from './operatorApi'

const regions = { primary: 'This server' }
type Request = {
  name: string
  slug: string
  host: string
  action: string
  owner: string
  region: string
  environment: string
  handle?: string
  requestId: string
}
type Managed = { data: Directory; busy: boolean; update: Update }
export function AddShop({
  api,
  data,
  busy,
  update,
  finish,
}: Managed & { api: Session; finish: () => void }) {
  const [action, change] = useState('create')
  const manual = action === 'manual'
  const [mode, setMode] = useState('adopt')
  const [address, setAddress] = useState('')
  const [custom, setCustom] = useState(false)
  const [review, show] = useState<{ request: Request; cost: string }>()
  const [error, fail] = useState('')
  const [loading, wait] = useState(false)
  const host = address + '.' + data.base
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    fail('')
    if (review) {
      try {
        await update(
          { request: review.request, confirm: review.request.host },
          review.request.host + ' added to the setup queue.',
        )
        finish()
      } catch (err) {
        fail(message(err))
      }
      return
    }
    const values = new FormData(e.currentTarget)
    const field = (key: string) => String(values.get(key) ?? '').trim()
    if (!shopName.safeParse(field('name')).success)
      return fail('Enter a valid shop name without angle brackets.')
    if (!slug.safeParse(address).success)
      return fail(
        'Choose an available, non-reserved subdomain with letters, digits or internal hyphens.',
      )
    const request: Request = {
      action: manual ? mode : action,
      name: field('name'),
      slug: address,
      host,
      owner: field('owner'),
      region: field('region'),
      environment: data.environment,
      requestId: crypto.randomUUID(),
      ...(action !== 'create' ? { handle: field('ref') } : {}),
    }
    wait(true)
    try {
      const { cost } = await api.post<{ cost: string }>({ request })
      show({ request, cost })
    } catch (err) {
      fail(message(err))
    } finally {
      wait(false)
    }
  }
  return (
    <form onSubmit={submit}>
      <fieldset disabled={loading || !!review || busy} hidden={!!review}>
        <label>
          Shop name
          <input
            name="name"
            placeholder="Orchid Salon"
            required
            maxLength={80}
            onChange={(e) => {
              if (!custom)
                setAddress(
                  e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')
                    .slice(0, 48)
                    .replace(/^-|-$/g, ''),
                )
            }}
          />
        </label>
        <label>
          Subdomain
          <input
            name="slug"
            required
            maxLength={48}
            placeholder="orchid-salon"
            value={address}
            onChange={(e) => {
              setCustom(true)
              setAddress(e.target.value.toLowerCase())
            }}
          />
          <span>{address ? host : 'Your shop address will end in .' + data.base}</span>
        </label>
        <label>
          Owner email
          <input
            type="email"
            name="owner"
            maxLength={254}
            required
            placeholder="owner@example.com"
          />
        </label>
        <div className="op-fields">
          <label>
            Region
            <select name="region">
              {Object.entries(regions).map(([key, name]) => (
                <option value={key} key={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Project
            <select
              name="action"
              value={action}
              onChange={(e) => {
                change(e.target.value)
                setMode('adopt')
                fail('')
              }}
            >
              <option value="create">Create new on this server</option>
              <option value="adopt">Use existing</option>
              <option value="manual">Connect manually</option>
            </select>
          </label>
        </div>
        {manual && (
          <>
            <label>
              Project setup
              <select
                name="projectSetup"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value)
                  fail('')
                }}
              >
                <option value="fresh">Fresh Project</option>
                <option value="adopt">Existing Project</option>
              </select>
            </label>
            <p className="op-note">
              {mode === 'fresh'
                ? `Install ${appName} in an empty approved PostgreSQL database. The worker checks approval and project contents before setup, then invites the owner.`
                : `Connect a project that already has ${appName}. The worker verifies the existing owner, database and approval. No invitation is sent.`}
            </p>
          </>
        )}
        {action !== 'create' && (
          <label>
            Server-approved connection handle
            <input name="ref" required maxLength={48} />
            <span>Never enter a password or a connection URL.</span>
          </label>
        )}
      </fieldset>
      {review && (
        <>
          <h3>Review setup</h3>
          <dl className="op-facts">
            <dt>Shop name</dt>
            <dd>{review.request.name}</dd>
            <dt>Address</dt>
            <dd>{review.request.host}</dd>
            <dt>Owner</dt>
            <dd>{review.request.owner}</dd>
            <dt>Region</dt>
            <dd>{review.request.region}</dd>
            <dt>Environment</dt>
            <dd>{review.request.environment}</dd>
            <dt>Project</dt>
            <dd>{review.request.handle ?? 'Create new'}</dd>
          </dl>
          <p className="op-note">{review.cost}</p>
        </>
      )}
      {error && (
        <p className="op-error" role="alert">
          {error}
        </p>
      )}
      <div className="op-actions">
        {review && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              show(undefined)
              fail('')
            }}
          >
            Edit details
          </button>
        )}
        <button className="primary" disabled={loading || busy}>
          {review ? 'Confirm and queue' : loading ? 'Checking…' : 'Review setup'}
          <ArrowRight size={16} />
        </button>
      </div>
    </form>
  )
}

const steps: Record<string, string> = {
  reserved: 'Reserved',
  authorized: 'Approved',
  roles: 'Roles',
  database: 'Database',
  schema: 'Schema',
  storage: 'Storage',
  welcome: 'Welcome',
  invitation: 'Owner invite',
  reactivate: 'Revalidating',
  complete: 'Published',
}
type View = { data: Directory; showShop: (id: string) => void }
export function SetupQueue({ data, showShop, update, busy }: View & Managed) {
  const local = data.environment === 'local'
  const [error, fail] = useState('')
  const [cancel, confirm] = useState('')
  async function action(job: Setup, remove = false) {
    fail('')
    try {
      await update(
        remove ? { cancel: job.id } : { retry: job.id },
        remove ? 'Request cancelled.' : 'Request queued for retry.',
      )
      confirm('')
    } catch (e) {
      fail(message(e))
    }
  }
  if (!data.jobs.length)
    return (
      <div className="op-box op-empty">
        <ListChecks size={30} />
        <h2>No setup requests</h2>
        <p>Use Add shop to register a new salon or connect a verified project.</p>
      </div>
    )
  return (
    <div className="op-stack">
      {local && (
        <p className="op-note">
          The local worker sets up isolated test databases and captures invitations locally.
        </p>
      )}
      {error && (
        <p role="alert" className="op-error">
          {error}
        </p>
      )}
      {[...data.jobs].reverse().map((job) => (
        <article key={job.id} className="op-box op-job">
          <div className="op-line">
            <div>
              <h2>{job.name}</h2>
              {job.action === 'fresh' && <p>Fresh Project</p>}
              <p>
                {job.host} · {job.region} · {job.installationId ?? 'New project'}
              </p>
            </div>
            <span className={'op-badge ' + (job.failed ? 'failed' : job.step)}>
              {job.failed ? 'Failed at ' + steps[job.failed] : (steps[job.step] ?? job.step)}
            </span>
          </div>
          <ol>
            {Object.entries(steps)
              .filter(([key]) => {
                if (key === 'invitation') return job.action !== 'adopt'
                if (key === 'authorized') return job.action !== 'create'
                if (key === 'reactivate') return job.step === 'reactivate'
                return !['roles', 'database'].includes(key) || job.action === 'create'
              })
              .map(([key, label]) => {
                const state =
                  job.failed === key
                    ? 'failed'
                    : job.done.includes(key) || (key === 'complete' && job.step === key)
                      ? 'passed'
                      : job.step === key
                        ? 'current'
                        : 'waiting'
                const Icon = {
                  failed: CircleAlert,
                  passed: Check,
                  current: CircleDot,
                  waiting: Circle,
                }[state]
                return (
                  <li
                    key={key}
                    className={state}
                    aria-current={state === 'current' ? 'step' : undefined}
                  >
                    <Icon size={state === 'waiting' ? 13 : 16} />
                    {label}
                  </li>
                )
              })}
          </ol>
          {job.failed && (
            <p className="op-error">
              {job.reason} Resolve the failed step and verify any project creation or owner invite
              before retrying.
            </p>
          )}
          <div className="op-line op-job-footer">
            <div>
              <p>
                Request <code>{job.id}</code>
              </p>
              {job.step === 'complete' && job.action !== 'adopt' && (
                <p>
                  {job.invitationSent
                    ? 'Owner invitation accepted by mail server · ' +
                      new Date(job.invitationSent).toLocaleString()
                    : 'Owner invitation awaiting mail delivery'}
                </p>
              )}
            </div>
            {job.step === 'complete' ? (
              <Destination to={operatorPaths.Shops} onVisit={() => showShop(job.shopId)}>
                View shop
                <ArrowRight size={16} />
              </Destination>
            ) : job.failed ? (
              <button disabled={busy} onClick={() => action(job)}>
                <RotateCw size={15} />
                Retry setup
              </button>
            ) : job.step === 'reserved' && !job.done.length ? (
              cancel === job.id ? (
                <div className="op-row">
                  <button onClick={() => confirm('')}>Keep request</button>
                  <button disabled={busy} onClick={() => action(job, true)}>
                    Confirm cancellation
                  </button>
                </div>
              ) : (
                <button onClick={() => confirm(job.id)}>Cancel request</button>
              )
            ) : null}
          </div>
        </article>
      ))}
    </div>
  )
}
function MobileOutcome({ release, platform }: { release: Release; platform: 'android' | 'ios' }) {
  const value = release.mobile?.[platform]
  if (!value) return <>{release.changes.mobile ? 'Waiting' : 'Unchanged'}</>
  return (
    <>
      {value.route === 'none' ? '' : value.route === 'build' ? 'Build · ' : 'Update · '}
      {value.action}
      {value.installation === 'unknown' && value.route !== 'none' && (
        <small> · Device installation unknown</small>
      )}
      {value.id && <code>{value.id}</code>}
    </>
  )
}

export function Releases({ data, showShop }: View) {
  const [commit, choose] = useState('')
  const [query, filter] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  const history = [...data.releases].reverse()
  const term = query.trim().toLowerCase()
  const reports = term
    ? history.filter((r) => [r.commit, r.phase, r.attemptAt].join(' ').toLowerCase().includes(term))
    : history.slice(0, 5)
  const report =
    commit === 'current'
      ? undefined
      : (reports.find((r) => (r.id ?? r.commit) === commit) ?? reports[0])
  const targets = report
    ? Object.entries(report.targets).map(([ref, row]) => ({ ...row, ref }))
    : data.shops.map((s) => ({
        ref: s.installationId,
        host: s.host,
        status: s.status,
        schema: s.schema,
        current: s.schema,
      }))
  const controls = (
    <div className="op-line op-release-tools">
      <div className="op-search">
        <Search size={17} />
        <input
          ref={searchInput}
          type="search"
          aria-label="Search release history"
          placeholder="Search release history"
          value={query}
          onChange={(e) => {
            filter(e.target.value)
            choose('')
          }}
        />
      </div>
      {reports.length > 0 && (
        <select
          aria-label="Release commit"
          value={report?.id ?? report?.commit ?? 'current'}
          onChange={(e) => choose(e.target.value)}
        >
          {reports.map((r) => (
            <option key={r.id ?? r.commit} value={r.id ?? r.commit}>
              {r === history[0] ? 'Latest · ' : ''}
              {r.commit.slice(0, 12)}
            </option>
          ))}
          <option value="current">Current versions</option>
        </select>
      )}
    </div>
  )
  if (term && !reports.length)
    return (
      <div className="op-box op-release">
        {controls}
        <div className="op-empty">
          <Search size={24} />
          <h2 aria-live="polite">No matching releases</h2>
          <button
            onClick={() => {
              filter('')
              searchInput.current?.focus()
            }}
          >
            Clear search
          </button>
        </div>
      </div>
    )
  return (
    <div className="op-box op-release">
      {controls}
      {report ? (
        <>
          <div className="op-row">
            <Rocket size={19} />
            <h2>Release {report.commit.slice(0, 8)}</h2>
            <span className={'op-badge ' + report.phase}>{report.phase}</span>
          </div>
          {report.phase === 'failed' && (
            <p className="op-error">
              Stopped during {report.failedAt === 'publishing' ? 'publication' : 'shop checks'}.
              Review the failed step in GitHub Actions, fix the cause and rerun this commit.
            </p>
          )}
          <dl className="op-facts">
            <dt>Commit</dt>
            <dd>
              <code>{report.commit}</code>
            </dd>
            {report.runPath && (
              <>
                <dt>Workflow</dt>
                <dd>
                  <a target="_blank" rel="noreferrer" href={'https://github.com/' + report.runPath}>
                    Open GitHub Actions run <ArrowUpRight size={16} />
                  </a>
                </dd>
              </>
            )}
          </dl>
          <dl className="op-outcomes">
            <div>
              <dt>Web</dt>
              <dd>
                {report.web?.verified
                  ? 'Verified'
                  : report.web?.rollback === 'restored'
                    ? 'Previous version restored'
                    : report.web?.rollback === 'required'
                      ? 'Rollback required'
                      : report.changes.web
                        ? 'Awaiting verification'
                        : 'Unchanged'}
                {report.web?.url && <code>{report.web.url}</code>}
              </dd>
            </div>
            <div>
              <dt>API</dt>
              <dd>{report.api?.verified ? 'Verified' : 'Unverified'}</dd>
            </div>
            <div>
              <dt>Worker</dt>
              <dd>{report.worker?.verified ? 'Verified' : 'Unverified'}</dd>
            </div>
            <div>
              <dt>Android</dt>
              <dd>
                <MobileOutcome platform="android" release={report} />
              </dd>
            </div>
            <div>
              <dt>iOS</dt>
              <dd>
                <MobileOutcome platform="ios" release={report} />
              </dd>
            </div>
          </dl>
        </>
      ) : (
        <>
          <h2>{reports.length ? 'Current versions' : 'No releases recorded'}</h2>
          {!reports.length && (
            <p>
              {data.environment === 'local' ? 'Local demos do not publish builds. ' : ''}The last
              five releases appear here after the protected workflow runs.
            </p>
          )}
        </>
      )}
      <h3>{report ? 'Shop checks' : 'Shop versions'}</h3>
      {targets.length ? (
        <div className={report ? 'op-table op-checks' : 'op-table'}>
          {targets.map((row) => {
            const shop = data.shops.find(
              (s) => s.installationId === row.ref || s.shopId === row.ref,
            )
            return (
              <div key={row.ref}>
                <div>
                  {shop ? (
                    <Destination
                      className="op-link"
                      to={operatorPaths.Shops}
                      onVisit={() => showShop(shop.shopId)}
                    >
                      {shop.displayName}
                      <ArrowRight size={14} />
                    </Destination>
                  ) : (
                    row.host
                  )}
                  <p>
                    <code>{row.ref}</code>
                  </p>
                </div>
                <p>
                  Schema <code>{row.current ?? row.schema ?? 'unreported'}</code>
                </p>
                {!report && <p>{shop?.lastRelease?.slice(0, 8) ?? 'No release'}</p>}
                <span className={'op-badge ' + row.status}>{row.status}</span>
              </div>
            )
          })}
        </div>
      ) : (
        <p>No shops to report.</p>
      )}
    </div>
  )
}
