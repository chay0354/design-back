import { productKey } from '../productInfo.js'

const WINDOW_DAYS = 30

/**
 * Which package an affiliate order most likely came from.
 * AliExpress reports the product, not our package, so each order is matched to the last
 * click on the same product (from our site, through /api/go) before the order was paid,
 * within 30 days. Orders with no such click stay unmatched.
 */
export function attributeOrders(orders, clicks) {
  const byProduct = new Map()
  for (const click of clicks || []) {
    const key = productIdOf(click.url)
    if (!key) continue
    if (!byProduct.has(key)) byProduct.set(key, [])
    byProduct.get(key).push(click)
  }
  for (const list of byProduct.values()) list.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  return (orders || []).map((order) => {
    const paid = order.paidAt ? new Date(String(order.paidAt).replace(' ', 'T')) : null
    const candidates = byProduct.get(String(order.productId || '')) || []
    const click = candidates.find((c) => {
      if (!paid || Number.isNaN(paid.getTime())) return true
      const at = new Date(c.created_at)
      return at <= paid && paid.getTime() - at.getTime() <= WINDOW_DAYS * 86400000
    })
    return click ? { ...order, packageId: click.package_id || null, attributedBy: 'click' } : { ...order, packageId: null, attributedBy: null }
  })
}

/** AliExpress product id of a link (".../item/1005001234.html"), else the normalized product key. */
function productIdOf(url) {
  const id = String(url || '').match(/\/item\/(\d+)\.html/)?.[1]
  if (id) return id
  try {
    return productKey(url) || ''
  } catch {
    return ''
  }
}
