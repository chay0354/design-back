import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanCornersFile, fromBytea } from '../src/lib/guides/corners.js'

const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]).toString('base64')
const file = (over = {}) => ({
  guide: { title: 'א', subtitle: 'ב', closing: 'ג', chapters: [{ n: '01', title: 'גילאי 0–2', corners: [{ title: 'פינה', text: 'טקסט', image: '06-changing', extra: 'x' }] }] },
  images: { '06-changing': webp },
  ...over,
})
test('corners file: known fields only, every picture present and a real webp', () => {
  const { guide, images } = cleanCornersFile(file())
  assert.deepEqual(guide.chapters[0].corners[0], { title: 'פינה', text: 'טקסט', image: '06-changing' })
  assert.deepEqual(Object.keys(images), ['06-changing.webp'])
  assert.throws(() => cleanCornersFile(file({ images: {} })), /חסרה תמונה/)
  assert.throws(() => cleanCornersFile(file({ images: { '../x': webp } })), /שם תמונה/)
  assert.throws(() => cleanCornersFile(file({ images: { '06-changing': 'aGVsbG8=' } })), /תמונה לא תקינה/)
  assert.equal(fromBytea('\\x6869').toString(), 'hi')
})
