import sharp from 'sharp'
import { HttpError } from './http.js'
import { layoutSimilarity } from './imageSimilarity.js'
import { ROOM_DRESSING_PROMPT } from './roomDressingPrompt.js'
import { generateWithFallback } from './geminiModels.js'

const MAX_PACKAGE_IMAGE_BYTES = 15 * 1024 * 1024

export const DEFAULT_IMAGE_MODEL = 'gemini-3-pro-image-preview'

/** Splits a `data:image/...;base64,` URL into mime type and raw base64. */
export function parseImageDataUrl(value) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(value || ''))
  if (!match) throw new HttpError(400, 'תמונת החדר לא תקינה')
  return { mimeType: match[1], data: match[2] }
}

/**
 * Package images are either bundled with the site (`/assets/...`) or stored in Supabase.
 * Only those hosts are fetched, so the endpoint can't be used to pull arbitrary URLs.
 */
export function resolvePackageImageUrl(raw, { siteOrigin, isAllowedOrigin }) {
  const value = String(raw || '').trim()
  if (!value) throw new HttpError(400, 'לחבילה הזו אין תמונת הדמיה')
  if (value.startsWith('/') && !value.startsWith('//')) {
    if (!siteOrigin) throw new HttpError(400, 'Missing site origin')
    return new URL(value, siteOrigin).toString()
  }
  let url
  try {
    url = new URL(value)
  } catch {
    throw new HttpError(400, 'כתובת תמונת החבילה לא תקינה')
  }
  const supabaseHost = process.env.SUPABASE_URL ? new URL(process.env.SUPABASE_URL).host : ''
  const packageStorage =
    url.protocol === 'https:' &&
    (url.host === supabaseHost || url.host.endsWith('.supabase.co')) &&
    url.pathname.startsWith('/storage/v1/object/public/package-images/')
  const siteImage = (url.protocol === 'https:' || url.protocol === 'http:') && isAllowedOrigin(url.origin)
  if (!packageStorage && !siteImage) throw new HttpError(400, 'תמונת החבילה ממקור לא מורשה')
  return url.toString()
}

export async function fetchPackageImage(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new HttpError(502, `לא הצלחנו לטעון את תמונת החבילה (${res.status})`)
  const mimeType = (res.headers.get('content-type') || '').split(';')[0].trim()
  if (!/^image\/(jpeg|png|webp)$/.test(mimeType)) throw new HttpError(502, 'תמונת החבילה בפורמט לא נתמך')
  const buffer = Buffer.from(await res.arrayBuffer())
  if (buffer.length > MAX_PACKAGE_IMAGE_BYTES) throw new HttpError(502, 'תמונת החבילה גדולה מדי')
  return { mimeType, data: buffer.toString('base64') }
}

const EDIT_ROOM_REMINDER =
  'ערוך את צילום החדר הקיים של הלקוח: אותם קירות, אותו חלון, אותם ארונות, אותה רצפה ואותה זווית צילום. ' +
  'קח מהדמיית החבילה רק את הריהוט המשלים, הצבעים, התמונות, המדפים, הטקסטיל והדקורציה. ' +
  'אסור להחזיר את הדמיית החבילה עצמה או חדר עם המבנה והזווית שלה.\n' +
  "Edit the client's room photo. Keep its walls, window, built-ins, floor and camera angle. " +
  'Do not return the package rendering or a room with its layout.'

const RETRY_REMINDER =
  'הניסיון הקודם החזיר את חדר החבילה במקום את החדר של הלקוח. ' +
  'הפעם התוצאה חייבת להיות צילום החדר של הלקוח, מזוהה לפי החלון, הקירות והזווית שלו, עם פריטי החבילה בתוכו.\n' +
  "The previous attempt returned the package room. This time the output must be the client's own room, " +
  'recognizable by its window, walls and angle, dressed with the package items.'

/** Sends the room photo + package image to Gemini and returns the generated image. */
export async function generateRoomVisualization({ packageImage, roomImage, retry = false, timeoutMs = 80000 }) {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new HttpError(503, 'שירות ההדמיה עדיין לא הוגדר')
  const { json, model } = await generateWithFallback(
    'image',
    {
      contents: [
        {
          role: 'user',
          parts: [
            { text: ROOM_DRESSING_PROMPT },
            { text: 'תמונה 1 – הדמיית חבילת העיצוב של PETITE DREAMS. מקור לפריטים ולצבעים בלבד, לא הבסיס לעריכה.' },
            { inlineData: packageImage },
            { text: 'תמונה 2 – צילום החדר הקיים של הלקוח. זה הבסיס היחיד לעריכה.' },
            { inlineData: roomImage },
            { text: EDIT_ROOM_REMINDER },
            ...(retry ? [{ text: RETRY_REMINDER }] : []),
          ],
        },
      ],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
    },
    { timeoutMs, timeoutMessage: 'ההדמיה לקחה יותר מדי זמן, נסו שוב', errorMessage: 'לא הצלחנו ליצור את ההדמיה, נסו שוב' },
  )

  const parts = json.candidates?.[0]?.content?.parts || []
  const image = parts.find((part) => part.inlineData?.data)?.inlineData
  if (!image) {
    console.error('Gemini returned no image', json.candidates?.[0]?.finishReason, json.promptFeedback)
    throw new HttpError(502, 'לא התקבלה הדמיה מהתמונה הזו. נסו תמונה אחרת של החדר')
  }
  return { model, mimeType: image.mimeType || 'image/png', buffer: Buffer.from(image.data, 'base64') }
}

const MAX_PRODUCT_IMAGE_BYTES = 8 * 1024 * 1024

/** Collects every product image URL in a package / snapshot object (item.image and item.images[]). */
export function collectProductImages(value, into = new Set()) {
  if (Array.isArray(value)) {
    for (const v of value) collectProductImages(v, into)
  } else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      if (key === 'image' && typeof v === 'string' && /^https?:\/\//.test(v.trim())) into.add(v.trim())
      else if (key === 'images' && Array.isArray(v)) {
        for (const u of v) if (typeof u === 'string' && /^https?:\/\//.test(u.trim())) into.add(u.trim())
      } else if (v && typeof v === 'object') collectProductImages(v, into)
    }
  }
  return into
}

/** Product photos live on the shops' own sites; only URLs listed in the package data reach here. */
export async function fetchProductImage(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new HttpError(400, 'כתובת תמונת המוצר לא תקינה')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new HttpError(400, 'כתובת תמונת המוצר לא תקינה')
  // Some shops refuse requests that don't look like a browser on their own site; try a few header sets.
  const browser = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36'
  const attempts = [
    { 'user-agent': browser, accept: 'image/jpeg,image/png,image/webp;q=0.9,*/*;q=0.5', referer: `${parsed.origin}/` },
    { 'user-agent': browser, accept: 'image/*,*/*;q=0.8' },
    {},
  ]
  let buffer = null
  let lastStatus = 0
  for (const headers of attempts) {
    try {
      const res = await fetch(parsed, { signal: AbortSignal.timeout(12000), headers, redirect: 'follow' })
      lastStatus = res.status
      if (!res.ok) continue
      const body = Buffer.from(await res.arrayBuffer())
      if (body.length > MAX_PRODUCT_IMAGE_BYTES) throw new HttpError(502, 'תמונת המוצר גדולה מדי')
      if (body.length > 0) {
        buffer = body
        break
      }
    } catch (err) {
      if (err instanceof HttpError) throw err
      console.warn('product image fetch failed', parsed.host, err?.message)
    }
  }
  if (!buffer) throw new HttpError(502, `לא הצלחנו לטעון את תמונת המוצר מהאתר של החנות${lastStatus ? ` (${lastStatus})` : ''}`)
  return normalizeImage(buffer, 'תמונת המוצר')
}

/** Any image the shop serves (AVIF, GIF, WebP, PNG with transparency…) becomes a modest JPEG on white. */
export async function normalizeImage(buffer, label = 'התמונה', maxSide = 1280) {
  try {
    const out = await sharp(buffer, { animated: false, failOn: 'none' })
      .rotate()
      .resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 88 })
      .toBuffer()
    return { mimeType: 'image/jpeg', data: out.toString('base64') }
  } catch (err) {
    console.warn('image decode failed', err?.message)
    throw new HttpError(502, `${label} בפורמט שלא הצלחנו לקרוא`)
  }
}

const MIX_MATCH_PROMPT =
  'אתה מעצב פנים שעורך צילום אמיתי של חדר ילדים. התמונה הראשונה היא צילום החדר המקורי של הלקוח – זה הבסיס היחיד לעריכה. ' +
  'אחריה מגיעות תמונות של מוצרים שהלקוח בחר מרשימת הקניות. הוסף לחדר את כל המוצרים האלה, וכל השאר נשאר בדיוק כמו בצילום.\n' +
  'כללים:\n' +
  '1. אותו חדר, אותה זווית צילום, אותו חלון, אותן דלתות, קירות, רצפה, ארונות ותאורה. אל תשנה את המבנה, אל תזיז קירות ואל תחליף את החדר בחדר אחר.\n' +
  '2. כל מוצר מוצב במקום הטבעי שלו: שטיח על הרצפה, וילון על החלון, מנורה מהתקרה או על שידה, מדפים ותמונות על הקיר, מיטה/כוורת/כורסה ליד קיר פנוי, סלסלות ובובות על מדף או ברצפה.\n' +
  '3. אם בחדר כבר יש פריט מאותו סוג (למשל שטיח אחר) – החלף אותו במוצר שנבחר. אל תסיר דברים אחרים.\n' +
  '4. המוצר נאמן לתמונה שלו: אותה צורה, צבע, דוגמה וחומר, בגודל אמיתי ביחס לחדר, עם צל ותאורה שמתאימים לחדר.\n' +
  '5. התוצאה היא צילום ריאליסטי אחד של החדר. בלי טקסט, בלי קולאז׳, בלי מסגרות ובלי רקע לבן של תמונת מוצר.\n' +
  "Edit the client's real room photo (first image). Add every selected product (the following images) where it naturally belongs, " +
  'replacing an existing item of the same kind. Keep the room itself exactly as photographed: same walls, window, floor, built-ins, light and camera angle. ' +
  'Products must match their photos (shape, color, pattern, material) at realistic scale. Return one photorealistic image of the same room.'

export const MAX_MIX_MATCH_PRODUCTS = 5

/** Mix & match: dresses the products the client picked onto the photo of the client's own room. */
export async function generateMixMatch({ roomImage, products, wallColor, layoutNote, timeoutMs = 90000 }) {
  if (!process.env.GEMINI_API_KEY) throw new HttpError(503, 'שירות ההדמיה עדיין לא הוגדר')
  const productParts = products.flatMap((product, index) => [
    { text: `מוצר ${index + 1}${product.name ? `: ${String(product.name).slice(0, 120)}` : ''}` },
    { inlineData: product.image },
  ])
  const { json, model } = await generateWithFallback(
    'image',
    {
      contents: [
        {
          role: 'user',
          parts: [
            { text: MIX_MATCH_PROMPT },
            { text: 'צילום החדר המקורי של הלקוח (הבסיס לעריכה):' },
            { inlineData: roomImage },
            ...productParts,
            ...(wallColor
              ? [{ text: `צבע את הקיר המרכזי של החדר (הקיר הבולט ביותר בצילום) בגוון ${String(wallColor.name || '').slice(0, 60)} ${wallColor.hex}, בגימור מט טבעי, בלי לשנות קירות אחרים. Paint only the main wall in ${wallColor.hex} (matte).` }]
              : []),
            ...(layoutNote
              ? [{ text: `בקשת הלקוח לשינוי בסידור (לבצע רק את זה, בלי להמציא פריטים): ${String(layoutNote).slice(0, 400)}` }]
              : [{ text: 'השאר את סידור החדר והרהיטים הקיימים בדיוק במקומם. Keep the existing furniture layout exactly as it is.' }]),
            { text: products.length ? `הוסף לצילום החדר את ${products.length === 1 ? 'המוצר' : `כל ${products.length} המוצרים`} ושמור על החדר עצמו בדיוק כמו שהוא.` : 'ערוך רק את מה שהתבקש ושמור על החדר עצמו בדיוק כמו שהוא.' },
          ],
        },
      ],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
    },
    { timeoutMs, timeoutMessage: 'ההדמיה לקחה יותר מדי זמן, נסו שוב', errorMessage: 'לא הצלחנו להלביש את המוצרים, נסו שוב' },
  )
  const parts = json.candidates?.[0]?.content?.parts || []
  const image = parts.find((part) => part.inlineData?.data)?.inlineData
  if (!image) {
    console.error('Gemini returned no mix&match image', json.candidates?.[0]?.finishReason, json.promptFeedback)
    throw new HttpError(502, 'לא הצלחנו להלביש את המוצרים על התמונה הזו. נסו שוב או תמונה אחרת של החדר')
  }
  return { model, mimeType: image.mimeType || 'image/png', buffer: Buffer.from(image.data, 'base64') }
}

/** True when the output keeps the package rendering's layout instead of the client's room. */
export async function copiedPackageRoom({ output, packageImage, roomImage }) {
  const outputBuffer = output.buffer
  const [toPackage, toRoom] = await Promise.all([
    layoutSimilarity(outputBuffer, Buffer.from(packageImage.data, 'base64')),
    layoutSimilarity(outputBuffer, Buffer.from(roomImage.data, 'base64')),
  ])
  return { copied: toPackage >= 0.55 && toPackage > toRoom + 0.12, toPackage, toRoom }
}
