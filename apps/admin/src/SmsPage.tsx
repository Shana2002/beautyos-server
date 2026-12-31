import { useState, type FormEvent } from 'react'
import {
  BadgeCheck,
  Cake,
  Clock3,
  Megaphone,
  MessageSquareText,
  ReceiptText,
  RefreshCw,
  Send,
} from 'lucide-react'
import {
  appName,
  renderSms,
  smsApplication,
  smsKinds,
  smsTemplates,
  templateProblem,
  type Client,
  type SmsConfig,
  type SmsKind,
  type SmsPreview,
  type SmsState,
} from '@beautyos/shared'
import { useShop } from './shop'
import { useStaffData } from './staffRequests'
import { usePostingGuard } from './navigation'
import './settings.css'

const categories = {
  bill: {
    icon: ReceiptText,
    label: 'Bill receipts',
    title: 'Automatically send paid receipts',
    detail:
      'Send a receipt when a payment is recorded. You can also send a paid bill manually by number.',
  },
  marketing: {
    icon: Megaphone,
    label: 'Marketing',
    title: 'Allow marketing campaigns',
    detail:
      'Review the audience and confirm each campaign. Only customers who opted in to marketing are included.',
  },
  birthday: {
    icon: Cake,
    label: 'Birthdays',
    title: 'Automatically send birthday wishes',
    detail:
      'The daily run starts at 9 am in Sri Lanka. Customers need a birthday and marketing consent in their profile.',
  },
}
async function read(client: Client) {
  const result = await client.sms<SmsState>({ action: 'read' })
  if (result.error) throw result.error
  return result.data
}
function documentData(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (
      !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) ||
      file.size > 1572864 ||
      file.size < 10
    )
      return reject(new Error('Use a PDF, JPG or PNG up to 1.5 MB for each document.'))
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Could not read the document. Choose it again.'))
    reader.readAsDataURL(file)
  })
}
type Run = (body: object, success: string) => Promise<void>
function Application({ run, cancel, busy }: { run: Run; cancel: () => void; busy: boolean }) {
  const shop = useShop()
  const [error, report] = useState('')
  const [reading, setReading] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setReading(true)
    report('')
    try {
      const extra = form.get('supporting') as File
      const parsed = smsApplication.safeParse({
        ...Object.fromEntries(form),
        authorized: form.has('authorized'),
        certificate: await documentData(form.get('certificate') as File),
        supporting: extra.size ? await documentData(extra) : undefined,
      })
      if (!parsed.success) {
        const field = parsed.error.issues[0].path[0]
        report(
          field === 'requested'
            ? 'Use 3–11 letters, digits or spaces with at least one letter.'
            : 'Check the ' + String(field) + ' field and try again.',
        )
        return
      }
      await run({ action: 'apply', application: parsed.data }, 'Application submitted for review.')
    } catch (e) {
      report(e instanceof Error ? e.message : 'Check your documents.')
    } finally {
      setReading(false)
    }
  }
  return (
    <form className="panel shop-options" onSubmit={submit}>
      <h2>Register a sender ID</h2>
      <p>
        Use the details on your business registration (BR) certificate. Approval usually takes 2–3
        days. SMS stays off during review.
      </p>
      <fieldset disabled={busy || reading} className="sms-fields">
        <label>
          Registered business name
          <input required name="business" defaultValue={shop.displayName} maxLength={160} />
        </label>
        <label>
          BR number
          <input required name="registration" maxLength={160} />
        </label>
        <label className="sms-wide">
          Registered address
          <input required name="address" maxLength={160} />
        </label>
        <label>
          Contact person
          <input required name="contact" maxLength={160} />
        </label>
        <label>
          Contact phone
          <input required type="tel" name="phone" maxLength={20} />
        </label>
        <label>
          Contact email
          <input required type="email" name="email" maxLength={254} />
        </label>
        <label>
          Requested sender ID
          <input
            required
            name="requested"
            placeholder="e.g. RoseSalon"
            minLength={3}
            maxLength={11}
          />
          <small>3–11 letters, digits or spaces. Include at least one letter.</small>
        </label>
        <label>
          BR certificate
          <input
            name="certificate"
            type="file"
            required
            accept="application/pdf,image/jpeg,image/png"
          />
        </label>
        <label>
          Supporting document (optional)
          <input name="supporting" type="file" accept="application/pdf,image/jpeg,image/png" />
        </label>
        <small className="sms-wide">
          PDF, JPG or PNG, up to 1.5 MB each. Attach a letter of authorization if needed.
        </small>
        <label className="sms-check sms-wide">
          <input name="authorized" type="checkbox" required />I am authorized to submit these
          details and share these documents with {appName} and the SMS provider for sender
          registration.
        </label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="sms-actions">
        <button className="primary" disabled={busy || reading}>
          Submit application
        </button>
        <button type="button" onClick={cancel} disabled={busy || reading}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function Messaging({
  state,
  run,
  busy,
  client,
  kind,
  select,
}: {
  state: SmsState
  run: Run
  busy: boolean
  client: Client
  kind: SmsKind
  select: (kind: SmsKind) => void
}) {
  const shop = useShop()
  const [config, edit] = useState(state.config)
  const [bill, setBill] = useState('')
  const [preview, show] = useState<SmsPreview>()
  const [checking, check] = useState(false)
  const [error, report] = useState('')
  const changed = smsKinds.some(
    (k) => config[k].on !== state.config[k].on || config[k].text !== state.config[k].text,
  )
  const problem = smsKinds.find((k) => templateProblem(k, config[k].text))
  const current = config[kind]
  const disabled = busy || checking
  const available = state.mode !== 'unavailable'
  const category = categories[kind]
  function reset() {
    show(undefined)
    report('')
  }
  function update(value: Partial<SmsConfig[SmsKind]>) {
    reset()
    edit({ ...config, [kind]: { ...current, ...value } })
  }
  const target = { kind, bill: kind === 'bill' ? bill : undefined }
  async function review() {
    reset()
    check(true)
    const result = await client.sms<SmsPreview>({
      action: 'preview',
      revision: state.revision,
      ...target,
    })
    check(false)
    if (result.error) report('Could not check recipients. Refresh the page and try again.')
    else show(result.data)
  }
  return (
    <>
      <section className="panel shop-options">
        <label className="shop-switch">
          <span>
            <BadgeCheck size={18} /> Approved sender · {state.sender}
            <small>
              {state.enabled
                ? 'SMS is on. Turning it off cancels queued messages.'
                : 'SMS is off. Enable it when your templates are ready.'}
            </small>
          </span>
          <input
            type="checkbox"
            aria-label="Enable SMS"
            role="switch"
            checked={state.enabled}
            disabled={disabled || (!available && !state.enabled) || changed}
            onChange={(e) =>
              void run(
                { action: 'save', enabled: e.target.checked, config },
                e.target.checked ? 'SMS enabled.' : 'SMS disabled.',
              )
            }
          />
        </label>
        {state.mode !== 'live' && (
          <p className="sms-note">
            {available
              ? 'Local preview only. Messages are saved locally and never sent to phones.'
              : 'The SMS gateway is unavailable. Ask the platform operator to configure it.'}
          </p>
        )}
      </section>
      <section className="panel shop-options">
        <h2>Message templates</h2>
        <div className="sms-actions">
          {smsKinds.map((k) => {
            const Icon = categories[k].icon
            return (
              <button
                key={k}
                aria-pressed={kind === k}
                disabled={disabled}
                onClick={() => {
                  reset()
                  select(k)
                }}
              >
                <Icon size={17} />
                {categories[k].label}
              </button>
            )
          })}
        </div>
        <label className="shop-switch">
          <span>
            {category.title}
            <small>{category.detail} Shared mobile numbers are excluded.</small>
          </span>
          <input
            type="checkbox"
            aria-label={category.title}
            role="switch"
            checked={current.on}
            disabled={disabled}
            onChange={(e) => update({ on: e.target.checked })}
          />
        </label>
        <div className="sms-fields">
          <div className="sms-stack">
            <label>
              Template
              <select
                disabled={disabled}
                value={current.text}
                onChange={(e) => update({ text: e.target.value })}
              >
                {!smsTemplates[kind].includes(current.text) && (
                  <option value={current.text}>Custom message</option>
                )}
                {smsTemplates[kind].map((text, i) => (
                  <option value={text} key={text}>
                    {i ? 'Alternative' : 'Standard'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Message
              <textarea
                rows={4}
                value={current.text}
                disabled={disabled}
                maxLength={480}
                onChange={(e) => update({ text: e.target.value })}
              />
            </label>
            <small>
              {current.text.length}/480 · {'{name}, {shop}'}
              {kind === 'bill' ? ', {bill}, {amount}' : ''}
            </small>
          </div>
          <div className="sms-sample">
            <strong>Example from {state.sender}</strong>
            <p>{renderSms(current.text, shop.displayName, 'Amali', '1024', '350000')}</p>
            <small>Long messages and special characters may cost more than one SMS.</small>
          </div>
        </div>
        {problem && (
          <p role="alert">
            {categories[problem].label} — {templateProblem(problem, config[problem].text)}
          </p>
        )}
        <div className="sms-actions">
          <button
            className="primary"
            disabled={disabled || !changed || !!problem}
            onClick={() =>
              void run(
                { action: 'save', enabled: state.enabled, config },
                'Message settings saved.',
              )
            }
          >
            Save changes
          </button>
          {changed && (
            <button disabled={disabled} onClick={() => edit(state.config)}>
              Discard changes
            </button>
          )}
        </div>
      </section>
      {kind !== 'birthday' && (
        <section className="panel shop-options">
          <h2>
            <Send size={19} />
            {kind === 'bill' ? 'Send a paid receipt' : 'Send a campaign'}
          </h2>
          {changed ? (
            <p>Save your changes before sending.</p>
          ) : !state.enabled || !available ? (
            <p>Enable SMS to review recipients.</p>
          ) : kind === 'marketing' && !current.on ? (
            <p>Allow marketing campaigns and save your changes first.</p>
          ) : (
            <>
              {kind === 'bill' ? (
                <label>
                  Bill number after #FS-
                  <input
                    inputMode="numeric"
                    placeholder="1024"
                    value={bill}
                    maxLength={16}
                    disabled={disabled}
                    onChange={(e) => {
                      reset()
                      setBill(e.target.value)
                    }}
                  />
                </label>
              ) : (
                <p>
                  The same message can be queued once per day. Manage marketing consent in
                  Customers.
                </p>
              )}
              <div className="sms-actions">
                <button
                  onClick={review}
                  disabled={disabled || (kind === 'bill' && !/^[1-9]\d{0,15}$/.test(bill))}
                >
                  Review recipients
                </button>
              </div>
              {error && <p role="alert">{error}</p>}
              {preview && (
                <div className="sms-sample" role="status">
                  {!!preview.count && (
                    <strong>
                      {preview.count} {preview.count === 1 ? 'recipient' : 'recipients'}{' '}
                      {preview.mobile} · {state.sender}
                    </strong>
                  )}
                  <p>{preview.example}</p>
                  {!!preview.count && (
                    <button
                      className="primary"
                      disabled={disabled}
                      onClick={() => {
                        void run(
                          { action: 'send', ...target, digest: preview.digest },
                          'Queued ' +
                            preview.count +
                            ' for ' +
                            (state.mode === 'preview' ? 'local preview.' : 'sending.'),
                        )
                        reset()
                      }}
                    >
                      {state.mode === 'preview' ? 'Confirm local preview' : 'Confirm send'} (
                      {preview.count})
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}
      <section className="panel shop-options">
        <h2>Recent activity</h2>
        {!state.history.length ? (
          <p>No messages yet.</p>
        ) : (
          <>
            <small>
              Accepted means the gateway accepted the request. Check unknown results with the
              provider before sending again.
            </small>
            {state.history.map((item, i) => (
              <div className="sms-entry" key={i}>
                <strong>{categories[item.kind].label}</strong>
                <span>{new Date(item.created_at).toLocaleString()}</span>
                <b>
                  {item.count} {item.state}
                </b>
              </div>
            ))}
          </>
        )}
      </section>
    </>
  )
}

export function SmsPage({ client }: { client: Client }) {
  const { data: state, failed, refresh } = useStaffData(client, read)
  const [applying, apply] = useState(false)
  const [kind, select] = useState<SmsKind>('bill')
  const [notice, say] = useState('')
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  usePostingGuard(busy)
  async function run(body: object, success: string) {
    if (!state || busy) return
    say('')
    report('')
    setBusy(true)
    const result = await client.sms({ ...body, revision: state.revision })
    setBusy(false)
    if (result.error) {
      report(
        result.status === 409
          ? 'Details changed or this message is already recorded. Refresh to check.'
          : result.status === 400
            ? 'Check the form, attached documents or template.'
            : 'Could not confirm the action. Refresh and check the current status before trying again.',
      )
      return
    }
    apply(false)
    say(success)
    refresh()
  }
  return (
    <>
      <header>
        <h1>SMS</h1>
        <button
          disabled={busy}
          onClick={() => {
            say('')
            report('')
            apply(false)
            refresh()
          }}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </header>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {!state ? (
        failed ? (
          <p role="alert">Could not load SMS. Check the salon upgrade and refresh.</p>
        ) : (
          <p>Loading SMS…</p>
        )
      ) : state.status === 'approved' ? (
        <Messaging {...{ state, run, busy, client, kind, select }} />
      ) : (
        <>
          <section className="panel shop-options">
            {state.status === 'pending' ? (
              <>
                <h2>
                  <Clock3 size={21} /> Sender ID under review
                </h2>
                <p>
                  Submitted {new Date(state.submitted_at!).toLocaleDateString()}. Allow 2–3 days for
                  approval. SMS remains off. Refresh to check progress.
                </p>
              </>
            ) : (
              <>
                <label className="shop-switch">
                  <span>
                    <MessageSquareText size={19} /> Customer SMS
                    <small>
                      {state.status === 'changes'
                        ? 'Changes requested. Submit the corrected details and documents for review.'
                        : 'SMS is off. Get a sender ID to send paid receipts, run campaigns and schedule birthday greetings.'}
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Set up SMS"
                    checked={applying}
                    disabled={busy}
                    onChange={(e) => apply(e.target.checked)}
                  />
                </label>
                {state.feedback && <p className="sms-note">{state.feedback}</p>}
                {!applying && (
                  <p>Have your BR certificate ready. Sender ID approval usually takes 2–3 days.</p>
                )}
              </>
            )}
            {state.status !== 'off' && (
              <div className="sms-actions">
                <button
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        'Withdraw this SMS application and remove the submitted details?',
                      )
                    )
                      void run({ action: 'withdraw' }, 'Application withdrawn.')
                  }}
                >
                  Withdraw application
                </button>
              </div>
            )}
          </section>
          {applying && <Application run={run} cancel={() => apply(false)} busy={busy} />}
        </>
      )}
    </>
  )
}
