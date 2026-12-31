import { useLayoutEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { CalendarDays, FileText, ReceiptText, ShoppingBag, Users, Wallet } from 'lucide-react'
import { appointmentDraft, type Client, type Member } from '@beautyos/shared'
import { Destination, staffPaths, usePage } from './navigation'
import { SalonMenu } from './Workspace'
import { AppointmentsPage } from './Appointments'
import { CustomersPage } from './Customers'
import { useExpenseDraft } from './AddExpense'
import { StaffCheckout, type Draft } from './StaffCheckout'
import { StaffBills, StaffExpenses } from './StaffHistory'
import { StaffCash } from './StaffCash'
import './staff.css'

const links = {
  Today: CalendarDays,
  'New bill': ShoppingBag,
  'Customer directory': Users,
  'My bills & payments': ReceiptText,
  'My expenses': FileText,
  Cash: Wallet,
} satisfies Record<keyof typeof staffPaths, typeof CalendarDays>

export default function StaffWorkspace({
  client,
  me,
  logout,
}: {
  client: Client
  me: Member
  logout: () => void
}) {
  const section = usePage(staffPaths)
  const location = useLocation()
  const navigate = useNavigate()
  const main = useRef<HTMLElement>(null)
  const menu = useRef<HTMLDialogElement>(null)
  // Keep drafts in this login only. Neither route state nor browser storage holds salon data.
  const [draft, setDraft] = useState<Draft>({ lines: [] })
  const expense = useExpenseDraft()
  const hasDraft = !!(draft.lines.length || draft.customer)
  useLayoutEffect(() => {
    menu.current?.close()
    main.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [location.key])
  if (!section || location.search || location.hash || location.pathname !== staffPaths[section])
    return <Navigate replace to={staffPaths[section ?? 'Today']} />
  return (
    <div className="shell staff-web">
      <SalonMenu menu={menu} section={section} memberName={me.name} role={me.role} logout={logout}>
        <nav aria-label="Staff">
          {(Object.keys(links) as (keyof typeof links)[]).map((name) => {
            const Icon = links[name]
            return (
              <Destination
                key={name}
                to={staffPaths[name]}
                current={section === name}
                onVisit={section === name ? () => menu.current?.close() : undefined}
              >
                <Icon size={18} />
                {name === 'Customer directory' ? 'Customers' : name}
                {((name === 'New bill' && hasDraft) ||
                  (name === 'My expenses' && expense.draft)) && (
                  <span className="staff-draft" aria-hidden="true">
                    Draft
                  </span>
                )}
              </Destination>
            )
          })}
        </nav>
      </SalonMenu>
      <main tabIndex={-1} ref={main}>
        {section === 'Today' && (
          <AppointmentsPage
            client={client}
            staff={{
              id: me.id,
              hasDraft,
              async openBill(visit) {
                const next = await appointmentDraft(client, crypto.randomUUID(), visit)
                setDraft(next)
                void navigate(staffPaths['New bill'])
              },
            }}
          />
        )}
        {section === 'Customer directory' && <CustomersPage client={client} staff />}
        {section === 'New bill' && (
          <StaffCheckout client={client} member={me} draft={draft} setDraft={setDraft} />
        )}
        {section === 'My bills & payments' && <StaffBills client={client} />}
        {section === 'My expenses' && <StaffExpenses client={client} expense={expense} />}
        {section === 'Cash' && <StaffCash client={client} />}
      </main>
    </div>
  )
}
