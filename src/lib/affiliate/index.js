import { aliexpressConfigured, generateAliexpressLinks, isAliexpressUrl } from './aliexpress.js'

/**
 * Affiliate links for product URLs, per supplier. Built so more programs can be
 * added next to AliExpress. Status per link:
 *   converted     — affiliate link created
 *   not_eligible  — the supplier is connected, but this product earns no commission
 *   error         — the conversion failed (try again later)
 *   no_program    — this supplier is not connected to an affiliate program
 *   not_configured— the program exists but its keys are not set on the server
 */

const PROVIDERS = [
  {
    id: 'aliexpress',
    label: 'AliExpress',
    matches: isAliexpressUrl,
    configured: aliexpressConfigured,
    generate: generateAliexpressLinks,
  },
]

export function affiliateStatus() {
  return PROVIDERS.map((p) => ({ id: p.id, label: p.label, configured: p.configured() }))
}

export async function convertLinks(urls) {
  const unique = [...new Set(urls.map((u) => String(u || '').trim()).filter((u) => /^https?:\/\//i.test(u)))]
  const results = new Map(unique.map((url) => [url, { url, status: 'no_program', affiliateLink: '', message: 'הספק לא מחובר לתוכנית אפיליאייט' }]))
  for (const provider of PROVIDERS) {
    const mine = unique.filter((url) => provider.matches(url))
    if (!mine.length) continue
    if (!provider.configured()) {
      for (const url of mine) results.set(url, { url, status: 'not_configured', affiliateLink: '', message: `חשבון האפיליאייט של ${provider.label} עדיין לא חובר` })
      continue
    }
    try {
      const links = await provider.generate(mine)
      for (const url of mine) {
        const link = links.get(url)
        results.set(
          url,
          link
            ? { url, status: 'converted', affiliateLink: link, message: '' }
            : { url, status: 'not_eligible', affiliateLink: '', message: 'המוצר לא משתתף בתוכנית האפיליאייט (אין עמלה)' },
        )
      }
    } catch (err) {
      for (const url of mine) results.set(url, { url, status: 'error', affiliateLink: '', message: `תקלה בהמרה: ${err.message}` })
    }
  }
  return unique.map((url) => results.get(url))
}

/** Puts affiliate fields on an item whose link was converted (or clears stale ones). */
export function withAffiliate(item, result) {
  if (!result || result.status === 'not_configured') return item
  return {
    ...item,
    affiliateFor: result.url,
    affiliateStatus: result.status,
    affiliateLink: result.affiliateLink || '',
    affiliateMessage: result.message || '',
    // Which account the link was made for — a link from another tracking id is converted again.
    affiliateTrackingId: result.status === 'converted' ? process.env.ALIEXPRESS_TRACKING_ID || '' : '',
  }
}

/**
 * Does this item need converting? New or changed links, links converted for a
 * different account, and — when retrying — links whose conversion failed.
 */
export function needsAffiliate(item, { retryFailed = false } = {}) {
  const link = String(item?.link || '').trim()
  if (!/^https?:\/\//i.test(link)) return false
  if (item.affiliateFor !== link) return true
  if (item.affiliateStatus === 'converted') return item.affiliateTrackingId !== (process.env.ALIEXPRESS_TRACKING_ID || '')
  return retryFailed && item.affiliateStatus === 'error'
}
