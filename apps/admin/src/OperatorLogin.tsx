import { useState, type FormEvent } from 'react'
import { ArrowRight, Eye, EyeOff, KeyRound } from 'lucide-react'
import { appName, minPasswordLength } from '@beautyos/shared'
import { localDemo, message, type Credentials, type Directory, type Session } from './operatorApi'

function PasswordField({ mode = 'login' }: { mode?: 'login' | 'new' | 'current' }) {
  const [show, reveal] = useState(false)
  const create = mode === 'new'
  const label = create ? 'New password' : mode === 'current' ? 'Current password' : 'Password'
  return (
    <div className="op-password">
      <label htmlFor={'operator-' + mode}>{label}</label>
      <div className="password">
        <input
          id={'operator-' + mode}
          name={mode === 'current' ? 'currentPassword' : 'password'}
          aria-describedby={create ? 'operator-password-help' : undefined}
          type={show ? 'text' : 'password'}
          autoComplete={create ? 'new-password' : 'current-password'}
          minLength={create ? minPasswordLength : 1}
          maxLength={256}
          required
        />
        <button
          type="button"
          aria-label={(show ? 'Hide ' : 'Show ') + label.toLowerCase()}
          onClick={() => reveal(!show)}
        >
          {show ? <EyeOff /> : <Eye />}
        </button>
      </div>
      {create && (
        <p id="operator-password-help">
          Use at least {minPasswordLength} characters, including 6 different characters.
        </p>
      )}
    </div>
  )
}

export function OperatorSignIn({
  signIn,
  busy,
  demo,
  notice,
}: {
  signIn: (access?: string | Credentials) => Promise<void>
  busy: boolean
  demo: boolean
  notice: string
}) {
  const [useToken, switchMode] = useState(false)
  const [error, showError] = useState('')
  async function submit(access?: string | Credentials) {
    showError('')
    try {
      await signIn(access)
    } catch (e) {
      showError(message(e))
    }
  }
  return (
    <form
      className="auth"
      key={String(useToken)}
      onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        void submit(
          useToken
            ? String(form.get('token'))
                .trim()
                .replace(/^"([\w-]{43})"$/, '$1')
            : {
                email: String(form.get('email')).trim(),
                password: String(form.get('password')),
              },
        )
      }}
    >
      <div>
        <h1>Operator sign in</h1>
        <p>
          {useToken
            ? 'Sign in with a one-time server token. Choose Operator login in the panel to set up or reset your credentials.'
            : `Manage shops and releases with your ${appName} operator account.`}
        </p>
      </div>
      {notice && !useToken && !error && <p role="status">{notice}</p>}
      {useToken ? (
        <label>
          Operator token
          <input name="token" type="password" autoComplete="off" pattern=".*\S.*" required />
          {localDemo && (
            <span>
              Run <code>node tools/manage.mjs operator</code> in the project folder. The token works
              once for 10 minutes.
            </span>
          )}
        </label>
      ) : (
        <>
          <label>
            Email
            <input type="email" name="email" autoComplete="username" maxLength={254} required />
          </label>
          <PasswordField />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>
        {busy ? 'Connecting…' : 'Sign in'}
        {!busy && <ArrowRight size={17} />}
      </button>
      <div className="op-auth-options">
        {!useToken && <p>First time or forgot your password?</p>}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            showError('')
            switchMode(!useToken)
          }}
        >
          {!useToken && <KeyRound size={16} />}
          {useToken ? 'Back to email sign in' : 'Use operator token'}
        </button>
      </div>
      {demo && !useToken && (
        <button type="button" disabled={busy} onClick={() => void submit()}>
          Open local demo
        </button>
      )}
    </form>
  )
}

export function OperatorLoginForm({
  api,
  data,
  busy,
  setBusy,
  saved,
  cancel,
}: {
  api: Session
  data: Directory
  busy: boolean
  setBusy: (value: boolean) => void
  saved: () => void
  cancel: () => void
}) {
  const [error, showError] = useState('')
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password'))
    if (new Set(password).size < 6 || !password.trim())
      return showError('Use at least 6 different characters.')
    if (password !== form.get('repeat')) return showError('The passwords do not match.')
    setBusy(true)
    showError('')
    try {
      await api.saveLogin({
        email: String(form.get('email')).trim(),
        password,
        currentPassword: data.tokenAccess ? undefined : String(form.get('currentPassword')),
        replace: !!data.operatorEmail,
      })
      saved()
    } catch (e) {
      showError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="op-login-form" onSubmit={save}>
      <p>This login manages all salons on this server. Salon accounts are separate.</p>
      <fieldset disabled={busy}>
        <label>
          Operator email
          <input
            type="email"
            name="email"
            defaultValue={data.operatorEmail}
            autoComplete="username"
            maxLength={254}
            required
          />
        </label>
        {!data.tokenAccess && <PasswordField mode="current" />}
        <PasswordField mode="new" />
        <label>
          Confirm password
          <input
            type="password"
            name="repeat"
            autoComplete="new-password"
            minLength={minPasswordLength}
            maxLength={256}
            required
          />
        </label>
      </fieldset>
      <p>
        Saving signs out all operator sessions and cancels unused operator tokens.
        {data.environment === 'local' &&
          !data.operatorEmail &&
          ' Local demo access will also turn off.'}
      </p>
      {error && (
        <p className="op-error" role="alert">
          {error}
        </p>
      )}
      <div className="op-actions">
        <button type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button className="primary" disabled={busy}>
          {busy ? 'Saving…' : data.operatorEmail ? 'Save login' : 'Create login'}
        </button>
      </div>
    </form>
  )
}
