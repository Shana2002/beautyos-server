import { useRef, useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  correctionCategories,
  correctionCredit,
  formatLkr,
  localTime,
  pendingCorrection,
  remainingLines,
  totalAfterCredits,
  type Receipt,
} from '@beautyos/shared'
import { Action, s } from './Controls'
import { Metric, Select, u } from './Layout'
import { useWork } from './Work'

const options = Object.entries(correctionCategories).map(([id, name]) => ({ id, name }))
type Request = {
  request_key: string
  payload: {
    invoice_id: string
    category: string
    reason: string
    credit_count: number
    lines: { line_id: string; quantity: number }[]
    amount_cents: number
  }
}

export function CorrectionRequest({
  sale,
  savedOnly,
  refreshing,
  refresh,
}: {
  sale: Receipt
  savedOnly: boolean
  refreshing: boolean
  refresh: () => void
}) {
  const work = useWork()
  const [editing, edit] = useState(false)
  const [category, choose] = useState('')
  const [reason, explain] = useState('')
  const [credit, selectCredit] = useState(false)
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [retry, keep] = useState<Request>()
  const [sent, setSent] = useState<string>()
  const [error, report] = useState('')
  const [busy, lock] = useState(false)
  const sending = useRef(false)
  const available = remainingLines(sale)
  const proposed = credit ? correctionCredit(sale, quantities) : { lines: [], amount_cents: 0 }
  const blocked = savedOnly || !work.online || work.financial || work.syncing
  const disabled = blocked || busy || refreshing
  const pending = pendingCorrection(sale)
  const awaitingRefresh = sent && !sale.corrections?.some((c) => c.id === sent)
  function reset() {
    edit(false)
    choose('')
    explain('')
    selectCredit(false)
    setQuantities({})
    report('')
    keep(undefined)
  }
  async function send() {
    if (disabled || sending.current || pending || awaitingRefresh) return
    if (!retry && (!proposed || !category || !reason.trim())) return
    const request = retry ?? {
      request_key: randomUUID(),
      payload: {
        invoice_id: sale.id,
        category,
        reason: reason.trim(),
        credit_count: sale.credits.length,
        ...proposed!,
      },
    }
    sending.current = true
    lock(true)
    report('')
    try {
      const { data, error } = await work.client
        .rpc('request_bill_correction', request)
        .abortSignal(AbortSignal.timeout(15000))
      if (error) {
        if (!['22023', '23514', '42501', 'P0001'].includes(error.code)) throw error
        keep(undefined)
        report(error.code === 'P0001' ? error.message : 'Check the bill, reason and your access.')
        return
      }
      setSent(data)
      reset()
      refresh()
    } catch {
      keep(request)
      report('Request unconfirmed. Refresh or retry this same request.')
    } finally {
      sending.current = false
      lock(false)
    }
  }
  return (
    <View style={s.sheet}>
      {sale.corrections?.map((c) => (
        <View style={s.line} key={c.id}>
          <Text style={s.name}>
            {correctionCategories[c.category]} ·{' '}
            {c.state === 'pending' ? 'Awaiting owner review' : c.state}
          </Text>
          <Text style={s.meta}>
            {localTime(c.requested_at)} · {c.reason}
          </Text>
          {c.lines.map((line) => (
            <Text style={s.meta} key={line.line_id}>
              {line.quantity} × {sale.lines.find((l) => l.id === line.line_id)?.name}
            </Text>
          ))}
          {c.amount_cents > 0 && (
            <Text style={s.money}>
              {c.credit_id ? 'Credit issued' : 'Requested credit'} · {formatLkr(c.amount_cents)}
            </Text>
          )}
          {c.decision_note && (
            <Text style={s.accent}>
              {c.reviewed_by} · {c.decision_note}
            </Text>
          )}
        </View>
      ))}
      {awaitingRefresh && (
        <Text style={s.good}>Request sent. Refresh to see the owner’s decision.</Text>
      )}
      {!pending && !awaitingRefresh && (
        <>
          {blocked && (
            <Text style={s.meta}>
              Connect, sync payments and refresh this bill before reporting a mistake.
            </Text>
          )}
          {!editing ? (
            <Action
              title="Report billing mistake"
              subtle
              disabled={disabled}
              onPress={() => edit(true)}
            />
          ) : (
            <>
              <Text style={u.sub}>Request owner review</Text>
              <Select
                label="What went wrong?"
                placeholder="Select a reason"
                options={options}
                value={category}
                change={choose}
                disabled={busy || !!retry}
              />
              <Text style={s.label}>What should change?</Text>
              <TextInput
                style={s.input}
                accessibilityLabel="Reason for correction"
                multiline
                maxLength={300}
                editable={!busy && !retry}
                value={reason}
                onChangeText={explain}
                placeholder="Explain the mistake and the correct details"
              />
              {available.some((l) => l.unit_cents > 0) && (
                <Action
                  subtle
                  title={credit ? 'Remove credit request' : '+ Request an item credit'}
                  disabled={busy || !!retry}
                  onPress={() => selectCredit(!credit)}
                />
              )}
              {credit ? (
                <>
                  <Text style={s.meta}>
                    Select only the extra units charged. Each unit is credited at its billed price.
                  </Text>
                  {available.map((l) => {
                    const quantity = quantities[l.id] ?? 0
                    const set = (value: number) => setQuantities({ ...quantities, [l.id]: value })
                    return (
                      <View style={s.line} key={l.id}>
                        <Text style={s.name}>
                          {l.name}
                          {l.provider_name ? ' · ' + l.provider_name : ''}
                        </Text>
                        <Text style={s.meta}>
                          {l.quantity} available · {formatLkr(l.unit_cents)} each
                        </Text>
                        <View style={s.stepper}>
                          <Action
                            title="−"
                            disabled={busy || !!retry || quantity <= 0}
                            onPress={() => set(quantity - 1)}
                          />
                          <Text style={u.sub}>{quantity}</Text>
                          <Action
                            title="+"
                            disabled={busy || !!retry || quantity >= l.quantity}
                            onPress={() => set(quantity + 1)}
                          />
                        </View>
                      </View>
                    )
                  })}
                  <Metric label="Requested credit" value={formatLkr(proposed?.amount_cents ?? 0)} />
                  {proposed && (
                    <Metric
                      label="After approval"
                      value={formatLkr(totalAfterCredits(sale) - proposed.amount_cents)}
                    />
                  )}
                  <Text style={s.warning}>Wait for owner approval before returning any money.</Text>
                </>
              ) : (
                <Text style={s.meta}>
                  The owner can record a resolution. This leaves the original bill and payment
                  unchanged.
                </Text>
              )}
              {!!error && (
                <Text accessibilityLiveRegion="polite" style={s.warning}>
                  {error}
                </Text>
              )}
              <Action
                title={busy ? 'Sending…' : retry ? 'Retry request' : 'Send to owner'}
                disabled={disabled || (!retry && (!proposed || !category || !reason.trim()))}
                onPress={send}
              />
              {!retry && <Action title="Cancel" subtle disabled={busy} onPress={reset} />}
            </>
          )}
        </>
      )}
    </View>
  )
}
