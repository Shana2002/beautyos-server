// Shop colors have already been validated as six-digit hex.
export function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function accentColors(hex: string) {
  const dark = luminance(hex) + 0.05
  // Check each role against its darkest light surface (highlight and control border).
  return {
    text: (luminance('#f4eadb') + 0.05) / dark >= 4.5 ? hex : 'var(--bronze)',
    focus: (luminance('#d6ccc1') + 0.05) / dark >= 3 ? hex : 'var(--bronze)',
  }
}
