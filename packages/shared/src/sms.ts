import { z } from 'zod'

export const smsKinds = ['bill', 'marketing', 'birthday'] as const
export type SmsKind = (typeof smsKinds)[number]
export const smsTemplates = {
  bill: [
    '{shop} • Receipt {bill}. Paid LKR {amount}. Thank you, {name}!',
    'Thank you for visiting {shop}, {name}. Your payment of LKR {amount} for {bill} is confirmed.',
  ],
  marketing: [
    'Hi {name}, new appointments are available at {shop}. Contact us to book or opt out.',
    '{shop} has a special offer this week. Contact us for details or to opt out.',
  ],
  birthday: [
    'Happy birthday, {name}! Wishing you a wonderful day from everyone at {shop}.',
    'Warm birthday wishes from {shop}, {name}. We hope to see you soon!',
  ],
}
export function templateProblem(kind: SmsKind, value: string) {
  if (!value.trim() || value.length > 480 || /[\x00-\x09\x0b-\x1f]/.test(value))
    return 'Enter a message of up to 480 characters.'
  const tokens = kind === 'bill' ? /\{(shop|name|bill|amount)\}/g : /\{(shop|name)\}/g
  if (/[{}]/.test(value.replace(tokens, '')))
    return 'Use only the placeholders listed below the message.'
  if (kind === 'bill' && (!value.includes('{bill}') || !value.includes('{amount}')))
    return 'Include {bill} and {amount} in the receipt.'
}
const template = z.strictObject({ on: z.boolean(), text: z.string().trim().max(480) })
export const smsConfig = z
  .strictObject({ bill: template, marketing: template, birthday: template })
  .refine((config) => smsKinds.every((kind) => !templateProblem(kind, config[kind].text)))
export type SmsConfig = z.infer<typeof smsConfig>
export const defaultSms: SmsConfig = {
  bill: { on: false, text: smsTemplates.bill[0] },
  marketing: { on: false, text: smsTemplates.marketing[0] },
  birthday: { on: false, text: smsTemplates.birthday[0] },
}
export function renderSms(
  text: string,
  shop: string,
  name: string,
  number?: string | null,
  cents?: string | null,
) {
  const values: Record<string, string> = {
    shop,
    name,
    bill: '#FS-' + number,
    amount: (Number(cents) / 100).toFixed(2),
  }
  return text.replace(/\{(shop|name|bill|amount)\}/g, (_, key) => values[key])
}
export const senderId = z
  .string()
  .trim()
  .regex(/^(?=.*[A-Za-z])[A-Za-z0-9 ]{3,11}$/)
const detail = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\x00-\x1f<>]+$/)
export const smsApplication = z.strictObject({
  business: detail,
  registration: detail,
  address: detail,
  contact: detail,
  email: z.email().max(254),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{9,20}$/)
    .refine((v) => /^\d{9,15}$/.test(v.replace(/\D/g, ''))),
  requested: senderId,
  authorized: z.literal(true),
  certificate: z.string().max(2800000),
  supporting: z.string().max(2800000).optional(),
})
export type SmsApplication = z.infer<typeof smsApplication>
export type SmsReview = {
  status: 'off' | 'pending' | 'changes' | 'approved'
  revision: number
  application?: SmsApplication
  sender: string | null
  feedback: string | null
  submitted_at: string | null
}
export type SmsState = Omit<SmsReview, 'application'> & {
  enabled: boolean
  config: SmsConfig
  mode: 'preview' | 'live' | 'unavailable'
  history: { kind: SmsKind; state: string; count: number; created_at: string }[]
}
export type SmsPreview = { count: number; digest: string; example: string; mobile?: string }
