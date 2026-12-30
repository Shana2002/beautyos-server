import {validEvidence} from '@beautyos/shared'
import { useState, useLayoutEffect, useRef } from 'react'
import { usePostingGuard } from './navigation'
import { Check, Upload } from 'lucide-react'
import {
  expenseEntry,
  loadDrawer,
  parseLkr,
  post,
  PostingRejected,
  type Client,
  type Posting,
  type settings,
} from '@beautyos/shared'

type ExpenseDraft = {
  category: string
  amount: string
  day: string
  note: string
  source: 'drawer' | 'bank'
  file?: File
  pending?: Posting
  error: string
}

// This hook belongs to the signed-in workspace. Never serialize the receipt or the retry key.
export function useExpenseDraft() {
  const [draft, set] = useState<ExpenseDraft>()
  return {
    draft,
    start(day: string) {
      set(current => current ?? { category: '', amount: '', note: '', day, source: 'drawer', error: '' })
    },
    change(fields: Partial<ExpenseDraft>) {
      set(current => current && { ...current, ...fields })
    },
    clear: () => set(undefined),
  }
}

export function AddExpense({
  client,
  policy,
  draft,
  change,
  cancel,
  saved,
}: {
  client: Client
  draft: ExpenseDraft
  change: (fields: Partial<ExpenseDraft>) => void
  policy: ReturnType<typeof settings.parse>
  cancel: () => void
  saved: (day: string) => void
}) {
  const { category, amount, day, note, source, file, pending, error } = draft
  const receipt = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (!file || !receipt.current || receipt.current.files?.length) return
    const transfer = new DataTransfer()
    transfer.items.add(file)
    receipt.current.files = transfer.files
  }, [file])
  const retain = (pending?: Posting) => change({ pending })
  const report = (error: string) => change({ error })
  const [busy, lock] = useState(false)
  usePostingGuard(busy)
  const cents = parseLkr(amount)
  const frozen = busy || !!pending
  async function save() {
    if (busy || !cents || !category) return
    lock(true)
    report('')
    let request = pending
    try {
      if (!request) {
        if (
          file &&
          (file.size > 5 * 1024 * 1024 || !validEvidence(new Uint8Array(await file.arrayBuffer()),file.type) ||
            !['image/jpeg', 'image/png', 'application/pdf'].includes(file.type))
        ) {
          report('Choose a JPEG, PNG or PDF up to 5 MB.')
          return
        }
        const session = source === 'drawer' ? (await loadDrawer(client)).session : null
        if (session?.counting) return report('Cash count in progress. Posting is paused.')
        if (source === 'drawer' && session?.business_date !== policy.today) {
          report('Open today’s drawer in Cash & bank before posting.')
          return
        }
        const key = crypto.randomUUID()
        let evidence = null
        if (file) {
          const { data } = await client.auth.getSession()
          if (!data.session) throw Error()
          evidence = data.session.user.id + '/' + key
          const upload = await client.storage
            .from('receipts')
            .upload(evidence, file, { contentType: file.type })
          if (upload.error) throw upload.error
        }
        request = {
          op: 'record_expense',
          key,
          payload: {
            category_id: category,
            paid_on: day,
            source,
            note: note.trim(),
            amount_cents: cents,
            session_id: session?.id ?? null,
            evidence,
          },
        }
        retain(request)
      }
      const result = expenseEntry.parse(await post(client, request, !!pending))
      saved(result.paid_on)
    } catch (e) {
      if (e instanceof PostingRejected) {
        retain(undefined)
        report(e.message)
      } else
        report(
          request
            ? 'Save unconfirmed. Stay on this page and retry to check the same expense.'
            : 'Unable to prepare expense. Check connection and receipt.',
        )
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <header>
        <h1>Add expense</h1>
        <button disabled={frozen} onClick={cancel}>
          Cancel
        </button>
      </header>
      <section className="panel narrow">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <label>
            Category
            <select
              required
              disabled={frozen}
              value={category}
              onChange={(e) => change({ category: e.target.value })}
            >
              <option value="">Choose category</option>
              {policy.categories
                .filter((c) => c.active)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Amount (LKR)
            <input
              disabled={frozen}
              required
              inputMode="decimal"
              value={amount}
              onChange={(e) => change({ amount: e.target.value })}
            />
          </label>
          <label>
            Description
            <input
              disabled={frozen}
              value={note}
              maxLength={300}
              onChange={(e) => change({ note: e.target.value })}
            />
          </label>
          <label>
            Paid on
            <input
              disabled={frozen}
              type="date"
              required
              max={policy.today}
              value={day}
              onChange={(e) => change({ day: e.target.value })}
            />
          </label>
          <strong>Payment method</strong>
          <div className="segments">
            {(['drawer', 'bank'] as const).map((method, i) => (
              <button
                type="button"
                key={method}
                disabled={frozen}
                aria-pressed={source === method}
                onClick={() => change({ source: method })}
              >
                {i ? 'Bank transfer' : 'Cash'}
              </button>
            ))}
          </div>
          <label>
            <span>
              <Upload size={16} /> Upload receipt (optional)
            </span>
            <input
              type="file"
              ref={receipt}
              disabled={frozen}
              accept="image/jpeg,image/png,application/pdf"
              onChange={(e) => change({ file: e.target.files?.[0] })}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy || !cents || !category}>
            <Check size={17} />
            {busy ? 'Saving…' : pending ? 'Check and retry' : 'Save expense'}
          </button>
        </form>
      </section>
    </>
  )
}
