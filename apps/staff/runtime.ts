import { isRunningInExpoGo } from 'expo'

declare const process: { env: Record<string, string | undefined> }
export const stage =
  __DEV__ && !process.env.EXPO_PUBLIC_API_ORIGIN
    ? 'local'
    : (process.env.EXPO_PUBLIC_ENVIRONMENT ?? 'unconfigured')
export const origin =
  process.env.EXPO_PUBLIC_API_ORIGIN ?? (stage === 'local' ? 'http://127.0.0.1:5173' : undefined)

// Expo Go lacks SQLCipher. Never persist a preview session or its work to disk.
export const expoPreview = __DEV__ && stage === 'staging' && isRunningInExpoGo()
