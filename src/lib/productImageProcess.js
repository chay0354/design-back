import crypto from 'node:crypto'
import sharp from 'sharp'
import { HttpError } from './http.js'
import { saveJpeg, storeProductImage } from './productInfo.js'
import { fullSizeImage } from './productVariants.js'

/**
 * Catalog photo of a product: the supplier's own pixels on a pure white square.
 *
 * Nothing is redrawn. The product keeps its exact colors, texture and details:
 *  - A photo that already has a clean white background is only trimmed and centered.
 *  - Otherwise the product is cut out with a mask and placed on white:
 *    the mask comes from Gemini segmentation (it only says which pixels are the product),
 *    or, without it, from a plain background color around the edges.
 * Captions, badges and props outside the product disappear with the background;
 * anything printed over the product itself is left as it is.
 */

const SIZE = 1200
const MARGIN = 0.08
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta'
const SEGMENT_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro']

export async function download(url) {
  const res = await fetch(fullSizeImage(url), { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0' } })
  if (!res.ok) throw new HttpError(400, `לא הצלחנו להוריד את התמונה (${res.status})`)
  const buffer = Buffer.from(await res.arrayBuffer())
  if (buffer.length > 15 * 1024 * 1024) throw new HttpError(400, 'התמונה גדולה מדי')
  // Upright, at most 1600px, no transparency surprises.
  return sharp(buffer).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
}

/** Mean and spread of the pixels along the photo's edges. */
export function borderStats({ data, info }) {
  const { width, height, channels } = info
  const band = Math.max(2, Math.round(Math.min(width, height) * 0.03))
  const sum = [0, 0, 0]
  const sq = [0, 0, 0]
  let n = 0
  const add = (x, y) => {
    const i = (y * width + x) * channels
    for (let c = 0; c < 3; c++) {
      sum[c] += data[i + c]
      sq[c] += data[i + c] * data[i + c]
    }
    n++
  }
  const step = Math.max(1, Math.round(Math.max(width, height) / 400))
  for (let x = 0; x < width; x += step) for (let b = 0; b < band; b++) { add(x, b); add(x, height - 1 - b) }
  for (let y = 0; y < height; y += step) for (let b = 0; b < band; b++) { add(b, y); add(width - 1 - b, y) }
  const mean = sum.map((s) => s / n)
  const spread = Math.max(...sq.map((s, c) => Math.sqrt(Math.max(0, s / n - mean[c] * mean[c]))))
  return { mean, spread }
}

export const isWhiteBackground = (stats) => stats.mean.every((m) => m >= 243) && stats.spread < 9
export const isPlainBackground = (stats) => stats.spread < 14

/** Places the product (bounding box of the mask) centered on a white square with even margins. */
export async function compose(raw, mask, { keepAll = false } = {}) {
  const { width, height } = raw.info
  let minX = width, minY = height, maxX = -1, maxY = -1, covered = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] > 127) {
        covered++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  const share = covered / (width * height)
  if (maxX < 0 || share < 0.01) throw new HttpError(422, 'לא זוהה מוצר בתמונה')
  // Product pixels over white. A photo already on white keeps every pixel (light parts of the
  // product stay); a cut-out uses the mask with a one-pixel soft edge.
  const out = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x
      let a = 1
      if (!keepAll) {
        let total = 0
        let count = 0
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const yy = y + dy
            const xx = x + dx
            if (yy < 0 || xx < 0 || yy >= height || xx >= width) continue
            total += mask[yy * width + xx]
            count++
          }
        }
        a = total / count / 255
      }
      for (let c = 0; c < 3; c++) out[p * 3 + c] = Math.round(raw.data[p * 3 + c] * a + 255 * (1 - a))
    }
  }
  const w = maxX - minX + 1
  const h = maxY - minY + 1
  const inner = Math.round(SIZE * (1 - 2 * MARGIN))
  const product = await sharp(out, { raw: { width, height, channels: 3 } })
    .extract({ left: minX, top: minY, width: w, height: h })
    .resize({ width: inner, height: inner, fit: 'inside', withoutEnlargement: false })
    .toBuffer({ resolveWithObject: true })
  const left = Math.round((SIZE - product.info.width) / 2)
  const top = Math.round((SIZE - product.info.height) / 2)
  return { buffer: await sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: '#ffffff' } }).composite([{ input: product.data, raw: { width: product.info.width, height: product.info.height, channels: product.info.channels }, left, top }]).jpeg({ quality: 90, mozjpeg: true }).toBuffer(), share }
}

/** A photo that is already on white: everything darker than the background is the product. */
export function whiteMask({ data, info }, threshold = 18) {
  const { width, height, channels } = info
  const mask = new Uint8Array(width * height)
  for (let p = 0; p < width * height; p++) {
    const i = p * channels
    mask[p] = 765 - (data[i] + data[i + 1] + data[i + 2]) > threshold * 3 ? 255 : 0
  }
  return mask
}

/** Plain colored background: flood from the edges over pixels close to the edge color. */
export function plainBackgroundMask({ data, info }, stats, tolerance = 34) {
  const { width, height, channels } = info
  const background = new Uint8Array(width * height)
  const near = (p) => {
    const i = p * channels
    return Math.abs(data[i] - stats.mean[0]) + Math.abs(data[i + 1] - stats.mean[1]) + Math.abs(data[i + 2] - stats.mean[2]) < tolerance * 3
  }
  const stack = []
  for (let x = 0; x < width; x++) stack.push(x, (height - 1) * width + x)
  for (let y = 0; y < height; y++) stack.push(y * width, y * width + width - 1)
  while (stack.length) {
    const p = stack.pop()
    if (background[p] || !near(p)) continue
    background[p] = 1
    const x = p % width
    if (x > 0) stack.push(p - 1)
    if (x < width - 1) stack.push(p + 1)
    if (p >= width) stack.push(p - width)
    if (p < width * (height - 1)) stack.push(p + width)
  }
  const mask = new Uint8Array(width * height)
  for (let p = 0; p < mask.length; p++) mask[p] = background[p] ? 0 : 255
  return mask
}

/** Gemini segmentation: which pixels are the product (it never returns an edited photo). */
async function segmentationMask(raw, label) {
  const key = process.env.GEMINI_API_KEY
  if (!key) return null
  const { width, height } = raw.info
  const jpeg = await sharp(raw.data, { raw: { width, height, channels: 3 } }).resize({ width: 1024, height: 1024, fit: 'inside' }).jpeg({ quality: 88 }).toBuffer()
  const prompt =
    `Give the segmentation mask for the main product for sale in this photo: ${label || 'the product'}. ` +
    'Only the product itself (every part of it), not props, furniture, people, text, badges or other items around it. ' +
    'Output a JSON list with one entry: the 2D bounding box in "box_2d" ([y0, x0, y1, x1], 0-1000), the segmentation mask in "mask" (base64 PNG), and the label in "label".'
  let lastError = ''
  for (const model of SEGMENT_MODELS) {
    const res = await fetch(`${GEMINI}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      signal: AbortSignal.timeout(60000),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: jpeg.toString('base64') } }, { text: prompt }] }],
        generationConfig: { temperature: 0.2, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } },
      }),
    }).catch((err) => ({ ok: false, status: 0, json: async () => ({ error: { message: err.message } }) }))
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      lastError = json?.error?.message || `HTTP ${res.status}`
      continue
    }
    const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('')
    let items
    try {
      items = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''))
    } catch {
      lastError = 'תשובה לא תקינה'
      continue
    }
    const entry = (Array.isArray(items) ? items : [items]).find((x) => Array.isArray(x?.box_2d) && typeof x.mask === 'string')
    if (!entry) {
      lastError = 'לא התקבלה מסכה'
      continue
    }
    return maskFromBox(entry, width, height)
  }
  console.error('Product segmentation failed:', lastError)
  return null
}

/** The box-sized probability PNG → a full-size 0/255 mask. */
export async function maskFromBox(entry, width, height) {
  const [y0, x0, y1, x1] = entry.box_2d.map(Number)
  const left = Math.max(0, Math.floor((x0 / 1000) * width))
  const top = Math.max(0, Math.floor((y0 / 1000) * height))
  const boxW = Math.min(width - left, Math.ceil(((x1 - x0) / 1000) * width))
  const boxH = Math.min(height - top, Math.ceil(((y1 - y0) / 1000) * height))
  if (boxW < 4 || boxH < 4) return null
  const png = Buffer.from(entry.mask.replace(/^data:image\/png;base64,/, ''), 'base64')
  const part = await sharp(png).greyscale().resize(boxW, boxH, { fit: 'fill' }).raw().toBuffer()
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < boxH; y++) for (let x = 0; x < boxW; x++) mask[(top + y) * width + left + x] = part[y * boxW + x] > 127 ? 255 : 0
  return mask
}

/**
 * Processes one photo. Returns { original, processed, method }:
 *  method 'white' (already on white: centered only), 'segment' (cut out by mask), 'plain' (plain background removed).
 */
export async function processProductImage(url, { label = '' } = {}) {
  const raw = await download(url)
  const hash = crypto.createHash('sha1').update(fullSizeImage(url)).digest('hex')
  // The supplier photo is kept too (our copy), for "צפייה בתמונת המקור" and re-processing.
  const original = await storeProductImage(fullSizeImage(url)).catch(async () => saveJpeg(await sharp(raw.data, { raw: raw.info }).jpeg({ quality: 90 }).toBuffer(), `products/${hash}.jpg`))
  const stats = borderStats(raw)
  let mask = null
  let method = ''
  if (isWhiteBackground(stats)) {
    mask = whiteMask(raw)
    method = 'white'
  } else {
    mask = await segmentationMask(raw, label)
    method = 'segment'
    if (!mask && isPlainBackground(stats)) {
      mask = plainBackgroundMask(raw, stats)
      method = 'plain'
    }
  }
  if (!mask) throw new HttpError(422, 'לא ניתן לבודד את המוצר בתמונה הזו. אפשר לבחור תמונה אחרת או להעלות תמונה.')
  const { buffer } = await compose(raw, mask, { keepAll: method === 'white' })
  const processed = await saveJpeg(buffer, `products/catalog-${hash}-${Date.now().toString(36)}.jpg`)
  return { original, processed, method }
}

/**
 * The best photo for a model: its own model picture when there is one, otherwise
 * the sharpest photo that is already on white, otherwise the largest.
 */
export async function pickBestImage(images, { variantImage = '' } = {}) {
  if (variantImage) return fullSizeImage(variantImage)
  const list = [...new Set(images.map(fullSizeImage))].slice(0, 8)
  let best = list[0] || ''
  let bestScore = -1
  for (const url of list) {
    try {
      const raw = await download(url)
      const stats = borderStats(raw)
      const pixels = raw.info.width * raw.info.height
      const score = (isWhiteBackground(stats) ? 2 : isPlainBackground(stats) ? 1 : 0) + Math.min(1, pixels / (800 * 800))
      if (score > bestScore) {
        bestScore = score
        best = url
      }
    } catch {
      // A photo that does not load is skipped.
    }
  }
  return best
}
