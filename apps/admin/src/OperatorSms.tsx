import { useState } from 'react'
import { Download, MessageSquareText } from 'lucide-react'
import { senderId, type SmsReview } from '@beautyos/shared'
import type { Session } from './operatorApi'
import './settings.css'

function Attachment({ file, label }: { file: string; label: string }) {
  const extension = file.startsWith('data:image/jpeg;')
    ? 'jpg'
    : file.startsWith('data:image/png;')
      ? 'png'
      : 'pdf'
  return (
    <a download={label + '.' + extension} href={file}>
      <Download size={16} /> {label}
    </a>
  )
}
export function OperatorSms({ shopId, api }: { shopId: string; api: Session }) {
  const [state, show] = useState<SmsReview>()
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  const [sender, setSender] = useState('')
  const [verified, verify] = useState(false)
  const [feedback, write] = useState('')
  const form = state?.application
  async function review(decision?: object) {
    setBusy(true)
    report('')
    try {
      if (decision)
        await api.post({ smsReview: { shopId, revision: state?.revision, ...decision } })
      const current = await api.post<SmsReview>({ smsReview: { shopId, action: 'read' } })
      show(current)
      verify(false)
      write('')
      setSender(current.application?.requested || '')
    } catch {
      show(undefined)
      report('Unable to confirm SMS status. Reload the review and check your session.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="op-sms">
      <div className="op-line">
        <h3>
          <MessageSquareText size={18} /> SMS sender ID
        </h3>
        <div className="op-actions">
          <button disabled={busy} onClick={() => void review()}>
            {state ? 'Refresh SMS review' : 'Review SMS sender'}
          </button>
          {state && (
            <button disabled={busy} onClick={() => show(undefined)}>
              Hide review
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {state?.status === 'approved' && <p>Approved sender · {state.sender}</p>}
      {state?.status === 'off' && <p>No application submitted.</p>}
      {state?.status === 'changes' && <p>Changes requested · {state.feedback}</p>}
      {form && state?.status === 'pending' && (
        <>
          <p>
            Received {new Date(state.submitted_at!).toLocaleDateString()} · Verify the business and
            submit the documents to the provider. Record approval only after the provider confirms
            the ID.
          </p>
          <div className="sms-fields">
            <div>
              <strong>
                {form.business} · BR {form.registration}
              </strong>
              <p>{form.address}</p>
            </div>
            <div>
              <strong>{form.contact}</strong>
              <p>
                {form.email} · {form.phone}
              </p>
            </div>
          </div>
          <div className="sms-actions">
            <Attachment label="BR certificate" file={form.certificate} />
            {form.supporting && <Attachment label="Supporting document" file={form.supporting} />}
          </div>
          <div className="sms-fields">
            <div className="sms-stack">
              <label>
                Approved sender ID (requested {form.requested})
                <input
                  maxLength={11}
                  value={sender}
                  disabled={busy}
                  onChange={(e) => {
                    verify(false)
                    setSender(e.target.value)
                  }}
                />
              </label>
              <label className="sms-check">
                <input
                  type="checkbox"
                  checked={verified}
                  disabled={busy}
                  onChange={(e) => verify(e.target.checked)}
                />{' '}
                The provider has approved this sender ID.
              </label>
              <button
                className="primary"
                disabled={!verified || busy || !senderId.safeParse(sender).success}
                onClick={() => void review({ action: 'approve', sender })}
              >
                Approve sender ID
              </button>
            </div>
            <div className="sms-stack">
              <label>
                Feedback for the shop
                <input
                  maxLength={300}
                  disabled={busy}
                  value={feedback}
                  onChange={(e) => write(e.target.value)}
                />
              </label>
              <button
                disabled={!feedback.trim() || busy}
                onClick={() => void review({ action: 'changes', feedback })}
              >
                Request changes
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
