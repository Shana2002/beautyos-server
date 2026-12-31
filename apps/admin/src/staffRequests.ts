import { useEffect, useRef, useState } from 'react'
import { CashRejected, PostingRejected, settings, type Client } from '@beautyos/shared'
import { usePostingGuard } from './navigation'

export async function checkoutSettings(client: Client) {
  const result = await client.rpc('checkout_settings')
  if (result.error) throw result.error
  return settings.parse(result.data)
}

// Loaders are module functions. Discard superseded reads and don't allow actions
// against stale drawer or payment data while a refresh is in progress.
export function useStaffData<T>(client: Client, load: (client: Client) => Promise<T>) {
  const [revision, setRevision] = useState(0)
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  function refresh() {
    setData(undefined)
    setFailed(false)
    setRevision((r) => r + 1)
  }
  useEffect(() => {
    let active = true
    load(client)
      .then((value) => {
        if (active) setData(value)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [client, load, revision])
  return { data, failed, refresh }
}

// A lost response is not a rejection. Keep the exact command, including the
// request key and the observed session/version, until the server confirms it.
export function useStaffSave<Request, Result>(
  send: (request: Request, retry: boolean) => Promise<Result>,
  saved: (value: Result) => void,
) {
  const [pending, keep] = useState<Request>()
  const [busy, lock] = useState(false)
  const [error, report] = useState('')
  const active = useRef(false)
  const frozen = busy || !!pending
  usePostingGuard(frozen)
  useEffect(() => {
    if (!frozen) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [frozen])
  async function submit(request: Request) {
    if (active.current) return
    active.current = true
    lock(true)
    report('')
    try {
      const value = await send(pending ?? request, !!pending)
      keep(undefined)
      saved(value)
    } catch (error) {
      if (error instanceof PostingRejected || error instanceof CashRejected) {
        keep(undefined)
        report(error.message)
      } else {
        keep(pending ?? request)
        report(
          'No confirmation yet. Keep this tab open and retry the same request before continuing.',
        )
      }
    } finally {
      active.current = false
      lock(false)
    }
  }
  return { frozen, busy, error, submit, retry: pending ? () => submit(pending) : undefined }
}
