import test from 'node:test'
import assert from 'node:assert/strict'
import { accentColors, luminance } from '../apps/admin/src/branding.ts'

test('salon accents preserve readable defaults, dark colors and safe focus rings', () => {
  for (const color of ['#FFFFFF', '#c4a47c', '#fff3db']) {
    assert.deepEqual(accentColors(color), { text: 'var(--bronze)', focus: 'var(--bronze)' })
  }
  for (const color of ['#765432', '#211b19', '#004080']) {
    assert.deepEqual(accentColors(color), { text: color, focus: color })
  }
  assert.deepEqual(accentColors('#727272'), { text: 'var(--bronze)', focus: '#727272' })
})

test('text and focus meet their contrast thresholds across the grayscale', () => {
  assert.equal(luminance('#000000'), 0)
  assert.equal(luminance('#ffffff'), 1)
  const contrast = (fg, bg) =>
    (luminance(bg) + 0.05) / (luminance(fg === 'var(--bronze)' ? '#765432' : fg) + 0.05)
  for (let i = 0; i <= 255; i++) {
    const { text, focus } = accentColors('#' + i.toString(16).padStart(2, '0').repeat(3))
    assert(contrast(text, '#f4eadb') >= 4.5)
    assert(contrast(focus, '#d6ccc1') >= 3)
  }
})
