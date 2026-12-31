import type { Database } from './database.ts'
import { validateShop, binding, type Shop } from './shop.ts'
type Ops = Database['public']['Functions']
type Session = {
  user: { id: string }
  refresh_token: string
  access_token?: string
  expires?: number
}
type Failure = { message: string; code: string; status: number; statusCode: string; name: string }
type Result<T> = { data: T; error: Failure | null; status: number; response?: Response }
type Listener = (event: string, value: Session | null) => void
export type Client = ReturnType<typeof connect>
export function connect(value: Shop, options: { callback?: boolean; signal?: AbortSignal } = {}) {
  const shop = validateShop(value, value.environment)
  const native = typeof document === 'undefined'
  const origin = native ? shop.apiOrigin : ''
  let session: Session | null = null
  let webAccountId: string | null = null
  let renewing: Promise<Result<{ session: Session }>> | undefined
  const listeners = new Set<Listener>()
  const notify = (s: Session | null) => {
    session = s
    webAccountId = null
    listeners.forEach((fn) => fn(s ? 'SESSION' : 'SIGNED_OUT', s))
  }
  const link = options.callback ? new URLSearchParams(location.hash.slice(1)).get('token') : null
  let pendingLink = !!options.callback
  async function call<T>(
    path: string,
    body: unknown = {},
    signal?: AbortSignal,
    bytes?: Blob | ArrayBuffer,
    mime?: string,
    download = false,
  ): Promise<Result<T>> {
    const ctrl = new AbortController(),
      abort = () => ctrl.abort()
    const signals = [signal, options.signal]
    for (const s of signals) {
      if (s?.aborted) abort()
      s?.addEventListener('abort', abort)
    }
    const timeout = setTimeout(abort, 20000)
    try {
      if (
        native &&
        session?.expires &&
        session.expires < Date.now() + 30000 &&
        !path.startsWith('auth/')
      ) {
        const r = await refresh({ refresh_token: session.refresh_token })
        if (r.error) return { status: r.status, data: null as T, error: r.error }
      }
      const response = await fetch(origin + '/api/v1/' + path, {
        method: 'POST',
        headers: {
          'Content-Type': mime || 'application/json',
          'X-BeautyOS': '1',
          'X-Installation': binding(shop),
          ...(native && session?.access_token
            ? { Authorization: 'Bearer ' + session.access_token }
            : {}),
        },
        body: bytes ?? JSON.stringify(body),
        credentials: native ? 'omit' : 'same-origin',
        keepalive: !native && path === 'auth/logout',
        redirect: 'error',
        signal: ctrl.signal,
      })
      if (!response.ok) {
        const e = await response.json().catch(() => ({}))
        const retryAccess =
          !native && path === 'operations/my_access' && [408, 429].includes(response.status)
        return {
          response,
          status: response.status,
          data: null as T,
          error: {
            name: 'APIError',
            message: e.message ?? 'Unavailable',
            status: response.status,
            statusCode: String(response.status),
            code: response.status >= 500 || retryAccess ? '' : e.code || 'DENIED',
          },
        }
      }
      if (!native && path === 'operations/my_access')
        webAccountId = response.headers.get('X-Account-Id')
      return {
        response,
        status: response.status,
        data: download ? await response.blob() : await response.json(),
        error: null,
      } as Result<T>
    } catch {
      return {
        status: 0,
        data: null as T,
        error: {
          name: 'AuthRetryableFetchError',
          status: 0,
          code: '',
          statusCode: '0',
          message: 'Offline',
        },
      }
    } finally {
      clearTimeout(timeout)
      for (const s of signals) s?.removeEventListener('abort', abort)
    }
  }
  function refresh(body: { refresh_token: string }) {
    return (renewing ??= call<{ session: Session }>('auth/refresh', body)
      .then((r) => {
        if (!r.error) notify(r.data.session)
        return r.error ? { ...r, data: { session: null as unknown as Session } } : r
      })
      .finally(() => {
        renewing = undefined
      }))
  }
  return {
    sms: <T>(body: object) => call<T>('sms/manage', body),
    rpc<N extends keyof Ops>(op: N, args?: Ops[N]['Args']) {
      let signal: AbortSignal | undefined
      const result = Promise.resolve().then(() =>
        call<Ops[N]['Returns']>('operations/' + op, args ?? {}, signal),
      )
      return Object.assign(result, {
        abortSignal(s: AbortSignal) {
          signal = s
          return result
        },
      })
    },
    auth: {
      get userId() {
        return session?.user.id ?? webAccountId
      },
      async signInWithPassword(input: { email: string; password: string }) {
        const r = await call<{ session: Session }>('auth/login', input)
        if (!r.error) notify(r.data.session)
        return r
      },
      async getSession(): Promise<{ data: { session: Session | null }; error: Failure | null }> {
        return { data: { session }, error: null }
      },
      refreshSession: refresh,
      onAuthStateChange(fn: Listener) {
        listeners.add(fn)
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                listeners.delete(fn)
              },
            },
          },
        }
      },
      async stopAutoRefresh() {
        await renewing
      },
      async signOut(_options?: unknown) {
        const result = await call('auth/logout')
        notify(null)
        return result
      },
      updateUser: (p: { password: string }) => call('auth/password', p),
      recover: (email: string) => call('auth/recover', { email }),
      mfa: {
        async listFactors() {
          const r = await call<{
            totp: { id: string }[]
            all: { id: string; factor_type: string; status: string }[]
          }>(pendingLink ? 'auth/link' : 'auth/factors', pendingLink ? { token: link } : {})
          pendingLink = false
          return r
        },
        unenroll: (_input: unknown) => call('auth/clear'),
        enroll: (_input: unknown) =>
          call<{ id: string; totp: { qr_code: string; secret: string } }>('auth/enroll'),
        challengeAndVerify: (input: { factorId: string; code: string }) =>
          call('auth/verify', input),
      },
    },
    functions: {
      invoke: (_name: 'invite-employee', options: { body: object }) =>
        call<{ sent: boolean }>('employees/mail', options.body),
    },
    storage: {
      from: (_bucket: 'receipts') => ({
        upload: (path: string, file: Blob | ArrayBuffer, options: { contentType: string }) =>
          call(
            'evidence/upload?key=' + encodeURIComponent(path),
            {},
            undefined,
            file,
            options.contentType,
          ),
        download: (key: string) =>
          call<Blob>('evidence/download', { key }, undefined, undefined, undefined, true),
      }),
    },
    calendar(refresh: () => void) {
      let active = true,
        revision = '',
        controller = new AbortController()
      async function watch() {
        while (active) {
          const r = await call<{ revision: string }>(
            'calendar/subscribe',
            { revision },
            controller.signal,
          )
          if (!active) return
          if (!r.error) {
            if (revision !== r.data.revision) refresh()
            revision = r.data.revision
          } else if ([401, 403].includes(r.error.status)) return
          else await new Promise((resolve) => setTimeout(resolve, 5000))
        }
      }
      void watch()
      return () => {
        active = false
        controller.abort()
      }
    },
  }
}
