import sharp from 'sharp'
import { HttpError } from './http.js'
import { generateWithFallback } from './geminiModels.js'
import { copiedPackageRoom, fetchProductImage, normalizeImage } from './roomVisualizer.js'
import { changePrompt, checkPrompt, firstPrompt } from './yourRoomPrompt.js'

/** The function itself stops at 120 seconds; the picture, its check and the upload fit under this. */
const BUDGET_MS = 106 * 1000
const CHECK_MS = 14 * 1000
const MAX_FIXED_IMAGES = 6
const RATIOS = { '1:1': 1, '5:4': 5 / 4, '4:3': 4 / 3, '3:2': 3 / 2, '16:9': 16 / 9, '4:5': 4 / 5, '3:4': 3 / 4, '2:3': 2 / 3, '9:16': 9 / 16 }

export const nearestRatio = (width, height) =>
  Object.entries(RATIOS).sort((a, b) => Math.abs(Math.log(a[1] / (width / height))) - Math.abs(Math.log(b[1] / (width / height))))[0][0]

const bytes = (image) => Buffer.from(image.data, 'base64')
const FAILED = 'לא הצלחנו ליצור את ההדמיה. התמונה והבחירות שלכם נשמרו, אפשר לנסות שוב.'
export const REJECTED = 'ההדמיה שהתקבלה לא שמרה על החדר כמו שהוא, ולכן לא הצגנו אותה. התמונה והבחירות נשמרו, אפשר לנסות שוב.'

/** A product picture that cannot be loaded: a chosen item stops the job (never a guess); a fixed one is only described in words. */
async function references(items, required) {
  const out = await Promise.all(items.map(async (item) => {
    try {
      const image = await fetchProductImage(item.image)
      return { item, image: await normalizeImage(bytes(image), 'תמונת המוצר', 768) }
    } catch (err) {
      if (required) throw new HttpError(502, `לא הצלחנו לטעון את התמונה של ״${item.name}״. הבחירות נשמרו, אפשר לנסות שוב בעוד כמה דקות.`)
      console.warn('your-room: fixed item without a picture', err?.message)
      return null
    }
  }))
  return out.filter(Boolean)
}

async function paint(parts, ratio, timeoutMs) {
  const { json, model } = await generateWithFallback(
    'image',
    { contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: ratio } } },
    { timeoutMs, timeoutMessage: 'ההדמיה לקחה יותר מדי זמן. התמונה והבחירות נשמרו, אפשר לנסות שוב.', errorMessage: FAILED },
  )
  const image = (json.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data)?.inlineData
  if (!image) {
    console.error('your-room: no image', json.candidates?.[0]?.finishReason)
    throw new HttpError(502, FAILED)
  }
  return { model, mimeType: image.mimeType || 'image/png', buffer: Buffer.from(image.data, 'base64') }
}

/** '' when the picture may be shown; otherwise why not. */
async function reject({ output, photo, hero, previous, room, ages, changed, ratio, timeoutMs }) {
  const { width, height } = await sharp(output.buffer).metadata()
  if (Math.abs(Math.log(width / height / RATIOS[ratio])) > 0.15) return 'frame'
  if (hero && !changed) {
    const verdict = await copiedPackageRoom({ output, packageImage: hero, roomImage: photo }).catch(() => ({ copied: false }))
    if (verdict.copied) return 'copied the package room'
  }
  const shown = await normalizeImage(output.buffer, 'ההדמיה', 1024)
  const { json } = await generateWithFallback(
    'text',
    {
      contents: [{ role: 'user', parts: [{ text: checkPrompt({ room, ages, changed }) }, { inlineData: photo }, { inlineData: shown }, ...(changed && previous ? [{ inlineData: previous }] : [])] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    },
    { timeoutMs },
  )
  let answer
  try { answer = JSON.parse((json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').replace(/^```json|```$/g, '')) } catch { throw new HttpError(502, FAILED) }
  const failed = ['sameRoom', 'openingsKept', 'furnitureOk', 'photoreal', 'onlyRequestedChanges'].filter((k) => answer?.[k] !== true)
  return failed.length ? `${failed.join(', ')}: ${String(answer?.reason || '').slice(0, 200)}` : ''
}

/**
 * One visualization: the first picture of a room, or (changed) an edit of the last one with only the changed groups.
 * Checked before it is returned; one more try when there is time, otherwise an honest failure.
 */
export async function renderRoom({ manifest, room, ages, photo, hero, previous, changed }) {
  const started = Date.now()
  const left = () => BUDGET_MS - (Date.now() - started)
  const { width, height } = await sharp(bytes(photo)).metadata()
  const ratio = nearestRatio(width, height)
  const edit = Boolean(changed?.length && previous)
  const wanted = edit ? manifest.chosen.filter((c) => changed.some((g) => g.key === c.key)) : manifest.chosen
  const [chosen, fixed] = await Promise.all([references(wanted, true), edit ? [] : references(manifest.fixed.filter((f) => /^https?:\/\//.test(f.image)).slice(0, MAX_FIXED_IMAGES), false)])
  const parts = [
    { text: edit ? changePrompt({ manifest, changed }) : firstPrompt({ manifest, room, ages }) },
    { text: 'original_room_photo:' }, { inlineData: photo },
    ...(edit ? [{ text: 'last accepted personal visualization:' }, { inlineData: previous }] : []),
    ...(!edit && hero ? [{ text: 'Package reference picture. A source for the styling, wall treatment and composition only. It is a different room: never copy its architecture, camera or furniture. The chosen options below replace what it shows.' }, { inlineData: hero }] : []),
    ...[...chosen, ...fixed].flatMap(({ item, image }) => [{ text: `Reference for: ${item.name}` }, { inlineData: image }]),
  ]
  let why = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const timeoutMs = attempt ? left() - CHECK_MS : 72 * 1000
    if (timeoutMs < 30 * 1000) break
    const output = await paint(attempt ? [...parts, { text: `The previous attempt was rejected (${why}). Keep the original room, its openings and its furniture rules exactly.` }] : parts, ratio, timeoutMs)
    why = await reject({ output, photo, hero, previous, room, ages, changed: edit ? changed : null, ratio, timeoutMs: Math.max(5000, Math.min(CHECK_MS, left())) })
    if (!why) return { ...output, edit }
    console.warn('your-room: rejected', why)
  }
  throw new HttpError(502, REJECTED, { rejected: true })
}
