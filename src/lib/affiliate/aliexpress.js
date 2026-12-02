import crypto from 'node:crypto'

/**
 * AliExpress Affiliate (Portals) API — through the Open Platform "sync" gateway.
 * Needs ALIEXPRESS_APP_KEY, ALIEXPRESS_APP_SECRET and ALIEXPRESS_TRACKING_ID
 * (server-side only). Everything here is inactive until those are set.
 */

const GATEWAY = 'https://api-sg.aliexpress.com/sync'

export const aliexpressConfigured = () =>
  Boolean(process.env.ALIEXPRESS_APP_KEY && process.env.ALIEXPRESS_APP_SECRET && process.env.ALIEXPRESS_TRACKING_ID)

export const isAliexpressUrl = (url) => /(^|\.)aliexpress\.(com|us|ru)|\.aliexpress\.[a-z.]+\/|s\.click\.aliexpress\.com|a\.aliexpress\.com/i.test(String(url || ''))

/** HMAC-SHA256 over the sorted "keyvalue" pairs, upper-case hex. Exported for tests. */
export function signParams(params, secret) {
  const base = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}${params[k]}`)
    .join('')
  return crypto.createHmac('sha256', secret).update(base, 'utf8').digest('hex').toUpperCase()
}

export async function callAliexpress(method, business, { timeoutMs = 20000 } = {}) {
  const params = {
    app_key: process.env.ALIEXPRESS_APP_KEY,
    method,
    sign_method: 'sha256',
    timestamp: String(Date.now()),
    ...business,
  }
  params.sign = signParams(params, process.env.ALIEXPRESS_APP_SECRET)
  const res = await fetch(GATEWAY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const json = await res.json().catch(() => ({}))
  if (json?.error_response) {
    const err = new Error(json.error_response.msg || json.error_response.sub_msg || 'AliExpress API error')
    err.code = json.error_response.code
    throw err
  }
  if (!res.ok) throw new Error(`AliExpress API HTTP ${res.status}`)
  return json
}

/** Finds every object in a response that has all the given keys (the API nests results deeply). */
export function findObjects(value, keys, out = []) {
  if (Array.isArray(value)) value.forEach((v) => findObjects(v, keys, out))
  else if (value && typeof value === 'object') {
    if (keys.every((k) => k in value)) out.push(value)
    else Object.values(value).forEach((v) => findObjects(v, keys, out))
  }
  return out
}

/**
 * Affiliate links for AliExpress product URLs (up to 50 per call).
 * Returns Map(sourceUrl → affiliate link); URLs missing from the map got no link
 * (product not in the affiliate program, or not a product page).
 */
export async function generateAliexpressLinks(urls) {
  const map = new Map()
  for (let i = 0; i < urls.length; i += 50) {
    const chunk = urls.slice(i, i + 50)
    const json = await callAliexpress('aliexpress.affiliate.link.generate', {
      promotion_link_type: '0',
      source_values: chunk.join(','),
      tracking_id: process.env.ALIEXPRESS_TRACKING_ID,
    })
    for (const found of findObjects(json, ['promotion_link', 'source_value'])) {
      if (found.promotion_link) map.set(String(found.source_value).trim(), String(found.promotion_link))
    }
  }
  return map
}

const fmt = (date) => new Date(date).toISOString().replace('T', ' ').slice(0, 19)

/** Affiliate orders reported by AliExpress in a date range (paid, settled, etc.). */
export async function listAliexpressOrders(from, to, { maxPages = 10 } = {}) {
  const orders = []
  for (let page = 1; page <= maxPages; page += 1) {
    const json = await callAliexpress('aliexpress.affiliate.order.list', {
      start_time: fmt(from),
      end_time: fmt(to),
      page_no: String(page),
      page_size: '50',
    })
    const found = findObjects(json, ['order_status']).filter((o) => o.order_id || o.order_number || o.sub_order_id)
    orders.push(...found)
    if (found.length < 50) break
  }
  const num = (v) => {
    const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''))
    return Number.isFinite(n) ? n : 0
  }
  return orders.map((o) => ({
    orderId: String(o.sub_order_id || o.order_id || o.order_number),
    productId: String(o.product_id || ''),
    productTitle: String(o.product_title || ''),
    status: String(o.order_status || ''),
    paidAmount: num(o.paid_amount ?? o.finished_amount),
    estimatedCommission: num(o.estimated_paid_commission ?? o.estimated_finished_commission),
    finalCommission: num(o.new_buyer_bonus_commission) + num(o.estimated_finished_commission ?? 0),
    currency: String(o.settled_currency || o.paid_currency || 'USD'),
    paidAt: o.paid_time || o.created_time || null,
    settled: /settled|finished|completed/i.test(String(o.order_status || '')) && Boolean(o.finished_time),
    trackingId: String(o.tracking_id || ''),
  }))
}
