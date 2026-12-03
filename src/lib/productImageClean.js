import crypto from 'node:crypto'
import sharp from 'sharp'
import { HttpError } from './http.js'
import { generateWithFallback } from './geminiModels.js'
import { saveJpeg } from './productInfo.js'

export const CLEAN_PROMPT =
  'This is a product photo from an online shop. Produce a clean e-commerce photo of exactly the same product: ' +
  'remove every text, caption, measurement, dimension line, arrow, icon, badge, watermark and logo that is not printed on the product itself, ' +
  'and replace the background with a plain pure white background (#FFFFFF), with a soft natural shadow under the product. ' +
  'Keep the product identical: the same shape, proportions, colors, materials, pattern, angle and details — do not redesign, recolor, add or remove parts. ' +
  'Center the product with even margins. If the photo shows several items, keep only the main product.'

/**
 * AI cleanup of a product photo (admin › product images › "ניקוי ב-AI"):
 * keeps the original as a JPEG in our storage and saves the cleaned version next to it.
 */
export async function cleanProductImage(url) {
  if (!process.env.GEMINI_API_KEY) throw new HttpError(503, 'שירות ה-AI (Gemini) לא מוגדר בשרת')
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) })
  if (!res.ok) throw new HttpError(400, `לא הצלחנו להוריד את התמונה (${res.status})`)
  const source = Buffer.from(await res.arrayBuffer())
  const hash = crypto.createHash('sha1').update(url).digest('hex')
  const original = /\/storage\/v1\/object\/public\/package-images\//.test(url) ? url : await saveJpeg(source, `products/${hash}.jpg`)
  const input = await sharp(source).rotate().resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer()

  const { json } = await generateWithFallback(
    'image',
    {
      contents: [{ role: 'user', parts: [{ text: CLEAN_PROMPT }, { inlineData: { mimeType: 'image/jpeg', data: input.toString('base64') } }] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
    },
    { timeoutMs: 90000, timeoutMessage: 'הניקוי לקח יותר מדי זמן — נסו שוב', errorMessage: 'ה-AI לא הצליח לנקות את התמונה' },
  )
  const image = (json.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data)?.inlineData
  if (!image) throw new HttpError(502, 'לא התקבלה תמונה מה-AI — נסו שוב')
  const cleaned = await saveJpeg(Buffer.from(image.data, 'base64'), `products/clean-${hash}-${Date.now().toString(36)}.jpg`)
  return { original, cleaned }
}
