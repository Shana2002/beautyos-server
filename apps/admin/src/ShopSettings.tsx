import { useState } from 'react'
import { z } from 'zod'
import { CashRejected, type Client } from '@beautyos/shared'
import { RefreshCw, Landmark, MessageSquareText } from 'lucide-react'
import { Destination, salonPaths } from './navigation'
import { useStaffData, useStaffSave } from './staffRequests'
import './settings.css'

async function read(client: Client) {
  const result = await client.rpc('shop_settings')
  if (result.error) throw result.error
  return z.object({ staff_deposits: z.boolean(), revision: z.number() }).parse(result.data)
}
export function ShopSettings({ client }: { client: Client }) {
  const { data, refresh, failed } = useStaffData(client, read)
  const [notice, say] = useState('')
  const save = useStaffSave(
    async (payload: { key: string; enabled: boolean; revision: number }) => {
      const result = await client.rpc('save_shop_settings', {
        request_key: payload.key,
        payload: { staff_deposits: payload.enabled, revision: payload.revision },
      })
      if (result.error) {
        if (result.status >= 400 && result.status < 500)
          throw new CashRejected(
            'Settings changed or access denied. Refresh to check the current setting.',
          )
        throw result.error
      }
      return payload.enabled
    },
    (enabled) => {
      say(
        enabled
          ? 'Staff deposits enabled. Staff can refresh Cash to see the change.'
          : 'Staff deposits disabled.',
      )
      refresh()
    },
  )
  return (
    <>
      <header>
        <h1>Settings</h1>
        <button
          disabled={save.frozen}
          onClick={() => {
            say('')
            refresh()
          }}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </header>
      <section className="panel shop-options">
        <h2>
          <Landmark size={21} /> Cash permissions
        </h2>
        {data ? (
          <label className="shop-switch">
            <span>
              Allow staff to record deposits
              <small>
                All staff can mark cash in transit before the closing count on the web and mobile
                app. Only administrators can confirm bank credits or close the drawer.
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label="Allow staff to record deposits"
              checked={data.staff_deposits}
              disabled={save.frozen}
              onChange={(e) => {
                say('')
                void save.submit({
                  key: crypto.randomUUID(),
                  enabled: e.target.checked,
                  revision: data.revision,
                })
              }}
            />
          </label>
        ) : failed ? (
          <p role="alert">Could not load settings. Check the salon upgrade and refresh.</p>
        ) : (
          <p>Loading settings…</p>
        )}
        {notice && <p role="status">{notice}</p>}
        {save.error && <p role="alert">{save.error}</p>}
        {save.retry && (
          <button disabled={save.busy} onClick={save.retry}>
            Check and retry
          </button>
        )}
      </section>
      <section className="panel shop-options">
        <h2>
          <MessageSquareText size={21} /> Customer messages
        </h2>
        <p>Register a sender ID, choose SMS templates and manage birthday greetings.</p>
        <Destination to={salonPaths.SMS}>Manage SMS</Destination>
      </section>
    </>
  )
}
