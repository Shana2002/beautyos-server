import { useState } from 'react'
import { appName } from '@beautyos/shared'
import { useShop } from './shop'

export function ProductLogo({ welcome = false }: { welcome?: boolean }) {
  if (!welcome) return <img className="product-mark" src="/favicon.svg" alt={appName} />
  return (
    <>
      <picture className="brand">
        <source media="(min-width: 821px)" srcSet="/BeautyLedger_Ivory.svg" />
        <source media="(min-width: 400px)" srcSet="/BeautyLedger_Primary.svg" />
        <source media="(min-width: 320px)" srcSet="/BeautyLedger_Wordmark.svg" />
        <img src="/favicon.svg" alt={appName} />
      </picture>
      <span className="tagline">Your Salon. One Smooth Experience.</span>
    </>
  )
}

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
  if (placement === 'welcome') return <ProductLogo welcome />
  return <img className="menu-logo" src="/BeautyLedger_Ivory.svg" alt={appName} />
}
