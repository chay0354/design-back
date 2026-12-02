import { extractImageFromHtml, fetchPageHtml, resolveItemIdFromRedirect } from '../productImage.js'
import crypto from 'node:crypto'
import { geminiConfigured, geminiJson } from './gemini.js'
import { getAdmin } from './supabaseAdmin.js'

/**
 * Product details from a shop link (admin › "הדבקת לינקים"): name, image, price,
 * availability and supplier, plus a short Hebrew name and section suggested by AI.
 * Whatever cannot be read stays empty for the admin to fill in.
 */

const SECTIONS = ['base', 'magic', 'furniture']

/**
 * The same product behind different links: AliExpress item id (any country site,
 * tracking parameters, short links), IKEA article number, otherwise host + path.
 */
export function productKey(url) {
  const value = String(url || '').trim()
  const ali = value.match(/aliexpress\.[a-z.]+\/item\/(\d+)\.html/i) || value.match(/[?&](?:productId|itemId)=(\d{6,})/i)
  if (ali) return `aliexpress:${ali[1]}`
  const ikea = value.match(/ikea\.com\/.*?(\d{8})(?:\/|$|\?|#)/i)
  if (ikea) return `ikea:${ikea[1]}`
  try {
    const parsed = new URL(value)
    return `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}`.toLowerCase()
  } catch {
    return value.toLowerCase()
  }
}

const decode = (text) =>
  String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()

const meta = (html, name) => {
  const a = html.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${name}["'][^>]+content=["']([^"']*)["']`, 'i'))
  const b = html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name|itemprop)=["']${name}["']`, 'i'))
  return decode(a?.[1] ?? b?.[1] ?? '')
}

/** Reads what it can from the page HTML. Exported for tests. */
export function parseProductHtml(html, url) {
  const title =
    meta(html, 'og:title') ||
    decode(html.match(/"subject"\s*:\s*"([^"]{3,300})"/)?.[1]) ||
    decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]).replace(/\s*[-|]\s*AliExpress.*$/i, '')
  const priceText =
    meta(html, 'og:price:amount') ||
    meta(html, 'product:price:amount') ||
    meta(html, 'price') ||
    html.match(/"(?:formatedActivityPrice|formatedPrice|salePrice|minPrice)"\s*:\s*"?([^",}]+)/)?.[1] ||
    html.match(/"price"\s*:\s*"?(\d+(?:[.,]\d+)?)/)?.[1] ||
    ''
  const currency = meta(html, 'og:price:currency') || meta(html, 'product:price:currency') || meta(html, 'priceCurrency') || ''
  const availability = (meta(html, 'og:availability') || meta(html, 'product:availability') || html.match(/"availability"\s*:\s*"([^"]+)"/)?.[1] || '').toLowerCase()
  const soldOut = /out ?of ?stock|soldout|sold out|discontinued|אזל מהמלאי/.test(availability) || /"(?:isOffline|itemOffline)"\s*:\s*true/i.test(html)
  let supplier = ''
  try {
    supplier = new URL(url).hostname.replace(/^www\./, '')
  } catch {
    // keep empty
  }
  // Variants offered (colors / sizes) and the product's dimensions, when the page lists them.
  const variants = [...new Set([...html.matchAll(/"propertyValue(?:DisplayName|Name)"\s*:\s*"([^"]{1,60})"/g)].map((m) => decode(m[1])))].slice(0, 20)
  const dims = [...html.matchAll(/"attrName"\s*:\s*"([^"]{1,40})"\s*,\s*"attrValue"\s*:\s*"([^"]{1,80})"/g)]
    .filter((m) => /size|dimension|measure|length|width|height|מיד/i.test(m[1]))
    .map((m) => `${decode(m[1])}: ${decode(m[2])}`)
  return {
    variants,
    dimensions: [...new Set(dims)].slice(0, 4).join(' · '),
    title: title.slice(0, 300),
    image: extractImageFromHtml(html) || '',
    price: decode(priceText).slice(0, 40),
    currency: currency.slice(0, 8),
    available: soldOut ? false : availability ? /instock|in stock|available/.test(availability) || null : null,
    supplier,
  }
}

async function inspectOne(url) {
  const result = { url, key: productKey(url), title: '', image: '', price: '', currency: '', available: null, supplier: '', variants: [], dimensions: '', problem: '' }
  try {
    // Short links (s.click / a.aliexpress) — learn the item id first.
    if (!result.key.startsWith('aliexpress:') && /aliexpress\./i.test(url)) {
      const id = await resolveItemIdFromRedirect(url).catch(() => null)
      if (id) result.key = `aliexpress:${id}`
    }
    const page = await fetchPageHtml(url)
    Object.assign(result, parseProductHtml(page.html, page.finalUrl || url))
    if (!result.title && !result.image) result.problem = 'לא הצלחנו לקרוא את פרטי המוצר מהדף — אפשר למלא ידנית'
  } catch {
    result.problem = 'האתר לא איפשר לקרוא את הדף — אפשר למלא ידנית'
  }
  return result
}

/** Short Hebrew names and a section for each product, from its original title. */
export async function suggestNames(products) {
  if (!geminiConfigured() || products.length === 0) return products.map(() => ({ name: '', section: '' }))
  const list = products.map((p, i) => `${i}. ${p.title || '(no title)'} — ${p.url}`).join('\n')
  try {
    const answer = await geminiJson([
      {
        text:
          'These are products for a kids\' room design package. For each, give a short, clear Hebrew product name (2–5 words, e.g. "מנורת לילה ענן", "שטיח עגול בז׳") ' +
          'and the section it belongs to: "base" (מוצרי בסיס: wall paint, textiles, rug, curtains, bedding, lighting), ' +
          '"magic" (משלימים את הקסם: decorations, frames, posters, stickers, shelves decor, toys) or "furniture" (ריהוט משלים לבחירה: furniture).\n' +
          `${list}\nAnswer JSON: {"items":[{"index":0,"name":"...","section":"base"}]}`,
      },
    ])
    const items = Array.isArray(answer?.items) ? answer.items : []
    return products.map((_, i) => {
      const found = items.find((x) => Number(x.index) === i)
      return { name: String(found?.name || '').slice(0, 80), section: SECTIONS.includes(found?.section) ? found.section : '' }
    })
  } catch {
    return products.map(() => ({ name: '', section: '' }))
  }
}

/** Inspects up to 12 links (a few at a time) and adds AI name suggestions. */
export async function inspectProducts(urls) {
  const list = urls.slice(0, 12)
  const results = new Array(list.length)
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(3, list.length) }, async () => {
      while (cursor < list.length) {
        const index = cursor++
        results[index] = await inspectOne(list[index])
      }
    }),
  )
  const names = await suggestNames(results)
  return results.map((r, i) => ({ ...r, suggestedName: names[i].name, suggestedSection: names[i].section }))
}

/** All product images on the page (AliExpress image list, og:image), up to 12. */
export async function productGallery(url) {
  const page = await fetchPageHtml(url)
  const html = page.html
  const images = new Set()
  const list = html.match(/"imagePathList"\s*:\s*\[([^\]]+)\]/)?.[1]
  if (list) for (const m of list.matchAll(/"([^"]+)"/g)) images.add(m[1].startsWith('//') ? `https:${m[1]}` : m[1])
  const og = extractImageFromHtml(html)
  if (og) images.add(og)
  return [...images].filter((u) => /^https?:\/\//.test(u)).slice(0, 12)
}

/**
 * Saves a product image in the site's storage (package-images/products/…), so
 * the product keeps its picture even if the shop page disappears.
 */
export async function storeProductImage(url) {
  if (/\/storage\/v1\/object\/public\/package-images\//.test(url)) return url
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`לא הצלחנו להוריד את התמונה (${res.status})`)
  const type = (res.headers.get('content-type') || '').split(';')[0].trim()
  if (!/^image\/(jpeg|png|webp|avif)$/.test(type)) throw new Error('הקובץ אינו תמונה נתמכת')
  const buffer = Buffer.from(await res.arrayBuffer())
  if (buffer.length > 8 * 1024 * 1024) throw new Error('התמונה גדולה מדי')
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : type === 'image/avif' ? 'avif' : 'jpg'
  const path = `products/${crypto.createHash('sha1').update(url).digest('hex')}.${ext}`
  const storage = getAdmin().storage.from('package-images')
  const { error } = await storage.upload(path, buffer, { contentType: type, upsert: true })
  if (error) throw error
  return storage.getPublicUrl(path).data.publicUrl
}
