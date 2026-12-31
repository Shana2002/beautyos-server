import { useState } from 'react'
import { Image, type ImageStyle } from 'react-native'

const defaultLogo = require('./assets/icon.png')

export function SalonLogo({
  url,
  style,
  receipt = false,
}: {
  url?: string | null
  style: ImageStyle
  receipt?: boolean
}) {
  const [failed, setFailed] = useState<string>()
  const custom = url && url !== failed
  if (!custom && receipt) return null
  return (
    <Image
      accessible={false}
      resizeMode="contain"
      style={[style, custom && { backgroundColor: 'white', borderRadius: 0 }]}
      source={custom ? { uri: url } : defaultLogo}
      onError={custom ? () => setFailed(url) : undefined}
    />
  )
}
