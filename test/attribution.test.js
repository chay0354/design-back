import test from 'node:test'
import assert from 'node:assert/strict'
import { attributeOrders } from '../src/lib/affiliate/attribution.js'

test('affiliate orders are matched to the package of the last click on the same product before payment', () => {
  const clicks = [
    { url: 'https://www.aliexpress.com/item/111.html', package_id: 'animals-boy-0-2-warm', created_at: '2026-11-01T10:00:00Z' },
    { url: 'https://www.aliexpress.com/item/111.html?spm=x', package_id: 'space-boy-3-5-blue', created_at: '2026-11-05T10:00:00Z' },
    { url: 'https://www.aliexpress.com/item/111.html', package_id: 'late', created_at: '2026-11-20T10:00:00Z' },
  ]
  const [a, b, c] = attributeOrders(
    [
      { productId: '111', paidAt: '2026-11-06 09:00:00' },
      { productId: '111', paidAt: '2026-12-30 09:00:00' },
      { productId: '222', paidAt: '2026-11-06 09:00:00' },
    ],
    clicks,
  )
  assert.equal(a.packageId, 'space-boy-3-5-blue')
  assert.equal(b.packageId, null) // last click more than 30 days before
  assert.equal(c.packageId, null)
})
