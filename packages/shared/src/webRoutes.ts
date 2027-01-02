// The browser and Fastify must agree about which documents exist on each host.
export const salonPaths = {
  Overview: '/overview',
  Appointments: '/appointments',
  Customers: '/customers',
  Catalog: '/catalog',
  Employees: '/employees',
  'Bills & payments': '/bills',
  Expenses: '/expenses',
  'Cash & bank': '/cash-bank',
  Reports: '/reports',
  SMS: '/sms',
  Settings: '/settings',
  'Setup & tour': '/setup-tour',
} as const

export const staffPaths = {
  Today: '/staff',
  'New bill': '/staff/bill',
  'Customer directory': '/staff/customers',
  'My bills & payments': '/staff/bills',
  'My expenses': '/staff/expenses',
  Cash: '/staff/cash',
} as const

export const operatorPaths = {
  Shops: '/shops',
  'Setup queue': '/setup-queue',
  Affiliates: '/affiliates',
  'Database migrations': '/database-migrations',
  Releases: '/releases',
} as const
