import { binding, type Shop } from '@beautyos/shared'

export const steps = ['profile', 'services', 'team'] as const
export type SetupStep = (typeof steps)[number]
export type Progress = SetupStep | 'skipped' | 'finished'

export function setupKey(shop: Shop, memberId: string) {
  return 'beautyos:setup:v1:' + binding(shop) + ':' + memberId
}

export function readProgress(key: string): Progress | undefined {
  try {
    const saved = localStorage.getItem(key)
    if (saved === 'finished' || saved === 'skipped') return saved
    return steps.find((step) => step === saved)
  } catch {
    return undefined
  }
}

export function rememberProgress(key: string, value: Progress) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Private browsers can disable storage. The active session still has the step.
  }
}
