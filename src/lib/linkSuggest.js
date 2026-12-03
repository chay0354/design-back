import { mapRowItems } from './affiliate/apply.js'
import { convertLinks } from './affiliate/index.js'
import { geminiConfigured, geminiJson, imagePart } from './gemini.js'
import { fetchAll, getAdmin, unwrap } from './supabaseAdmin.js'
import { checkLink, replaceLinkInPackage } from './linkCheck.js'
import { fetchHtmlViaScrapingBee } from '../scraperFetch.js'
import { generateWithFallback } from './geminiModels.js'

/**
 * Finds a working replacement for a broken product link.
 *
 * Sources, best first:
 *  1. a cleaned-up form of the same link (tracking removed, https, canonical AliExpress item URL) —
 *     the very same product, so it can be applied automatically,
 *  2. the same item that still works in another package of the same theme,
 *  3. a web search for the item on the supplier's site (needs SCRAPINGBEE_API_KEY).
 *
 * Every suggestion is checked before it is offered. Only (1) is ever applied without the admin's choice,
 * because (2) and (3) can be a different color or model of the item.
 */

const PRODUCT_ID_RE = /\/item\/(\d+)\.html/i
const SCRAPINGBEE_GOOGLE = 'https://app.scrapingbee.com/api/v1/store/google'
const MAX_WEB_RESULTS = 10
const MIN_NAME_SIMILARITY = 0.6
const GENERIC_NAMES = new Set(['פריט לרכישה', 'פריט', 'מוצר', 'פריט חדש', 'דקורציה', 'item', 'product'])

export function normalizeName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokens(name) {
  return new Set(normalizeName(name).split(' ').filter((token) => token.length > 1))
}

/** Names like "פריט לרכישה" say nothing about the product, so they never justify a match. */
export function isGenericName(name) {
  const normalized = normalizeName(name)
  return !normalized || GENERIC_NAMES.has(normalized) || tokens(name).size < 2
}

/** 1 for identical names, otherwise the share of words the two names have in common. */
export function nameSimilarity(a, b) {
  const left = normalizeName(a)
  const right = normalizeName(b)
  if (!left || !right) return 0
  if (left === right) return 1
  const first = tokens(a)
  const second = tokens(b)
  if (first.size === 0 || second.size === 0) return 0
  let shared = 0
  for (const token of first) if (second.has(token)) shared += 1
  return shared / (first.size + second.size - shared)
}

/** "safari-boy-0-2-warm-natural" and "animals-boy-warm-natural" both belong to the theme before the gender. */
export function themeOfPackage(packageId) {
  return String(packageId || '').match(/^(.+?)-(?:boy|girl|unisex)-/)?.[1] || String(packageId || '')
}

/** Cleaned-up forms of a link that often still work when the original stopped. */
export function urlVariants(url) {
  const variants = new Set()
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return []
  }

  const itemId = url.match(PRODUCT_ID_RE)?.[1]
  if (itemId && /aliexpress\./i.test(parsed.hostname)) {
    variants.add(`https://www.aliexpress.com/item/${itemId}.html`)
    variants.add(`https://he.aliexpress.com/item/${itemId}.html`)
  }

  const clean = new URL(parsed)
  clean.search = ''
  clean.hash = ''
  clean.protocol = 'https:'
  variants.add(clean.toString())

  // "example.com" → "www.example.com", but never "www.he.aliexpress.com".
  if (parsed.hostname.split('.').length === 2) {
    const withWww = new URL(clean)
    withWww.hostname = `www.${parsed.hostname}`
    variants.add(withWww.toString())
  }

  variants.delete(url)
  return [...variants]
}

function baseHost(hostname) {
  const parts = hostname.replace(/^www\./, '').split('.')
  return parts.length > 2 ? parts.slice(-2).join('.') : parts.join('.')
}

/**
 * A second way to find candidates: a Google search through Gemini (works without the scraping service).
 * Returns AliExpress product pages it names; every one is still checked live before it is suggested.
 */
export async function searchWithGemini({ name, notes, query }) {
  if (!geminiConfigured()) return []
  try {
    const { json } = await generateWithFallback(
      'text',
      {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text:
                  `Find up to 8 AliExpress product pages (aliexpress.com/item/<id>.html) that sell this product or a very close equivalent for a kids' room: ` +
                  `"${query || name}"${notes ? ` (${notes})` : ''}. Prefer listings with many orders and good ratings that ship to Israel. ` +
                  'Answer only with the URLs, one per line.',
              },
            ],
          },
        ],
        tools: [{ google_search: {} }],
      },
      { timeoutMs: 40000 },
    )
    const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n')
    const ids = [...new Set([...text.matchAll(/aliexpress\.[a-z.]+\/item\/(\d{10,})/gi)].map((m) => m[1]))]
    return ids.slice(0, 8).map((id) => ({ url: `https://www.aliexpress.com/item/${id}.html`, title: '' }))
  } catch {
    return []
  }
}

/** Product ids and titles from an AliExpress search results page. */
export function parseAliExpressSearch(html) {
  const found = []
  const seen = new Set()
  for (const chunk of String(html || '').split('"productId":').slice(1)) {
    const id = chunk.match(/^"?(\d{10,})/)?.[1]
    if (!id || seen.has(id)) continue
    seen.add(id)
    // The 3256… form of an id is the same product as 1005… — both open the item page.
    const title = chunk.slice(0, 4000).match(/"displayTitle":"((?:[^"\\]|\\.)*)"/)?.[1] || ''
    const head = chunk.slice(0, 6000)
    let image = head.match(/"imgUrl":"([^"]+)"/)?.[1] || ''
    if (image.startsWith('//')) image = `https:${image}`
    const rating = Number(head.match(/"(?:starRating|averageStar|evarageStar)"\s*:\s*"?([\d.]+)/)?.[1]) || null
    const soldText = head.match(/"tradeDesc"\s*:\s*"([^"]+)"/)?.[1] || ''
    const sold = soldText ? Number(soldText.replace(/[^\d]/g, '')) * (/k\+?/i.test(soldText) ? 1000 : 1) || null : null
    const price = head.match(/"formattedPrice"\s*:\s*"([^"]+)"/)?.[1] || ''
    found.push({ url: `https://www.aliexpress.com/item/${id}.html`, title: title.replace(/\\u0026/g, '&'), image, rating, sold, price })
    if (found.length >= MAX_WEB_RESULTS) break
  }
  return found
}

/** AliExpress search page through the scraping proxy (Google rarely lists product pages for Hebrew terms). */
async function searchAliExpress(query) {
  const html = await fetchHtmlViaScrapingBee(`https://www.aliexpress.com/w/wholesale-${encodeURIComponent(query)}.html`)
  return html ? parseAliExpressSearch(html) : []
}

async function searchSupplier({ query, url }) {
  const apiKey = process.env.SCRAPINGBEE_API_KEY
  if (!apiKey || !query) return []

  let host
  try {
    host = baseHost(new URL(url).hostname)
  } catch {
    return []
  }

  if (host === 'aliexpress.com') {
    const direct = await searchAliExpress(query)
    if (direct.length) return direct
  }

  const endpoint = new URL(SCRAPINGBEE_GOOGLE)
  endpoint.searchParams.set('api_key', apiKey)
  endpoint.searchParams.set('search', `${query} site:${host}`)
  endpoint.searchParams.set('nb_results', '10')

  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(30000) })
    if (!response.ok) return []
    const body = await response.json()
    const results = Array.isArray(body?.organic_results) ? body.organic_results : []
    const found = []
    for (const entry of results) {
      const link = String(entry?.url || entry?.link || '')
      let parsed
      try {
        parsed = new URL(link)
      } catch {
        continue
      }
      if (baseHost(parsed.hostname) !== host) continue
      // On AliExpress only a real product page is useful.
      if (host === 'aliexpress.com') {
        const id = link.match(PRODUCT_ID_RE)?.[1]
        if (!id) continue
        found.push({ url: `https://www.aliexpress.com/item/${id}.html`, title: String(entry?.title || '') })
      } else {
        parsed.search = ''
        parsed.hash = ''
        found.push({ url: parsed.toString(), title: String(entry?.title || '') })
      }
      if (found.length >= MAX_WEB_RESULTS) break
    }
    return found
  } catch {
    return []
  }
}

function numbersOf(name) {
  return (String(name || '').match(/\d+/g) || []).join(',')
}

async function workingRows() {
  return fetchAll('product_link_checks', (q) =>
    q.select('package_id, category, item_name, url, package_name').eq('status', 'ok'),
  )
}

/**
 * The same item, still working in another package of the same theme. Generic names never match,
 * and a one-word name ("פוסטרים") must also sit in the same shopping category.
 */
export function sameItemElsewhere(rows, check) {
  const normalized = normalizeName(check.item_name)
  if (!normalized || GENERIC_NAMES.has(normalized)) return []
  const oneWord = tokens(check.item_name).size < 2
  const theme = themeOfPackage(check.package_id)
  const byUrl = new Map()
  for (const row of rows) {
    if (row.url === check.url) continue
    if (themeOfPackage(row.package_id) !== theme) continue
    if (oneWord && row.category !== check.category) continue
    // "דקורציה 5" and "דקורציה 7" are different pieces, not the same item.
    if (numbersOf(check.item_name) !== numbersOf(row.item_name)) continue
    const score = nameSimilarity(check.item_name, row.item_name)
    if (score < MIN_NAME_SIMILARITY) continue
    const known = byUrl.get(row.url)
    if (!known || score > known.score) {
      byUrl.set(row.url, { url: row.url, score, itemName: row.item_name, packageName: row.package_name })
    }
  }
  return [...byUrl.values()].sort((a, b) => b.score - a.score)
}

/** The broken item as stored (name, notes, image) — for the search and the visual comparison. */
async function itemDetails(check) {
  const row = await getAdmin().from('app_packages').select('data').eq('id', check.package_id).maybeSingle()
  let found = null
  mapRowItems(check.package_id, row.data?.data, (item) => {
    if (!found && String(item?.link || '').trim() === check.url) found = item
    return item
  })
  return { notes: String(found?.notes || ''), image: String(found?.image || ''), name: String(found?.name || check.item_name || '') }
}

/** A small copy of a product image for the AI comparison (alicdn serves resized copies). */
async function thumbnail(url) {
  if (!/^https?:\/\//i.test(url)) return null
  const small = /alicdn\.com/.test(url) ? `${url.replace(/_\d+x\d+\.(jpg|png|webp)$/i, '')}_220x220.jpg` : url
  try {
    const res = await fetch(small, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0]
    if (!/^image\/(jpeg|png|webp)$/.test(type)) return null
    const buffer = Buffer.from(await res.arrayBuffer())
    if (buffer.length > 600000) return null
    return `data:${type};base64,${buffer.toString('base64')}`
  } catch {
    return null
  }
}

/**
 * Scores how well each search result matches the original product (type, color,
 * shape, material, size, style) — by image when available, otherwise by text.
 * Results the AI considers a poor match are dropped. Without AI, nothing is scored.
 */
async function rankByMatch(original, candidates) {
  if (!geminiConfigured() || candidates.length === 0) return candidates.map((c) => ({ ...c, match: null }))
  const originalImage = original.image ? await thumbnail(original.image) : null
  const images = await Promise.all(candidates.map((c) => (c.image ? thumbnail(c.image) : null)))
  const parts = [
    {
      text:
        `A product in a kids' room design package needs a replacement. Original: "${original.name}"${original.notes ? ` (${original.notes})` : ''}, section "${original.category}". ` +
        'Design fit matters: the replacement must be the same kind of product, with similar color, shape, material, size and style. ' +
        'Score each candidate 0–100 for how well it can replace the original, and give a short reason in Hebrew. ' +
        'Answer JSON: {"scores":[{"index":0,"score":80,"reason":"..."}]}',
    },
  ]
  if (originalImage) parts.push({ text: 'Original product image:' }, imagePart(originalImage))
  candidates.forEach((c, i) => {
    parts.push({ text: `Candidate ${i}: ${c.title || c.url}` })
    if (images[i]) parts.push(imagePart(images[i]))
  })
  try {
    const answer = await geminiJson(parts)
    const scores = Array.isArray(answer?.scores) ? answer.scores : []
    return candidates.map((c, i) => {
      const s = scores.find((x) => Number(x.index) === i)
      return { ...c, match: s ? { score: Math.max(0, Math.min(100, Number(s.score) || 0)), reason: String(s.reason || '').slice(0, 160) } : null }
    })
  } catch {
    return candidates.map((c) => ({ ...c, match: null }))
  }
}

const MIN_MATCH_SCORE = 60
const MAX_ALTERNATIVES = 4

/** A precise English search query for the same product, from its stored image and details. */
async function searchQueryFromImage(original, fallback) {
  if (!geminiConfigured() || !original.image) return fallback
  const image = await thumbnail(original.image)
  if (!image) return fallback
  try {
    const answer = await geminiJson([
      {
        text:
          `Write a short AliExpress search query (English, 3–8 words) that finds this exact product: "${original.name}"${original.notes ? ` (${original.notes})` : ''}. ` +
          'Describe product type, color, material and shape as seen in the image. Answer JSON: {"query":"..."}',
      },
      imagePart(image),
    ])
    return String(answer?.query || '').slice(0, 120) || fallback
  } catch {
    return fallback
  }
}

/**
 * One weighted score: design match first, then proven quality (rating backed by
 * many orders — not one review), availability for Israel, price and affiliate.
 */
export function weightedScore(c, cheapest) {
  const match = (c.matchScore ?? 60) / 100
  const confidence = Math.min(1, Math.log10((c.sold || 0) + 1) / 3)
  const rating = c.rating ? Math.max(0, Math.min(1, (c.rating - 3.5) / 1.5)) : 0.4
  const quality = rating * (0.3 + 0.7 * confidence)
  const availability = c.shipping === 'ok' ? 1 : c.shipping === 'none' ? 0 : 0.5
  const priceValue = Number(String(c.price || '').replace(/[^\d.]/g, '')) || null
  const price = priceValue && cheapest ? Math.min(1, cheapest / priceValue) : 0.5
  const affiliate = c.affiliate === 'converted' ? 1 : 0
  // The store's positive feedback (when known) adjusts quality: 90% is neutral, 98%+ is full.
  const store = c.storeRating ? Math.max(0, Math.min(1, (c.storeRating - 90) / 8)) : null
  const quality2 = store === null ? quality : quality * 0.7 + store * 0.3
  return Math.round((match * 0.45 + quality2 * 0.25 + availability * 0.15 + price * 0.1 + affiliate * 0.05) * 100)
}

/** Working replacement links for one broken link row. */
export async function suggestReplacements(checkId) {
  const db = getAdmin()
  const check = unwrap(await db.from('product_link_checks').select('*').eq('id', checkId).single())
  const suggestions = []
  const seen = new Set([check.url])
  const push = (entry) => {
    if (seen.has(entry.url)) return
    seen.add(entry.url)
    suggestions.push(entry)
  }

  const original = await itemDetails(check)
  const notes = original.notes
  const textQuery = [isGenericName(check.item_name) ? '' : check.item_name, notes, isGenericName(check.item_name) ? check.category : '']
    .join(' ')
    .trim()

  // 1. The same product, cleaned link.
  for (const url of urlVariants(check.url)) {
    const result = await checkLink(url, { delay: 800 })
    if (result.status === 'ok') push({ url, source: 'variant', sourceLabel: 'אותו מוצר — ניסוח נקי של הקישור', title: '', verified: true, details: result.details || null })
  }

  // 2. The same item still working in another package of the theme.
  for (const match of sameItemElsewhere(await workingRows(), check).slice(0, 2)) {
    push({ url: match.url, source: 'other-package', sourceLabel: `אותו פריט בחבילה "${match.packageName}" — ייתכן שונה בצבע`, title: match.itemName, verified: true })
  }

  // 3. Search by the stored image (the same product from other sellers first), then rank.
  const query = await searchQueryFromImage({ name: original.name, notes, image: original.image }, textQuery)
  const diagnostics = []
  let candidates = (await searchSupplier({ query, url: check.url })).slice(0, 10)
  diagnostics.push(`חיפוש באתר הספק: ${candidates.length} תוצאות${process.env.SCRAPINGBEE_API_KEY ? '' : ' (שירות הסריקה לא מוגדר)'}`)
  if (candidates.length < 4 && /aliexpress\./i.test(check.url)) {
    const extra = (await searchWithGemini({ name: original.name, notes, query })).filter((c) => !candidates.some((x) => x.url === c.url))
    diagnostics.push(`חיפוש Google דרך Gemini: ${extra.length} תוצאות`)
    candidates = [...candidates, ...extra].slice(0, 10)
  }
  const matched = await rankByMatch({ name: original.name, notes, image: original.image, category: check.category }, candidates)
  const ranked = matched
    .filter((hit) => !hit.match || hit.match.score >= MIN_MATCH_SCORE)
    .sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0))
    .slice(0, 6)

  // Check the best ones as a shopper in Israel: open, in stock, ships here, shipping cost and time.
  const affiliate = ranked.length ? new Map((await convertLinks(ranked.map((h) => h.url)).catch(() => [])).map((r) => [r.url, r.status])) : new Map()
  diagnostics.push(`אחרי סינון התאמה לעיצוב: ${ranked.length}`)
  const enriched = []
  for (const hit of ranked) {
    const result = await checkLink(hit.url, { delay: 800 })
    if (result.status === 'broken') continue // removed, out of stock, variant gone or no shipping to Israel
    enriched.push({
      url: hit.url,
      source: 'search',
      title: hit.title,
      image: hit.image || '',
      matchScore: hit.match?.score ?? null,
      matchReason: hit.match?.reason ?? '',
      rating: hit.rating ?? null,
      sold: hit.sold ?? null,
      price: hit.price || '',
      shipping: result.details?.shipping || 'unknown',
      shippingCost: result.details?.shippingCost || '',
      delivery: result.details?.delivery || '',
      storeRating: result.details?.storeRating ?? null,
      affiliate: affiliate.get(hit.url) || null,
      verified: result.status === 'ok',
    })
  }
  diagnostics.push(`אחרי בדיקת זמינות ומשלוח לישראל: ${enriched.length}`)
  const prices = enriched.map((c) => Number(String(c.price).replace(/[^\d.]/g, ''))).filter((n) => n > 0)
  const cheapest = prices.length ? Math.min(...prices) : null
  enriched
    .map((c) => ({ ...c, score: weightedScore(c, cheapest) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_ALTERNATIVES)
    .forEach((c) =>
      push({
        ...c,
        sourceLabel:
          c.matchScore && c.matchScore >= 90
            ? `כנראה אותו מוצר אצל מוכר אחר · התאמה ${c.matchScore}%`
            : c.matchScore
              ? `מוצר דומה · התאמה ${c.matchScore}% — ${c.matchReason}`
              : 'מוצר דומה מחיפוש — כדאי לוודא שהוא מתאים לעיצוב',
      }),
    )

  return { suggestions, original: { name: original.name, image: original.image, notes }, diagnostics }
}

/**
 * Replaces broken links with a cleaned-up form of the same link that opens.
 * Same product, so it is safe to apply on its own; anything else is left for the admin to choose.
 * Call again with the returned `attempted` urls as `exclude` until `remaining` is 0.
 */
export async function autoFixBrokenLinks({ exclude = [], budgetMs = 80000 } = {}) {
  const deadline = Date.now() + budgetMs
  const skip = new Set(exclude)
  const broken = await fetchAll('product_link_checks', (q) => q.select('*').eq('status', 'broken'))
  const groups = new Map()
  for (const row of broken) {
    if (skip.has(row.url)) continue
    if (!groups.has(row.url)) groups.set(row.url, row)
  }

  const attempted = []
  const fixed = []
  const urls = [...groups.keys()]
  let cursor = 0

  while (cursor < urls.length && Date.now() < deadline) {
    const url = urls[cursor]
    cursor += 1
    attempted.push(url)
    const row = groups.get(url)

    let working = null
    for (const variant of urlVariants(url)) {
      const result = await checkLink(variant, { delay: 800 })
      if (result.status === 'ok') {
        working = variant
        break
      }
    }
    if (!working) continue

    const result = await replaceLinkInPackage(row.id, working, { everywhere: true })
    if (result.status === 'ok') fixed.push({ from: url, to: working, itemName: row.item_name, packages: result.replaced })
  }

  return { fixed, attempted, remaining: urls.length - cursor }
}

/** The room visualizations of the package a link row belongs to (theme rows: every scale × wall). */
async function visualizationsFor(packageId) {
  const db = getAdmin()
  if (String(packageId).startsWith('theme-products:')) {
    const mediaId = `theme-media:${String(packageId).slice('theme-products:'.length)}`
    const { data } = await db.from('app_packages').select('data').eq('id', mediaId).maybeSingle()
    const renders = data?.data?.media?.renders || {}
    return Object.values(renders).map((slot) => slot?.hero).filter(Boolean)
  }
  const { data } = await db.from('app_packages').select('data').eq('id', packageId).maybeSingle()
  return [data?.data?.heroImage].filter(Boolean)
}

/**
 * Does a replacement product fit the package's visualization? (AI, before replacing in bought packages.)
 * Returns { score 0–100, reason, render } or { score: null, reason } when it cannot be checked.
 */
export async function matchToVisualization(checkId, candidate) {
  const db = getAdmin()
  const check = unwrap(await db.from('product_link_checks').select('*').eq('id', checkId).single())
  const renders = await visualizationsFor(check.package_id)
  if (!renders.length) return { score: null, reason: 'אין הדמיה לחבילה הזו — אין מה להשוות' }
  if (!geminiConfigured()) return { score: null, reason: 'Gemini לא מחובר', render: renders[0] }
  if (!candidate?.image) return { score: null, reason: 'אין תמונה למוצר החלופי', render: renders[0] }
  const [render, product] = await Promise.all([thumbnail(renders[0]), thumbnail(candidate.image)])
  if (!render || !product) return { score: null, reason: 'לא הצלחנו לטעון את התמונות', render: renders[0] }
  try {
    const answer = await geminiJson([
      {
        text:
          `This is a kids' room design visualization. The product "${check.item_name}" (section "${check.category}") appears in it and must be replaced. ` +
          `Candidate replacement: "${candidate.title || ''}". Judge only whether the candidate keeps the look of the room: color, material, shape and style next to the rest of the design. ` +
          'Answer JSON: {"score":0-100,"reason":"short reason in Hebrew"}',
      },
      { text: 'Room visualization:' },
      imagePart(render),
      { text: 'Candidate product:' },
      imagePart(product),
    ])
    const score = Math.max(0, Math.min(100, Number(answer?.score) || 0))
    return { score, reason: String(answer?.reason || '').slice(0, 200), render: renders[0] }
  } catch {
    return { score: null, reason: 'הבדיקה נכשלה', render: renders[0] }
  }
}
