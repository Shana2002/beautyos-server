import { z } from 'zod'
import { minPasswordLength } from '../shared/src/password.ts'
import { slug, shopName, environment } from '../shared/src/shop.ts'
import type { Database } from '../shared/src/database.ts'
export type Operations = Database['public']['Functions']
export const registration = z
  .strictObject({
    name: shopName,
    slug,
    owner: z.email().max(254).toLowerCase(),
    region: z.literal('primary'),
    environment,
    action: z.enum(['create', 'fresh', 'adopt']),
    handle: z
      .string()
      .regex(/^[a-z0-9_]{3,48}$/)
      .optional(),
  })
  .refine((x) => (x.action === 'create' ? !x.handle : !!x.handle))
export type Registration = z.infer<typeof registration>
export const password = z
  .string()
  .min(minPasswordLength)
  .max(256)
  .refine((x) => /\S/.test(x) && new Set(x).size >= 6)
