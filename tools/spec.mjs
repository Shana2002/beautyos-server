import { appName } from '../packages/shared/src/brand.ts'
import { writeFileSync } from 'node:fs'
import { z } from 'zod'
import { smsRequest } from '../apps/api/sms.mjs'
import { websiteRoutes } from '../apps/api/website.mjs'
import ops from '../packages/db/operations.json' with { type: 'json' }
const paths = {}
const json = (schema) => ({ 'application/json': { schema } })
function register(method, path, operationId, properties = {}, security = true, content) {
  const responses = { 200: { description: 'Success', content: json({}) } }
  for (const code of [400, 401, 403, 404, 409, 422, 429, 503])
    responses[code] = {
      description: 'Denied, invalid, conflicted or unavailable',
      content: json({
        type: 'object',
        properties: { code: { type: 'string' }, message: { type: 'string' } },
      }),
    }
  paths[path] ??= {}
  paths[path][method] = {
    operationId,
    security: security ? [{ web: [] }, { mobile: [] }] : [],
    responses,
    ...(method === 'post'
      ? {
          requestBody: {
            required: true,
            content:
              content || json({ type: 'object', properties, required: Object.keys(properties) }),
          },
        }
      : {}),
  }
}
const string = { type: 'string' },
  uuid = { ...string, format: 'uuid' }
const map = [
  '# Database operations',
  '',
  'Each POST runs on a checked installation in a single PostgreSQL transaction. Explicit public wrappers delegate to the corresponding salon routines. The web client sends a host-only cookie. Mobile sends a scoped bearer token. Both use the X-BeautyOS header.',
  '',
  '| Original RPC | POST path | Transaction | Input |',
  '|---|---|---|---|',
]
for (const [name, args] of Object.entries(ops)) {
  const path = '/api/v1/operations/' + name
  register(
    'post',
    path,
    name,
    Object.fromEntries(
      args.map((a) => [
        a,
        /^(request_key|employee|item_id|customer_id)$/.test(a)
          ? uuid
          : a === 'monthly'
            ? { type: 'boolean' }
            : a === 'items'
              ? { type: 'array', items: { type: 'object' }, maxItems: 500 }
              : /^(profile|item|payload|entry|movement|visit|opening|change)$/.test(a)
                ? { type: 'object' }
                : string,
      ]),
    ),
  )
  map.push(
    '| ' + name + ' | ' + path + ' | salon.' + name + ' | ' + (args.join(', ') || '{}') + ' |',
  )
}
register('get', '/api/shop-config', 'shopConfig', {}, false)
const partnerProgram = z.object({
  currency: z.literal('LKR'),
  rateBps: z.int(),
  smsIncluded: z.literal(false),
  plans: z.array(
    z.object({ id: z.enum(['monthly', 'annual']), amountCents: z.int(), commissionCents: z.int() }),
  ),
})
const websiteResponses = {
  plans: z.object({
    currency: z.literal('LKR'),
    plans: z.array(z.object({ id: z.enum(['monthly', 'annual']), amountCents: z.int() })),
    trialDays: z.literal(7),
    smsIncluded: z.literal(false),
    paymentMode: z.literal('demo'),
    dueTodayCents: z.literal(0),
    salonDomain: z.string(),
    termsVersion: z.string(),
  }),
  registerSalon: z.object({ status: z.literal('pending') }),
  registrationStatus: z.object({
    status: z.enum([
      'setting_up',
      'sending_invitation',
      'invitation_sent',
      'activated',
      'needs_attention',
    ]),
    salon: z.string(),
    recipient: z.string(),
    canResend: z.boolean(),
  }),
  resendInvitation: z.object({
    status: z.enum([
      'sending_invitation',
      'invitation_sent',
      'use_account_recovery',
      'activated',
      'needs_attention',
      'setting_up',
    ]),
    canResend: z.boolean(),
    salon: z.string().optional(),
    recipient: z.string().optional(),
  }),
  contact: z.object({ status: z.literal('received') }),
  affiliate: z.object({ status: z.literal('received') }),
  affiliateProgram: partnerProgram,
  affiliateLogin: z.object({ status: z.literal('received') }),
  affiliateSession: z.object({ status: z.literal('signed_in') }),
  affiliateLogout: z.object({ status: z.literal('signed_out') }),
  affiliateDashboard: z.object({
    profile: z.object({ name: z.string(), email: z.email(), code: z.string() }),
    referralUrl: z.url(),
    program: partnerProgram,
    referrals: z.object({
      total: z.int(),
      pending: z.int(),
      trial: z.int(),
      paid: z.int(),
      expired: z.int(),
    }),
    totals: z.object({
      payments: z.int(),
      earnedCents: z.int(),
      outstandingCents: z.int(),
      paidOutCents: z.int(),
    }),
    history: z.array(
      z.object({
        referralId: z.uuid(),
        plan: z.enum(['monthly', 'annual']),
        cycle: z.int(),
        recordedAt: z.iso.datetime(),
        amountCents: z.int(),
        rateBps: z.int(),
        commissionCents: z.int(),
        paidOutAt: z.iso.datetime().nullable(),
      }),
    ),
    page: z.int(),
    pageSize: z.literal(25),
  }),
}
for (const [verb, path, operation, schema] of websiteRoutes) {
  const method = verb.toLowerCase()
  register(
    method,
    path,
    operation,
    {},
    false,
    schema && json(z.toJSONSchema(schema, { io: 'input' })),
  )
  const route = paths[path][method]
  route.description = 'Website host only. Use the same origin and keep the scoped cookies.'
  if (path.startsWith('/api/registrations/current')) route.security = [{ registration: [] }]
  if (['affiliateDashboard', 'affiliateLogout'].includes(operation))
    route.security = [{ affiliate: [] }]
  if (operation === 'affiliateDashboard')
    route.parameters = [
      {
        name: 'page',
        in: 'query',
        schema: { type: 'integer', minimum: 1, maximum: 1000000, default: 1 },
      },
    ]
  if (method === 'post') {
    route.parameters = [
      { name: 'X-BeautyOS', in: 'header', required: true, schema: { const: '1' } },
      {
        name: 'Idempotency-Key',
        in: 'header',
        required: true,
        schema: { ...uuid, description: 'Random UUID v4. Reuse on retry.' },
      },
    ]
    delete route.responses[200]
    route.responses[202] = { description: 'Accepted' }
  }
  route.responses[method === 'post' ? 202 : 200].content = json(
    z.toJSONSchema(websiteResponses[operation]),
  )
}
register('post', '/api/mobile/resolve', 'resolve', { code: string }, false)
register('get', '/api/operator', 'directory')
register('post', '/api/operator', 'operatorCommand')
register('post', '/api/operator/login', 'operatorLogin', { email: string, password: string }, false)
register(
  'post',
  '/api/operator/account',
  'saveOperatorLogin',
  {},
  true,
  json({
    type: 'object',
    required: ['email', 'password', 'replace'],
    additionalProperties: false,
    properties: {
      email: { type: 'string', format: 'email', maxLength: 254 },
      password: { type: 'string', format: 'password', minLength: 8, maxLength: 256 },
      currentPassword: {
        type: 'string',
        format: 'password',
        description: 'Required for a password session.',
      },
      replace: { type: 'boolean' },
    },
  }),
)
paths['/api/operator'].get.security = [{ operator: [] }, { operatorToken: [] }]
paths['/api/operator'].post.security = [{ operator: [] }]
paths['/api/operator'].post.requestBody.content['application/json'].examples = {
  reviewAffiliate: {
    value: {
      affiliateReview: {
        application: 'fa4ab0e0-d58b-4b9f-bbdc-18b8f23d00db',
        decision: 'approved',
      },
    },
  },
  recordSubscriptionPayment: {
    value: {
      subscriptionPayment: {
        shopId: 'shop_example',
        reference: 'receipt-001',
        cycle: 1,
        amountCents: 3600000,
      },
    },
  },
  recordAffiliatePayout: {
    value: {
      affiliatePayout: {
        paymentId: '52328c54-d58b-4328-ab82-50b8f23d00db',
        reference: 'transfer-001',
      },
    },
  },
}
paths['/api/operator/account'].post.security = [{ operator: [] }]
for (const [name, fields] of Object.entries({
  login: ['email', 'password'],
  logout: [],
  recover: ['email'],
  password: ['password'],
  refresh: ['refresh_token'],
  verify: ['code'],
  factors: [],
  enroll: [],
  link: ['token'],
}))
  register(
    'post',
    '/api/v1/auth/' + name,
    name,
    Object.fromEntries(fields.map((x) => [x, string])),
    !['login', 'link', 'refresh', 'recover'].includes(name),
  )
register('post', '/api/v1/employees/mail', 'employeeEmail', { employee: uuid })
register(
  'post',
  '/api/v1/sms/manage',
  'manageSms',
  {},
  true,
  json(z.toJSONSchema(smsRequest, { io: 'input' })),
)
register('post', '/api/v1/calendar/subscribe', 'calendarRevision', { revision: string })
register('post', '/api/v1/evidence/download', 'download', { key: string })
register(
  'post',
  '/api/v1/evidence/upload',
  'upload',
  {},
  true,
  Object.fromEntries(
    ['image/jpeg', 'image/png', 'application/pdf'].map((m) => [
      m,
      { schema: { type: 'string', format: 'binary' } },
    ]),
  ),
)
paths['/api/v1/evidence/upload'].post.parameters = [
  { in: 'query', name: 'key', required: true, schema: string },
]
register('get', '/api/ready', 'health', {}, false)
writeFileSync(
  'docs/openapi.json',
  JSON.stringify(
    {
      openapi: '3.1.0',
      info: { title: appName, version: '1.0.0' },
      components: {
        securitySchemes: {
          web: { type: 'apiKey', in: 'cookie', name: '__Host-bos_account' },
          mobile: { type: 'http', scheme: 'bearer' },
          operator: { type: 'apiKey', in: 'cookie', name: '__Host-bos_operator' },
          operatorToken: { type: 'http', scheme: 'bearer' },
          registration: { type: 'apiKey', in: 'cookie', name: '__Host-bos_registration' },
          affiliate: { type: 'apiKey', in: 'cookie', name: '__Host-bos_affiliate' },
        },
      },
      paths,
    },
    null,
    2,
  ) + '\n',
)
writeFileSync('docs/rpc-map.md', map.join('\n') + '\n')
