import { HttpError } from './http.js'
import { aliexpressConfigured, callAliexpress, findObjects, generateAliexpressLinks } from './affiliate/aliexpress.js'
import { fetchPageHtml, extractImageFromHtml, resolveItemIdFromRedirect } from '../productImage.js'
import { linkWithSku, parseVariants, productKey } from './productInfo.js'

/**
 * The models (colors / sizes) under one product link, for choosing the exact one
 * that goes into the library (studio › "בחירת דגם ועיבוד תמונה").
 *
 * AliExpress, in order:
 *  1. aliexpress.affiliate.productdetail.get — title, price, all product images.
 *  2. aliexpress.affiliate.product.sku.detail.get — every model with its SKU id,
 *     name, color, size, picture and price (needs that API's permission on the app).
 *  3. Without that permission: the models read from the product page (via the scraper).
 * Every step that fails is reported in `sources`, so the screen can say what is missing.
 */

const IMAGE = /^https?:\/\/[^\s"]+\.(?:jpe?g|png|webp|avif)(?:[?#][^\s"]*)?$/i
const str = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** AliExpress thumbnails (…jpg_50x50.jpg, .avif) → the full-size picture. */
export function fullSizeImage(url) {
  let value = str(url, 2000)
  if (value.startsWith('//')) value = `https:${value}`
  return value.replace(/(\.(?:jpe?g|png|webp))_(?:\d+x\d+|Q\d+)[^/]*$/i, '$1').replace(/(\.(?:jpe?g|png|webp))\.avif$/i, '$1')
}

export async function aliexpressProductId(url) {
  const key = productKey(url)
  if (key.startsWith('aliexpress:')) return key.slice('aliexpress:'.length)
  if (/(?:s\.click|a)\.aliexpress\.com/i.test(url)) return (await resolveItemIdFromRedirect(url).catch(() => null)) || ''
  return ''
}

/** productdetail.get → { title, price, currency, images, url, category }. */
export async function aliexpressDetail(productId) {
  const json = await callAliexpress('aliexpress.affiliate.productdetail.get', {
    product_ids: productId,
    target_currency: 'ILS',
    target_language: 'EN',
    country: 'IL',
    tracking_id: process.env.ALIEXPRESS_TRACKING_ID,
  })
  const product = findObjects(json, ['product_id', 'product_title'])[0]
  if (!product) return null
  const images = [product.product_main_image_url, ...(findObjects(product, ['string'])[0]?.string || [])].map(fullSizeImage).filter((u) => IMAGE.test(u))
  return {
    title: str(product.product_title),
    price: str(product.target_app_sale_price || product.app_sale_price || product.target_sale_price || product.sale_price, 20),
    currency: str(product.target_app_sale_price_currency || product.target_sale_price_currency || 'ILS', 8),
    images: [...new Set(images)].slice(0, 12),
    category: str(product.second_level_category_name || product.first_level_category_name, 80),
    rating: str(product.evaluate_rate, 12),
    shop: str(product.shop_name, 120),
  }
}

const COLOR = /colou?r|צבע|色/i
const SIZE = /size|מידה|dimension|length|width|尺寸|specification|spec/i

/** Every string under `value` that looks like a picture. */
function imagesIn(value, out = []) {
  if (typeof value === 'string') {
    if (IMAGE.test(value) || /^\/\/[^\s"]+\.(?:jpe?g|png|webp)/i.test(value)) out.push(fullSizeImage(value))
  } else if (Array.isArray(value)) value.forEach((v) => imagesIn(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => imagesIn(v, out))
  return out
}

/** The property pairs (name → value) of one SKU, whatever the response nesting is called. */
function propertiesOf(sku) {
  const props = []
  const visit = (value) => {
    if (Array.isArray(value)) return value.forEach(visit)
    if (!value || typeof value !== 'object') return
    const name = value.sku_property_name || value.property_name || value.attr_name || value.sku_attr_name || value.name
    const val = value.property_value_definition_name || value.sku_property_value || value.property_value_name || value.attr_value || value.sku_attr_value || value.value
    if (typeof name === 'string' && (typeof val === 'string' || typeof val === 'number') && name !== 'sku_id') props.push({ name: str(name, 60), value: str(val, 80) })
    else Object.values(value).forEach(visit)
  }
  Object.entries(sku).forEach(([k, v]) => {
    if (v && typeof v === 'object') visit(v)
    // Flat "Color:Green;Size:30x50cm" strings.
    else if (typeof v === 'string' && /attr|propert/i.test(k) && v.includes(':') && !/^https?:/.test(v)) {
      for (const pair of v.split(/[;,]/)) {
        // AliExpress ids with the display name: "14:193#Pink".
        const named = pair.match(/^\s*\d+:\d+#(.+)$/)
        if (named) {
          props.push({ name: '', value: str(named[1], 80) })
          continue
        }
        const [n, ...rest] = pair.split(':')
        const val = rest.join(':').replace(/#.*$/, '')
        if (n && val && !/^\d+$/.test(n)) props.push({ name: str(n, 60), value: str(val, 80) })
      }
    }
  })
  return props
}

/** sku.detail.get → models. Returns null when the app has no permission for it. */
export async function aliexpressSkus(productId) {
  let json
  try {
    json = await callAliexpress('aliexpress.affiliate.product.sku.detail.get', {
      product_id: productId,
      ship_to_country: 'IL',
      target_currency: 'ILS',
      target_language: 'EN',
      need_deliver_info: 'Yes',
    })
  } catch (err) {
    if (err.code === 'InsufficientPermission' || /permission/i.test(err.message)) return null
    throw err
  }
  const seen = new Set()
  const models = []
  for (const sku of findObjects(json, ['sku_id'])) {
    const skuId = str(sku.sku_id, 40)
    if (!/^\d+$/.test(skuId) || seen.has(skuId)) continue
    seen.add(skuId)
    const props = propertiesOf(sku)
    const color = props.find((p) => COLOR.test(p.name))?.value || ''
    const size = props.find((p) => SIZE.test(p.name))?.value || ''
    const price = Object.entries(sku).find(([k, v]) => /sale_price|price/i.test(k) && /^\d+(\.\d+)?$/.test(String(v)))?.[1]
    const stock = sku.available_stock ?? sku.sku_stock ?? sku.stock ?? sku.inventory ?? sku.available
    const available = stock===undefined||stock===null ? null : stock===true||stock==='true'||Number.isFinite(Number(stock))&&Number(stock)>0 ? true : stock===false||stock==='false'||Number(stock)===0 ? false : null
    const currency = str(sku.target_sale_price_currency||sku.sale_price_currency||sku.currency||sku.currency_code,8)
    const deliveryIsrael = (sku.ship_to_country==='IL'||sku.delivery_country==='IL')&&(sku.can_ship===true||sku.can_ship==='true'||sku.deliverable===true||sku.deliverable==='true')
    models.push({
      skuId,
      name: props.map((p) => p.value).join(' · ') || color || size || skuId,
      color,
      size,
      image: imagesIn(sku)[0] || '',
      price: price ? str(price, 20) : '',
      available, currency, deliveryIsrael,
    })
  }
  return models.slice(0, 80)
}

/** The product's affiliate link to that exact model, and whether the redirect keeps the model. */
export async function variantAffiliateLink(url, skuId) {
  const source = skuId ? linkWithSku(url, skuId) : url
  if (!aliexpressConfigured() || !/aliexpress\./i.test(source)) return { source, affiliateLink: '', status: 'skipped', keepsVariant: null }
  try {
    const link = (await generateAliexpressLinks([source])).get(source) || ''
    if (!link) return { source, affiliateLink: '', status: 'failed', message: 'המוצר לא נמצא בתוכנית השותפים של AliExpress', keepsVariant: null }
    let keepsVariant = null
    if (skuId) {
      // The short link answers with a redirect to the product page: the model must still be in it.
      const res = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(8000) }).catch(() => null)
      const location = res?.headers.get('location') || ''
      if (location) keepsVariant = location.includes(`sku_id=${skuId}`)
    }
    return { source, affiliateLink: link, status: 'converted', keepsVariant }
  } catch (err) {
    return { source, affiliateLink: '', status: 'failed', message: str(err.message, 200), keepsVariant: null }
  }
}

/**
 * Everything the variant picker shows for one link.
 * sources: where each part came from ('api' | 'page' | 'none') + notes for the admin.
 */
export async function productVariants(url) {
  const link = str(url, 2000)
  if (!/^https?:\/\//i.test(link)) throw new HttpError(400, 'יש להדביק קישור מוצר')
  const notes = []
  const result = { url: link, productId: '', title: '', price: '', currency: '', images: [], variants: [], category: '', sources: { detail: 'none', variants: 'none' }, notes }
  const productId = await aliexpressProductId(link)
  result.productId = productId
  if (productId) result.url = `https://www.aliexpress.com/item/${productId}.html`

  if (productId && aliexpressConfigured()) {
    try {
      const detail = await aliexpressDetail(productId)
      if (detail) Object.assign(result, detail, { sources: { ...result.sources, detail: 'api' } })
      else notes.push('המוצר לא נמצא ב-API של AliExpress (ייתכן שאינו בתוכנית השותפים)')
    } catch (err) {
      notes.push('פרטי המוצר מ-AliExpress: ' + str(err.message, 160))
    }
    try {
      const skus = await aliexpressSkus(productId)
      if (skus === null) notes.push('לאפליקציית AliExpress אין עדיין הרשאה לממשק הדגמים (product.sku.detail.get)')
      else if (skus.length) {
        result.variants = skus
        result.sources.variants = 'api'
      }
    } catch (err) {
      notes.push('דגמים מ-AliExpress: ' + str(err.message, 160))
    }
  }

  // The page itself: models (and images when the API had none).
  if (!result.variants.length || !result.images.length) {
    try {
      const page = await fetchPageHtml(result.url)
      const html = page.html || ''
      if (!result.variants.length) {
        const models = parseVariants(html).map((v) => ({ skuId: v.skuId, name: v.name, color: v.name, size: '', image: fullSizeImage(v.image), price: '', available: null }))
        if (models.length) {
          result.variants = models
          result.sources.variants = 'page'
        }
      }
      if (!result.images.length) {
        const list = html.match(/"imagePathList"\s*:\s*\[([^\]]+)\]/)?.[1]
        const images = list ? [...list.matchAll(/"([^"]+)"/g)].map((m) => fullSizeImage(m[1])) : []
        const og = extractImageFromHtml(html)
        if (og) images.push(fullSizeImage(og))
        result.images = [...new Set(images.filter((u) => IMAGE.test(u)))].slice(0, 12)
        if (result.images.length) result.sources.detail = result.sources.detail === 'api' ? 'api' : 'page'
      }
      if (!result.title) result.title = str(html.match(/<title>([^<]+)/i)?.[1]?.replace(/\s*-\s*AliExpress.*$/i, ''))
    } catch (err) {
      notes.push('קריאת עמוד המוצר: ' + str(err.message, 160))
    }
    if (!result.variants.length) notes.push('לא נמצאו דגמים בקישור: אפשר לבחור תמונה ולכתוב את שם הדגם, הצבע והמידה ידנית')
  }
  return result
}

/**
 * Suggested library tags for an approved product (editable in the studio):
 * category (from the studio's list), styles, colors, materials and free tags.
 */
export async function suggestProductTags({ title = '', variant = '', image = '', categories = [] }) {
  const { geminiJson, geminiConfigured } = await import('./gemini.js')
  if (!geminiConfigured()) throw new HttpError(503, 'שירות ה-AI לא מוגדר בשרת')
  const parts = [
    {
      text:
        'You tag products for Petite Dreams kids-room design library. Apply timeless, high-end editorial design with controlled motifs; many styles, not only Nordic. Use actual model photo, never infer style, theme, colours, dimensions, use or safety from requested category. Answer in Hebrew, JSON only: ' +
        '{"category": one of the given categories exactly, "styles": [..], "colors": [..], "materials": [..], "tags": [..], "location": [..]}. ' +
        'Colors: the product\'s real colors as plain Hebrew color names. Only what the photo and title show; no guesses.\n' +
        `Categories: ${categories.slice(0, 60).join(', ')}\nTitle: ${str(title, 300)}\nModel: ${str(variant, 120)}`,
    },
  ]
  if (/^https?:\/\//.test(image)) {
    try {
      const res = await fetch(image, { signal: AbortSignal.timeout(15000) })
      if (res.ok) {
        const sharp = (await import('sharp')).default
        const jpeg = await sharp(Buffer.from(await res.arrayBuffer())).resize({ width: 640, height: 640, fit: 'inside' }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer()
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: jpeg.toString('base64') } })
      }
    } catch {
      // Tags from the title alone.
    }
  }
  const answer = await geminiJson(parts, { timeoutMs: 40000 })
  const words = (v) => (Array.isArray(v) ? v.map((x) => str(x, 40)).filter(Boolean).slice(0, 8) : [])
  return {
    category: categories.includes(answer?.category) ? answer.category : '',
    styles: words(answer?.styles),
    colors: words(answer?.colors),
    materials: words(answer?.materials),
    tags: words(answer?.tags),
    location: words(answer?.location),
  }
}
