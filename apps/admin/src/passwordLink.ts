import type { Client } from '@beautyos/shared'

type PasswordLink = 'recovery' | 'invite' | 'invalid'

export function passwordLink({
  pathname,
  hash,
}: Pick<Location, 'pathname' | 'hash'>): PasswordLink | null {
  const p = new URLSearchParams(hash.slice(1))
  const t = p.get('type')
  if (!t && pathname !== '/welcome') return null
  return (pathname === '/' || pathname === '/welcome') &&
    p.get('token') &&
    (t === 'invite' || t === 'recovery')
    ? t
    : 'invalid'
}

export async function checkPasswordLink(client: Client, link: PasswordLink) {
  if (link === 'invalid') return null
  // listFactors waits for URL sign-in and checks the user with Auth. Never
  // enroll or replace an authenticator during password recovery.
  const { data, error } = await client.auth.mfa.listFactors()
  if (error) return null
  const factor = data.totp[0]
  return { factor: factor && { id: factor.id } }
}
