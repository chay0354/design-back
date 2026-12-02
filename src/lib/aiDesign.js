import crypto from 'node:crypto'
import { HttpError } from './http.js'
import { getAdmin } from './supabaseAdmin.js'
import { getSetting, setSetting } from './settings.js'
import { DEFAULT_IMAGE_MODEL, fetchPackageImage, resolvePackageImageUrl } from './roomVisualizer.js'

/**
 * AI versions of a theme's visualizations and teasers (admin › הדמיות וטיזרים):
 * from one source image, a version for each color scale (and wall covering),
 * using only the references the admin uploaded. Results are drafts — nothing is
 * shown to customers until the admin approves it.
 */

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models'

export const DEFAULT_RENDER_PROMPT = `You are editing a professional interior visualization of a kids' room for PETITE DREAMS.
Rules — follow all of them:
- Keep the room structure and the original composition exactly.
- Do not change the camera position or the shooting angle.
- Do not change windows, doors, floor or furniture.
- Do not add or remove any item that is not explicitly listed for change.
- Use only the reference images and color codes provided. Never choose a different color or covering on your own.
- Keep correct proportions.
- Keep natural daylight, realistic shadows and the quality of professional architectural photography.
- Avoid a yellow color cast, artificial textures and an illustrated look.
- Make only the changes defined for this version; everything else must stay pixel-faithful.`

export const DEFAULT_TEASER_PROMPT = `You are adapting a PETITE DREAMS teaser: a square collage of nine photos in a 3x3 grid that gives a taste of a kids' room design concept.
Rules — follow all of them:
- Keep the 3x3 grid of nine images and the square proportions.
- Keep the package theme and the original design concept.
- Keep the photo quality, the compositions and the teaser style.
- Keep the items that identify the package; do not invent other products.
- Adapt the colors to the chosen color scale, using the exact colors given (not only the scale name).
- Keep natural wood tones and materials that are not meant to change.
- Do not recolor the whole image uniformly.
- Do not reveal the full room visualization.`

export const DEFAULT_COST_PER_IMAGE = 0.134

export async function getAiSettings() {
  const saved = (await getSetting('ai_design_prompts').catch(() => null)) || {}
  return {
    render: saved.render || DEFAULT_RENDER_PROMPT,
    teaser: saved.teaser || DEFAULT_TEASER_PROMPT,
    costPerImage: Number(saved.costPerImage) > 0 ? Number(saved.costPerImage) : DEFAULT_COST_PER_IMAGE,
    model: process.env.GEMINI_IMAGE_MODEL || DEFAULT_IMAGE_MODEL,
  }
}

export async function saveAiSettings({ render, teaser, costPerImage }) {
  await setSetting('ai_design_prompts', {
    render: String(render || '').slice(0, 8000),
    teaser: String(teaser || '').slice(0, 8000),
    costPerImage: Number(costPerImage) > 0 ? Number(costPerImage) : DEFAULT_COST_PER_IMAGE,
  })
}

/** Images may come only from the site or from the package-images storage. */
async function loadImage(url, ctx) {
  const resolved = resolvePackageImageUrl(url, ctx)
  return fetchPackageImage(resolved)
}

/**
 * Creates one version. kind "render": the room with this scale's wall paint or
 * covering; kind "teaser": the 3x3 teaser in this scale's colors.
 */
export async function generateDesignVariant(input, ctx) {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new HttpError(503, 'שירות ה-AI (Gemini) לא מוגדר בשרת')
  const settings = await getAiSettings()
  const { kind, sourceUrl, themeName, themeNote, scale, wall, refs = {}, fixNote } = input
  const colors = (scale?.colors || []).map((c) => `${c.role ? `${c.role}: ` : ''}${c.name} ${c.hex}${c.code ? ` (code ${c.code})` : ''}`).join('; ')

  const parts = [{ text: kind === 'teaser' ? settings.teaser : settings.render }]
  parts.push({ text: `Theme: ${themeName}. Target color scale: ${scale?.name} — exact colors: ${colors}.` })
  if (kind === 'render') {
    parts.push({
      text:
        wall === 'covering'
          ? 'This version: the main wall gets the decorative wall covering shown in the covering reference image — keep its exact pattern, height, extent and proportions. Change only the main wall surface (and the items listed below, if any).'
          : `This version: paint the main wall in the exact wall color${refs.colorCode ? ` (paint code ${refs.colorCode})` : ''}${refs.colorImage ? ' shown in the color reference image' : ' given above for the wall'}. Change only the wall color.`,
    })
  }
  if (themeNote) parts.push({ text: `Package note: ${themeNote}` })
  if (refs.note) parts.push({ text: `Version note: ${refs.note}` })
  if (fixNote) parts.push({ text: `Correction requested by the designer for this attempt: ${fixNote}` })

  parts.push({ text: 'Source image (edit this one):' }, { inlineData: await loadImage(sourceUrl, ctx) })
  if (refs.colorImage) parts.push({ text: 'Wall color reference:' }, { inlineData: await loadImage(refs.colorImage, ctx) })
  if (wall === 'covering' && refs.coveringImage) parts.push({ text: 'Wall covering reference (use exactly this pattern):' }, { inlineData: await loadImage(refs.coveringImage, ctx) })
  for (const extra of (refs.extra || []).slice(0, 3)) parts.push({ text: 'Reference for another item that changes in this version:' }, { inlineData: await loadImage(extra, ctx) })

  const res = await fetch(`${GEMINI_URL}/${settings.model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(100000),
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE'] } }),
  }).catch((err) => {
    if (err?.name === 'TimeoutError') throw new HttpError(504, 'היצירה לקחה יותר מדי זמן — נסו שוב')
    throw err
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    console.error('Gemini design variant failed', res.status, json?.error?.message)
    if (res.status === 429) throw new HttpError(503, 'שירות ה-AI עמוס כרגע, נסו שוב בעוד כמה דקות')
    throw new HttpError(502, 'ה-AI לא הצליח ליצור את התמונה')
  }
  const image = (json.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data)?.inlineData
  if (!image) throw new HttpError(502, 'לא התקבלה תמונה מה-AI — נסו שוב או הוסיפו הנחיית תיקון')

  const mimeType = image.mimeType || 'image/png'
  const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png'
  const path = `ai-drafts/${crypto.randomUUID()}.${extension}`
  const storage = getAdmin().storage.from('package-images')
  const { error } = await storage.upload(path, Buffer.from(image.data, 'base64'), { contentType: mimeType, upsert: false })
  if (error) throw error
  return { url: storage.getPublicUrl(path).data.publicUrl, model: settings.model }
}
