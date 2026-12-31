import { logoMaxEdge } from '@beautyos/shared'

function base64(bytes: Uint8ClampedArray) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binary)
}

export async function prepareLogo(file: File) {
  if (file.size > 5 * 1024 * 1024) throw Error('Choose a logo up to 5 MB.')
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const signature = String.fromCharCode(...header)
  const supported =
    signature.startsWith('\x89PNG\r\n\x1a\n') ||
    signature.startsWith('\xff\xd8\xff') ||
    (signature.startsWith('RIFF') && signature.slice(8) === 'WEBP')
  if (!supported) throw Error('Choose a PNG, JPEG or WebP logo.')

  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error('Could not open this image. Try a different logo.')
  })
  try {
    const scale = Math.min(1, logoMaxEdge / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const { width, height } = canvas
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('Could not prepare this logo. Try another browser.')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, width, height)
    const rgba = base64(ctx.getImageData(0, 0, width, height).data)
    return { name: file.name, preview: canvas.toDataURL(), upload: { width, height, rgba } }
  } finally {
    bitmap.close()
  }
}
