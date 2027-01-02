import { appName, type Shop } from '@beautyos/shared'

export type Subscription = {
  plan: 'monthly' | 'annual'
  amountCents: number
  currency: 'LKR'
  smsIncluded: boolean
  status: 'pending' | 'trial' | 'expired' | 'paid'
  paymentMode: 'demo' | 'manual'
  paidUntil: string | null
  payments: number
  affiliateCode?: string | null
  registeredAt: string
  trialStartedAt: string | null
  trialEndsAt: string | null
  termsVersion: string
  owner?: { fullName: string; email: string; mobile: string }
  billing?: { name: string; email: string }
}
export type ShopEntry = Pick<
  Shop,
  'shopId' | 'displayName' | 'installationId' | 'slug' | 'branding' | 'apiOrigin'
> & {
  status: 'active' | 'disabled' | 'suspended' | 'deleted' | 'incomplete'
  region?: string
  host: string
  version: number
  pendingBrand?: Pick<Shop, 'displayName' | 'branding'> & { failed?: boolean }
  schema?: string
  smsPending?: boolean
  subscription?: Subscription | null
  lastRelease?: string
}
export type Setup = {
  id: string
  shopId: string
  name: string
  host: string
  action: 'adopt' | 'create' | 'fresh'
  region: string
  done: string[]
  step: string
  failed?: string
  reason?: string
  invitationSent?: string
  installationId?: string
}
export type MigrationTarget = {
  host: string
  schema?: string
  previous?: string
  current?: string
  region?: string
  credential?: string
  status: string
  error?: string
  applied?: string[]
  history?: string[]
  pending?: string[]
  review?: string[]
  updatedAt?: string
  durationMs?: number
}
export type Release = {
  id?: string
  attemptAt?: string
  completedAt?: string
  target?: string
  canary?: string
  error?: string
  preview?: boolean
  commit: string
  runPath?: string
  phase: 'running' | 'publishing' | 'complete' | 'failed' | 'previewed'
  failedAt?: string
  changes: { web: boolean; mobile: boolean }
  api?: { verified?: boolean }
  worker?: { verified?: boolean }
  web?: { verified?: boolean; rollback?: string; url?: string }
  mobile: Partial<
    Record<
      'android' | 'ios',
      { route: 'build' | 'update' | 'none'; id?: string; action: string; installation?: string }
    >
  >
  targets: Record<string, MigrationTarget>
}
export type Directory = {
  affiliates?: {
    program: {
      rateBps: number
      plans: { id: string; amountCents: number; commissionCents: number }[]
    }
    applications: {
      id: string
      submittedAt: string
      status: 'pending' | 'approved' | 'declined'
      code: string | null
      details: {
        fullName: string
        email: string
        country: string
        message: string
        profileUrl?: string
      }
    }[]
    commissions: {
      id: string
      code: string
      shop: string
      plan: string
      cycle: number
      commissionCents: number
      recordedAt: string
      reference: string
      paidOutAt: string | null
      payoutReference: string | null
    }[]
  }
  operatorEmail?: string
  tokenAccess?: boolean
  environment: Shop['environment']
  base: string
  shops: ShopEntry[]
  jobs: Setup[]
  releases: Release[]
  preview?: Release
  lastDeployment?: string
  migrationRequest?: { action: string; expiresAt: string }
}
export type Session = {
  demo: boolean
  read: () => Promise<Directory>
  post: <T>(body: object) => Promise<T>
  saveLogin: (input: Credentials & { replace: boolean; currentPassword?: string }) => Promise<void>
}
export type Credentials = { email: string; password: string }
export type Update = (body: object, success: string) => Promise<void>

export function operatorSession(access?: string | Credentials, denied?: () => void): Session {
  const demo = localDemo && access === undefined
  async function request<T>(body?: object, editing = false): Promise<T> {
    const exchange = typeof access === 'string' ? access : undefined
    const login = typeof access === 'object' ? access : undefined
    if (login) body = login
    access = undefined
    const path = login ? '/login' : editing ? '/account' : demo ? '-demo' : ''
    const response = await fetch('/api/operator' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(demo
          ? { 'X-BeautyOS-Preview': 'fixtures' }
          : exchange
            ? { Authorization: 'Bearer ' + exchange }
            : {}),
        'Content-Type': 'application/json',
        'X-BeautyOS': '1',
      },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => {
      throw Error(`Could not reach ${appName}. Check your connection and refresh.`)
    })
    if (!response.ok) {
      if (response.status === 403 && !exchange && !demo && !login) denied?.()
      const errors: Record<number, string> = {
        400: editing
          ? 'Check the email and password requirements.'
          : 'Check the details and try again.',
        401: editing
          ? 'The current password is incorrect.'
          : 'The operator email or password is incorrect.',
        403: demo
          ? 'Local demo access is disabled. Sign in with your operator email.'
          : exchange
            ? 'Invalid or expired operator token. Request a new token.'
            : 'Operator access denied. Sign in again.',
        404: 'This shop is unavailable. Refresh the directory.',
        409:
          body && 'request' in body
            ? 'This subdomain or project is already assigned. Check Shops and Setup queue.'
            : 'This record has changed. Refresh before trying again.',
        429: 'Too many requests. Wait a minute and try again.',
      }
      throw Error(
        errors[response.status] ??
          'The directory is busy or unavailable. Refresh before trying again.',
      )
    }
    return response.json()
  }
  return {
    demo,
    read: () => request<Directory>(),
    post: request,
    saveLogin: (input) => request<void>(input, true),
  }
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Refresh the directory.'
}
export const localDemo = location.host === 'admin.localhost:5173'
