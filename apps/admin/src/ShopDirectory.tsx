import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowUpRight,
  ChevronRight,
  Copy,
  Check,
  Download,
  Palette,
  Upload,
  Search,
  Store,
  CalendarDays,
  Smartphone,
  Shield,
  Ban,
  LogOut,
  RefreshCw,
  ArrowRight,
} from 'lucide-react'
import { appName, branding, initials, logoFile, shopName } from '@beautyos/shared'
import { accentColors, luminance } from './branding'
import { prepareLogo } from './operatorLogo'
import { OperatorSms } from './OperatorSms'
import { ReceiptForm } from './OperatorAffiliates'
import { Destination, operatorPaths, staffPaths } from './navigation'
import {
  message,
  type Directory,
  type ShopEntry,
  type Update,
  type Session,
  type Subscription,
} from './operatorApi'

type Props = {
  data: Directory
  api: Session
  selected?: string
  select: (id: string) => void
  releases: () => void
  add: () => void
  busy: boolean
  update: Update
}
const accessActions = {
  active: [
    ['Rotate code', RefreshCw],
    ['Revoke sessions', LogOut],
    ['Suspend', Ban],
  ],
  suspended: [['Reactivate', Check]],
} as const

const trialLabels = {
  pending: 'Awaiting first sign-in',
  trial: 'Trial active',
  expired: 'Expired',
  paid: 'Paid',
}
const trialDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo',
  dateStyle: 'medium',
  timeStyle: 'medium',
})
function SubscriptionDetails({
  shop,
  busy,
  update,
}: {
  shop: ShopEntry
  busy: boolean
  update: Update
}) {
  const s = shop.subscription
  if (!s)
    return (
      <div className="op-subscription op-line">
        <h3>
          <CalendarDays size={18} />
          Subscription
        </h3>
        <p>No website subscription</p>
      </div>
    )
  const state: Record<Subscription['status'], string> = {
    pending: 'incomplete',
    trial: 'active',
    paid: 'active',
    expired: 'failed',
  }
  return (
    <section className="op-subscription" aria-label="Subscription">
      <div className="op-line">
        <h3>
          <CalendarDays size={18} />
          Subscription
        </h3>
        <span className={'op-badge ' + state[s.status]}>{trialLabels[s.status]}</span>
      </div>
      <div className="op-subscription-grid">
        <dl className="op-facts">
          <dt>Plan</dt>
          <dd>
            <strong>
              {s.plan === 'annual' ? 'Annual' : 'Monthly'} · {s.currency}{' '}
              {(s.amountCents / 100).toLocaleString('en-US')}
            </strong>
          </dd>
          <dt>Payment</dt>
          <dd>{s.paymentMode === 'demo' ? 'Demo · No charge' : s.payments + ' confirmed'}</dd>
          {s.paidUntil && (
            <>
              <dt>Paid until</dt>
              <dd>{trialDate.format(new Date(s.paidUntil))}</dd>
            </>
          )}
          {s.affiliateCode && (
            <>
              <dt>Affiliate</dt>
              <dd>
                <code>{s.affiliateCode}</code>
              </dd>
            </>
          )}
          <dt>SMS charges</dt>
          <dd>{s.smsIncluded ? 'Included' : 'Separate'}</dd>
          {s.owner && (
            <>
              <dt>Owner</dt>
              <dd>
                {s.owner.fullName}
                <br />
                {s.owner.email}
                <br />
                {s.owner.mobile}
              </dd>
            </>
          )}
        </dl>
        <dl className="op-facts">
          <dt>Registered</dt>
          <dd>{trialDate.format(new Date(s.registeredAt))}</dd>
          <dt>Trial start</dt>
          <dd>
            {s.trialStartedAt
              ? trialDate.format(new Date(s.trialStartedAt))
              : 'After owner verification'}
          </dd>
          <dt>Trial end</dt>
          <dd>
            {s.trialEndsAt
              ? trialDate.format(new Date(s.trialEndsAt))
              : '7 days after verification'}
          </dd>
          {s.billing && (
            <>
              <dt>Billing contact</dt>
              <dd>
                {s.billing.name}
                <br />
                {s.billing.email}
              </dd>
            </>
          )}
        </dl>
      </div>
      <p>Times in Sri Lanka · Accepted terms {s.termsVersion}</p>
      {s.owner && s.trialStartedAt && shop.status === 'active' && (
        <ReceiptForm
          key={shop.shopId + '-' + s.payments}
          {...{ busy, update }}
          amountCents={s.amountCents}
          shopId={shop.shopId}
          cycle={s.payments + 1}
        />
      )}
    </section>
  )
}

function Monogram({ shop }: { shop: ShopEntry }) {
  const [failed, setFailed] = useState<string>()
  const url = shop.branding.logoUrl
  if (url && url !== failed && shop.status === 'active')
    return (
      <img
        className="op-monogram"
        alt=""
        src={url}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(url)}
      />
    )
  const hex = shop.branding.accentColor
  return (
    <span
      className="op-monogram"
      aria-hidden="true"
      style={{
        backgroundColor: hex,
        color: luminance(hex) > 0.179 ? 'black' : 'white',
      }}
    >
      {initials(shop.displayName)}
    </span>
  )
}
export function ShopDirectory({ data, api, selected, select, releases, add, busy, update }: Props) {
  const [query, search] = useState('')
  const [status, setStatus] = useState('all')
  const [editingId, edit] = useState<string>()
  const shops = data.shops.filter(
    (s) =>
      (status === 'all' ||
        s.status === status ||
        (status === 'sms' && s.smsPending) ||
        s.subscription?.status === status ||
        s.subscription?.plan === status) &&
      [s.displayName, s.host, s.installationId, s.shopId, s.subscription?.owner?.email ?? ''].some(
        (value) => value.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )
  const shop = shops.find((s) => s.shopId === selected) ?? shops[0]
  const editing = !!shop && editingId === shop.shopId
  const searchInput = useRef<HTMLInputElement>(null)
  const selectedChoice = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) {
      edit(undefined)
      editButton.current?.focus()
    }
    wasEditing.current = editing
  }, [editing])
  useLayoutEffect(() => {
    if (shop?.shopId === selected)
      selectedChoice.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected, shop?.shopId])
  function clearFilters() {
    search('')
    setStatus('all')
    searchInput.current?.focus()
  }
  if (!data.shops.length)
    return (
      <div className="op-box op-empty">
        <Store />
        <h2>No shops registered</h2>
        <button onClick={add}>Set up your first shop</button>
      </div>
    )
  const local = data.environment === 'local'
  const shopURL =
    shop?.status === 'active'
      ? local
        ? 'http://' + shop.host + ':5173'
        : 'https://' + shop.host
      : undefined
  return (
    <div className="op-directory">
      <div className="op-list">
        <div className="op-filters">
          <div className="op-search">
            <Search size={17} />
            <input
              ref={searchInput}
              type="search"
              aria-label="Search shops"
              placeholder="Search shops"
              value={query}
              disabled={editing}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <select
            value={status}
            disabled={editing}
            aria-label="Shop status"
            onChange={(e) => setStatus(e.target.value)}
          >
            {['all', 'active', 'suspended', 'disabled', 'incomplete'].map((v) => (
              <option key={v} value={v}>
                {v === 'all' ? 'All statuses' : v[0].toUpperCase() + v.slice(1)}
              </option>
            ))}
            {!api.demo && <option value="sms">Pending SMS applications</option>}
            <optgroup label="Subscriptions">
              {Object.entries(trialLabels).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
              <option value="monthly">Monthly plan</option>
              <option value="annual">Annual plan</option>
            </optgroup>
          </select>
        </div>
        <div className="op-choices" aria-label="Shops" role="group">
          {shops.map((s) => (
            <button
              key={s.shopId}
              ref={s === shop ? selectedChoice : undefined}
              aria-pressed={s === shop}
              disabled={editing}
              onClick={() => select(s.shopId)}
            >
              <Monogram shop={s} />
              <span className="op-choice-name">
                <strong>{s.displayName}</strong>
                <span>{s.host}</span>
                {s.subscription && (
                  <span className="op-state">
                    {s.subscription.plan} · {trialLabels[s.subscription.status]}
                  </span>
                )}
                {s.smsPending && !api.demo && <span className="op-state">SMS review pending</span>}
                {s.status !== 'active' && (
                  <span className={'op-state ' + s.status}>{s.status}</span>
                )}
              </span>
              {s === shop && <ChevronRight size={16} />}
            </button>
          ))}
        </div>
      </div>
      {!shop ? (
        <div className="op-box op-empty">
          <Search size={24} />
          <h2 aria-live="polite">No matching shops</h2>
          <button onClick={clearFilters}>
            {status === 'all' ? 'Clear search' : 'Clear filters'}
          </button>
        </div>
      ) : (
        <section className="op-box op-details" key={shop.shopId}>
          <div className="op-identity">
            <Monogram shop={shop} />
            <div className="op-name">
              <div className="op-row">
                <h2>{shop.displayName}</h2>
                <span className={'op-badge ' + shop.status}>{shop.status}</span>
              </div>
              {shopURL ? (
                <a href={shopURL} target="_blank" rel="noreferrer">
                  {shop.host} <ArrowUpRight size={15} />
                </a>
              ) : (
                <p>{shop.host}</p>
              )}
            </div>
            {!editing && (shop.status === 'active' || shop.status === 'suspended') && (
              <button
                ref={editButton}
                disabled={busy}
                onClick={() => {
                  select(shop.shopId)
                  search('')
                  edit(shop.shopId)
                }}
              >
                <Palette size={17} />
                {shop.pendingBrand ? 'View branding' : 'Edit branding'}
              </button>
            )}
          </div>
          {editing ? (
            <BrandEditor
              shop={shop}
              local={local}
              busy={busy}
              close={() => edit(undefined)}
              update={update}
            />
          ) : (
            <>
              {shop.pendingBrand && (
                <p className="op-note">
                  {shop.pendingBrand.failed
                    ? 'Branding update failed. Open View branding to retry.'
                    : 'Branding update queued. Refresh after the worker runs.'}
                </p>
              )}
              <SubscriptionDetails {...{ shop, busy, update }} />
              <div className="op-overview">
                <div className="op-info">
                  <div className="op-line">
                    <h3>
                      <Store size={18} />
                      Shop details
                    </h3>
                    <Destination className="op-link" to={operatorPaths.Releases} onVisit={releases}>
                      View releases <ArrowRight size={15} />
                    </Destination>
                  </div>
                  <dl className="op-facts">
                    <dt>Revision</dt>
                    <dd>{shop.version}</dd>
                    <dt>Shop ID</dt>
                    <dd>
                      <code>{shop.shopId}</code>
                    </dd>
                    <dt>Installation</dt>
                    <dd>
                      <code>{shop.installationId}</code>
                    </dd>
                    <dt>Schema version</dt>
                    <dd>{shop.schema || (local ? 'Local demo' : 'Unreported')}</dd>
                    <dt>Last release</dt>
                    <dd>{shop.lastRelease?.slice(0, 8) || 'No releases yet'}</dd>
                  </dl>
                  <div className="op-brand-summary">
                    <h3>
                      <Palette size={18} />
                      Branding
                    </h3>
                    <dl className="op-facts">
                      <dt>Accent color</dt>
                      <dd>
                        <span
                          className="op-swatch"
                          style={{ backgroundColor: shop.branding.accentColor }}
                        />
                        {shop.branding.accentColor.toUpperCase()}
                      </dd>
                      <dt>Logo</dt>
                      <dd>{shop.branding.logoUrl ? 'Custom salon logo' : `${appName} default`}</dd>
                      <dt>Receipt footer</dt>
                      <dd>{shop.branding.receiptFooter || 'None'}</dd>
                    </dl>
                  </div>
                </div>
                <div className="op-activation">
                  <h3>
                    <Smartphone size={18} />
                    Mobile activation
                  </h3>
                  {shop.status === 'active' ? (
                    <Activation key={shop.version} shop={shop} api={api} />
                  ) : (
                    <p>Activation is unavailable while this shop is {shop.status}.</p>
                  )}
                </div>
              </div>
              {!api.demo && shop.status === 'active' && (shop.schema ?? '') >= '20261231000001' && (
                <OperatorSms shopId={shop.shopId} api={api} />
              )}
              {(shop.status === 'active' || shop.status === 'suspended') && (
                <div className="op-line op-access">
                  <div>
                    <h3>
                      <Shield size={18} />
                      Access
                    </h3>
                    <p>{shop.host}</p>
                    {shopURL && (
                      <a href={shopURL + staffPaths.Today} target="_blank" rel="noreferrer">
                        Staff web sign-in <ArrowUpRight size={15} />
                      </a>
                    )}
                  </div>
                  <div className="op-actions">
                    {accessActions[shop.status].map(([action, Icon]) => (
                      <button
                        key={action}
                        disabled={busy}
                        className={action === 'Suspend' ? 'op-danger' : undefined}
                        onClick={() => {
                          if (confirm(action + ' for ' + shop.displayName + '?'))
                            void update(
                              { manage: action, shopId: shop.shopId, version: shop.version },
                              'Shop updated.',
                            ).catch(() => alert('Refresh the shop and try again.'))
                        }}
                      >
                        <Icon size={16} />
                        {action}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  )
}

function Activation({ shop, api }: { shop: ShopEntry; api: Session }) {
  const [result, set] = useState<{ code: string; qr: string }>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [copied, show] = useState('')
  useEffect(() => {
    let active = true
    fail('')
    api
      .post<{ code: string; qr: string }>({ activation: shop.shopId })
      .then((value) => {
        if (active) set(value)
      })
      .catch((e) => {
        if (active) fail(message(e))
      })
    return () => {
      active = false
    }
  }, [shop.shopId, shop.version, api, attempt])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => show(''), 3000)
    return () => clearTimeout(timer)
  }, [copied])
  if (error)
    return (
      <>
        <p role="alert">{error}</p>
        <button onClick={() => retry(attempt + 1)}>Retry QR</button>
      </>
    )
  if (!result) return <p role="status">Loading QR code…</p>
  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      show('Copied')
    } catch {
      show('Select the code and copy it manually.')
    }
  }
  return (
    <>
      <p>Scan in the {appName} staff app or enter the shop code.</p>
      <img
        width="180"
        height="180"
        src={result.qr}
        alt={shop.displayName + ' activation QR code'}
      />
      <div className="op-code">
        <code>{result.code}</code>
        <button
          className="op-quiet"
          title="Copy shop code"
          aria-label="Copy shop code"
          onClick={() => copy(result.code)}
        >
          {copied === 'Copied' ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
      {copied && <p role="status">{copied}</p>}
      <a className="op-download" href={result.qr} download={`${appName}-${shop.slug}-QR.png`}>
        <Download size={16} />
        Download QR
      </a>
      <p className="op-caption">Staff sign-in is still required.</p>
    </>
  )
}

function LogoPreview({ url }: { url: string | null }) {
  const [unavailable, markUnavailable] = useState(false)
  if (!url) return <img src="/apple-touch-icon.png" alt={`${appName} default`} />

  if (unavailable)
    return <span role="alert">Logo unavailable. Choose another image or use the default.</span>
  return (
    <img
      alt="Shop logo"
      src={url}
      referrerPolicy="no-referrer"
      onError={() => markUnavailable(true)}
    />
  )
}

function BrandEditor({
  shop,
  local,
  close,
  update,
  busy,
}: {
  shop: ShopEntry
  local: boolean
  close: () => void
  update: Update
  busy: boolean
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus()
  }, [])
  const pending = shop.pendingBrand
  const source = pending ?? shop
  const [version] = useState(shop.version)
  const [name, setName] = useState(source.displayName)
  const [color, setColor] = useState(source.branding.accentColor)
  const [footer, setFooter] = useState(source.branding.receiptFooter)
  const [file, setFile] = useState(source.branding.logoUrl?.split('/').pop() ?? '')
  const picker = useRef<HTMLInputElement>(null)
  const [logo, setLogo] = useState<Awaited<ReturnType<typeof prepareLogo>>>()
  const [reading, setReading] = useState(false)
  const [error, fail] = useState('')
  const logoUrl = file.trim()
    ? shop.apiOrigin + '/api/branding/' + shop.installationId + '/' + file.trim()
    : null
  const preview = logo?.preview ?? logoUrl
  function selectServerFile(value: string) {
    fail('')
    setLogo(undefined)
    setFile(value)
  }
  async function chooseLogo(image: File) {
    fail('')
    setReading(true)
    try {
      const prepared = await prepareLogo(image)
      setLogo(prepared)
      setFile('')
    } catch (e) {
      fail(message(e))
    } finally {
      setReading(false)
    }
  }
  const validColor = /^#[a-f\d]{6}$/i.test(color)
  const accent = validColor ? accentColors(color) : undefined
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (reading || busy) return
    const details = { logoUrl, accentColor: color, receiptFooter: footer }
    if (!shopName.safeParse(name).success)
      return fail('Enter a shop name without angle brackets or control characters.')
    if (file.trim() && !logoFile.test(file.trim()))
      return fail('Use a PNG, WEBP or JPG filename with letters, numbers, underscores or hyphens.')
    if (!branding.safeParse(details).success)
      return fail(
        'Check the six-digit hex color and remove angle brackets or control characters from the footer.',
      )
    try {
      if (pending?.failed) await update({ retryBrand: shop.shopId }, 'Branding queued again.')
      else
        await update(
          {
            brand: {
              shopId: shop.shopId,
              version,
              displayName: name.trim(),
              branding: details,
              logoUpload: logo?.upload,
            },
          },
          local ? 'Branding saved.' : 'Branding published.',
        )
      close()
    } catch (e) {
      fail(message(e))
    }
  }
  return (
    <form className="op-editor" onSubmit={submit}>
      <div className="op-line">
        <h3 ref={heading} tabIndex={-1}>
          {pending ? 'Requested branding' : 'Edit branding'}
        </h3>
        <p>Revision {version}</p>
      </div>
      {pending && (
        <p className="op-note">
          {pending.failed
            ? 'The worker could not publish this version. Check the worker logs and fix the issue before retrying.'
            : 'Waiting for the protected worker to publish these changes.'}
        </p>
      )}
      <div className="op-editor-grid">
        <fieldset disabled={busy || !!pending}>
          <label>
            Shop name
            <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div>
            <label htmlFor="brand-hex">Accent color</label>
            <div className="op-row op-color">
              <input
                type="color"
                aria-label="Choose accent color"
                value={validColor ? color : '#211B19'}
                onChange={(e) => setColor(e.target.value)}
              />
              <input
                id="brand-hex"
                maxLength={7}
                required
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
            </div>
          </div>
          <div className="op-logo-field">
            <strong>Salon logo</strong>
            <div className="op-row">
              <input
                hidden
                ref={picker}
                type="file"
                aria-label="Salon logo"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const image = e.target.files?.[0]
                  e.target.value = ''
                  if (image) void chooseLogo(image)
                }}
              />
              <button
                type="button"
                aria-describedby="logo-help"
                disabled={reading}
                onClick={() => picker.current?.click()}
              >
                <Upload size={16} />
                {reading ? 'Preparing…' : preview ? 'Replace logo' : 'Upload logo'}
              </button>
              {preview && (
                <button
                  type="button"
                  className="op-link"
                  disabled={reading}
                  onClick={() => selectServerFile('')}
                >
                  Use default
                </button>
              )}
            </div>
            <p id="logo-help">
              PNG, JPEG or WebP up to 5 MB. Use a logo approved for public display.
            </p>
            {logo && <p role="status">{logo.name} · Ready to save</p>}
            <details>
              <summary>Use a server file</summary>
              <label>
                Logo filename
                <input
                  value={file}
                  maxLength={255}
                  disabled={reading}
                  placeholder="e.g. salon-v2.png"
                  onChange={(e) => selectServerFile(e.target.value)}
                />
              </label>
            </details>
          </div>
          <label>
            Receipt footer
            <input maxLength={200} value={footer} onChange={(e) => setFooter(e.target.value)} />
          </label>
        </fieldset>
        <div className="op-preview">
          <h3>Brand preview</h3>
          <div style={{ borderColor: validColor ? color : 'var(--noir)' }}>
            {logoUrl && shop.status === 'suspended' ? (
              <span>Logo preview unavailable while suspended.</span>
            ) : !logoUrl || logoFile.test(file.trim()) ? (
              <LogoPreview key={logo?.name ?? logoUrl} url={preview} />
            ) : (
              <span>Enter a PNG, WEBP or JPG filename.</span>
            )}
            <strong>{name.trim() || 'Shop name'}</strong>
            {accent && (
              <span
                className="op-accent-sample"
                style={{ color: accent.text, outlineColor: accent.focus }}
              >
                Selected service
              </span>
            )}
            <p>{footer || 'No receipt footer'}</p>
          </div>
          {accent && accent.text !== color && (
            <p>
              Light accents stay in your branding. Admin controls use Bronze where needed for
              contrast.
            </p>
          )}
          <p>
            Save to update this salon. Refresh the website or reconnect the staff app to see
            changes.
          </p>
        </div>
      </div>
      {error && (
        <p className="op-error" role="alert">
          {error}
        </p>
      )}
      <div className="op-actions">
        <button type="button" disabled={busy} onClick={close}>
          {pending ? 'Back' : 'Cancel'}
        </button>
        {(!pending || pending.failed) && (
          <button className="primary" disabled={busy || reading}>
            {pending ? 'Retry branding' : busy ? 'Saving…' : 'Save branding'}
          </button>
        )}
      </div>
    </form>
  )
}
