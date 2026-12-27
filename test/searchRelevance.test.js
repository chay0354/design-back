import test from 'node:test'
import assert from 'node:assert/strict'
import { translateQuery, rankResults } from '../src/lib/searchRelevance.js'

test('AD-05: Hebrew design query becomes English keywords with the noun last', () => {
  const t = translateQuery('מנורות תקרה ראטן בוהו')
  assert.equal(t.keywords, 'ceiling rattan boho lamp')
  assert.deepEqual(t.unknown, [])
})

test('AD-05: bicycle parts and nail tools are dropped, rattan ceiling lamps first', () => {
  const results = [
    { title: 'Bicycle Light Holder Bracket Mount', purchases: '9000' },
    { title: 'Nail Art Tool Kit Manicure', purchases: '8000' },
    { title: 'Boho Rattan Pendant Lamp Ceiling Light Woven', purchases: '120' },
    { title: 'Wicker Lampshade for Ceiling', purchases: '400' },
    { title: 'Rattan Storage Basket', purchases: '5000' },
  ]
  const ranked = rankResults(results, 'מנורות תקרה ראטן בוהו').map((p) => p.title)
  assert.deepEqual(ranked, ['Boho Rattan Pendant Lamp Ceiling Light Woven', 'Wicker Lampshade for Ceiling'])
})

test('AD-05: no relevant result → empty, never padding with unrelated products', () => {
  assert.deepEqual(rankResults([{ title: 'Car Phone Holder' }], 'שטיח יוטה עגול'), [])
})
