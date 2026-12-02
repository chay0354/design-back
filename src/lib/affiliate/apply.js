import { fetchAll, getAdmin, unwrap } from '../supabaseAdmin.js'
import { isThemeProductsRowId } from '../themeProducts.js'
import { convertLinks, needsAffiliate, withAffiliate } from './index.js'

/**
 * Applies affiliate links to products stored in app_packages: theme lists
 * (main list, adjustments, wall items), age-wide lists and older per-color
 * packages. Only links without a current conversion are sent to the API.
 */

/** Calls fn on every product item of a stored row's data; returns the new data. */
export function mapRowItems(rowId, data, fn) {
  if (!data) return data
  if (isThemeProductsRowId(rowId) && data.products) {
    const p = data.products
    const products = {
      ...p,
      master: Object.fromEntries(Object.entries(p.master || {}).map(([k, items]) => [k, (items || []).map(fn)])),
      layers: Object.fromEntries(
        Object.entries(p.layers || {}).map(([key, layer]) => [
          key,
          {
            ...layer,
            replaced: Object.fromEntries(Object.entries(layer.replaced || {}).map(([id, item]) => [id, fn(item)])),
            added: (layer.added || []).map((a) => ({ ...a, item: fn(a.item) })),
          },
        ]),
      ),
      wallItems: Object.fromEntries(Object.entries(p.wallItems || {}).map(([k, item]) => [k, fn(item)])),
      ...(p.ageShared ? { ageShared: { ...p.ageShared, replaced: Object.fromEntries(Object.entries(p.ageShared.replaced || {}).map(([k, item]) => [k, fn(item)])) } } : {}),
    }
    return { ...data, products }
  }
  if (Array.isArray(data.shoppingCategories)) {
    return { ...data, shoppingCategories: data.shoppingCategories.map((c) => ({ ...c, items: (c.items || []).map(fn) })) }
  }
  return data
}

/**
 * Converts every stored link that needs it, in one pass for the whole system:
 * all pending links are collected first and sent in batches (the API takes up
 * to 50 per call), then every package, list and library row is updated —
 * including packages customers already bought, which show the live list.
 */
export async function convertAllStoredLinks({ retryFailed = false } = {}) {
  const rows = await fetchAll('app_packages', (q) => q.select('id, data').order('sort_order'))
  const pending = new Set()
  for (const row of rows) {
    mapRowItems(row.id, row.data, (item) => {
      if (needsAffiliate(item, { retryFailed })) pending.add(String(item.link).trim())
      return item
    })
  }
  const summary = { links: pending.size, converted: 0, not_eligible: 0, error: 0, no_program: 0, not_configured: 0, rows: 0, failed: [] }
  if (!pending.size) return summary
  const results = new Map((await convertLinks([...pending])).map((r) => [r.url, r]))
  for (const r of results.values()) {
    summary[r.status] = (summary[r.status] || 0) + 1
    if (r.status === 'error' && summary.failed.length < 50) summary.failed.push({ url: r.url, message: r.message })
  }
  for (const row of rows) {
    const data = mapRowItems(row.id, row.data, (item) =>
      needsAffiliate(item, { retryFailed }) ? withAffiliate(item, results.get(String(item.link).trim())) : item,
    )
    if (JSON.stringify(data) !== JSON.stringify(row.data)) {
      unwrap(await getAdmin().from('app_packages').update({ data, updated_at: new Date().toISOString() }).eq('id', row.id))
      summary.rows += 1
    }
  }
  return summary
}

let knownCache = { at: 0, links: new Set(), hosts: new Set() }

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return ''
  }
}

/** A link the click redirect may send customers to: a stored product link, or the same shop. */
export async function isAllowedRedirect(url) {
  const { links, hosts } = await knownLinks()
  return links.has(url) || hosts.has(hostOf(url))
}

/** Every product / affiliate link (and its shop) currently in the packages (for the click redirect). */
export async function knownLinks() {
  if (Date.now() - knownCache.at < 5 * 60 * 1000) return knownCache.links
  const rows = await fetchAll('app_packages', (q) => q.select('id, data'))
  const links = new Set()
  for (const row of rows) {
    mapRowItems(row.id, row.data, (item) => {
      if (item?.link) links.add(String(item.link).trim())
      if (item?.affiliateLink) links.add(String(item.affiliateLink).trim())
      return item
    })
  }
  const hosts = new Set([...links].map(hostOf).filter(Boolean))
  knownCache = { at: Date.now(), links, hosts }
  return knownCache
}
