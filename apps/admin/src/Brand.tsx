import { useState } from 'react'
import { appName } from '@beautyos/shared'
import { useShop } from './shop'

export function Brand({ placement = 'menu' }: { placement?: 'menu' | 'welcome' | 'receipt' }) {
  const shop = useShop()
  const url = shop.branding.logoUrl
  const [failed, setFailed] = useState<string>()
  const receipt = placement === 'receipt'
  if (url && failed !== url)
    return (
      <img
        className={receipt ? 'receipt-logo' : 'brand'}
        alt={receipt ? '' : shop.displayName}
        referrerPolicy="no-referrer"
        src={url}
        onError={() => setFailed(url)}
      />
    )
  if (receipt) return null
  return (
    <picture className="brand">
      {placement === 'welcome' && (
        <source media="(min-width: 821px)" srcSet="/beautyos-primary.svg" />
      )}
      <img src="/beautyos-dark.svg" alt={appName} />
    </picture>
  )
}
