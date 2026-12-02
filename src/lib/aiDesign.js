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

const KEEP = `Mandatory for every edit — keep exactly as in the source image:
- the room structure, camera position, shooting angle and composition;
- furniture size, position and look; windows, doors and floor;
- wall pictures and frames, shelves and decorations, rugs, textiles and lighting;
- exact proportions of the room and every item.
Photorealistic quality of professional architectural photography: sharp, natural textures, realistic shadows,
natural daylight, no yellow color cast, no illustrated or artificial look.
Do not add, remove or change anything that is not explicitly listed for change. Use only the reference images provided.
Edit only the relevant area (as if masked) instead of regenerating the whole image.`

export const DEFAULT_PROMPTS = {
  paint: `You are editing a professional interior visualization of a kids' room for PETITE DREAMS.
Task: change ONLY the color of the painted wall(s) to the exact paint color given (paint code and reference image). Do not choose a different color.
${KEEP}`,
  coveringReplace: `You are editing a professional interior visualization of a kids' room for PETITE DREAMS.
Task: the walls have a decorative wall covering. Replace ONLY the covering with the exact covering shown in the covering reference image —
same pattern, color, texture, scale and proportions as the real product. Keep the covering height and extent as in the source. Never invent or recolor the covering.
${KEEP}`,
  paintToCovering: `You are editing a professional interior visualization of a kids' room for PETITE DREAMS.
Task: turn the painted wall into a wall with a decorative adhesive wall covering:
1. Remove the current wall paint color and return the wall to white (unless told otherwise).
2. Apply the decorative covering from the covering reference image on the defined walls, at the defined height (default: the bottom third of the walls),
   continuous behind the furniture and following the room's perspective.
3. Keep the covering's exact pattern, color, texture and proportions as in the real product. Never invent or recolor the covering.
${KEEP}`,
  touchup: `You are making a precise touch-up on a professional interior visualization of a kids' room for PETITE DREAMS.
Apply ONLY the correction described by the designer, using the reference images provided if any.
${KEEP}`,
  teaser: `You are adapting a PETITE DREAMS teaser: a square collage of nine photos in a 3x3 grid that gives a taste of a kids' room design concept.
Rules — follow all of them:
- Keep the 3x3 grid of nine images and the square proportions.
- Keep the package theme and the original design concept.
- Keep the photo quality, the compositions and the teaser style.
- Keep the items that identify the package; do not invent other products.
- Adapt the colors to the chosen color scale, using the exact colors given (not only the scale name).
- Keep natural wood tones and materials that are not meant to change.
- Do not recolor the whole image uniformly.
- Do not reveal the full room visualization.`,
}
// Kept for older callers.
export const DEFAULT_RENDER_PROMPT = DEFAULT_PROMPTS.paint
export const DEFAULT_TEASER_PROMPT = DEFAULT_PROMPTS.teaser

export const DEFAULT_COST_PER_IMAGE = 0.134
const PROMPT_KEYS = Object.keys(DEFAULT_PROMPTS)

export async function getAiSettings() {
  const saved = (await getSetting('ai_design_prompts').catch(() => null)) || {}
  const prompts = Object.fromEntries(PROMPT_KEYS.map((k) => [k, (saved.prompts && saved.prompts[k]) || (k === 'paint' && saved.render) || (k === 'teaser' && saved.teaser) || DEFAULT_PROMPTS[k]]))
  return {
    prompts,
    costPerImage: Number(saved.costPerImage) > 0 ? Number(saved.costPerImage) : DEFAULT_COST_PER_IMAGE,
    model: process.env.GEMINI_IMAGE_MODEL || DEFAULT_IMAGE_MODEL,
  }
}

export async function saveAiSettings({ prompts = {}, costPerImage }) {
  const clean = Object.fromEntries(PROMPT_KEYS.map((k) => [k, String(prompts[k] || '').slice(0, 8000)]))
  await setSetting('ai_design_prompts', {
    prompts: clean,
    costPerImage: Number(costPerImage) > 0 ? Number(costPerImage) : DEFAULT_COST_PER_IMAGE,
  })
}

/** Images may come only from the site or from the package-images storage. */
async function loadImage(url, ctx) {
  const resolved = resolvePackageImageUrl(url, ctx)
  return fetchPackageImage(resolved)
}

/**
 * Creates one image. mode:
 *   paint            — the base room with this scale's exact wall paint
 *   covering-replace — a base with a covering, covering swapped for this scale's real one
 *   paint-to-covering— the painted base turned into a wall with the covering (bottom third by default)
 *   touchup          — a precise correction on an existing visualization (free prompt + references)
 *   teaser           — the 3x3 teaser in this scale's colors
 */
export async function generateDesignVariant(input, ctx) {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new HttpError(503, 'שירות ה-AI (Gemini) לא מוגדר בשרת')
  const settings = await getAiSettings()
  const { sourceUrl, themeName, themeNote, scale, refs = {}, fixNote, prompt } = input
  const mode = input.mode || (input.kind === 'teaser' ? 'teaser' : input.wall === 'covering' ? 'paint-to-covering' : 'paint')
  const key = { paint: 'paint', 'covering-replace': 'coveringReplace', 'paint-to-covering': 'paintToCovering', touchup: 'touchup', teaser: 'teaser' }[mode]
  if (!key) throw new HttpError(400, 'סוג פעולה לא תקין')
  const colors = (scale?.colors || []).map((c) => `${c.role ? `${c.role}: ` : ''}${c.name} ${c.hex}${c.code ? ` (code ${c.code})` : ''}`).join('; ')

  const parts = [{ text: settings.prompts[key] }]
  if (themeName) parts.push({ text: `Theme: ${themeName}.${scale?.name ? ` Color scale: ${scale.name} — colors: ${colors}.` : ''}` })
  if (mode === 'paint') {
    parts.push({ text: `Exact wall paint: ${refs.colorName || 'see reference'}${refs.colorCode ? `, paint code ${refs.colorCode}` : ''}${refs.colorImage ? ' (see the paint reference image)' : ''}.` })
  }
  if (mode === 'covering-replace' || mode === 'paint-to-covering') {
    parts.push({
      text:
        `Wall covering: ${refs.coveringName || 'see reference'}.` +
        (mode === 'paint-to-covering' ? ` Height: ${refs.coveringHeight || 'the bottom third of the walls'}. Walls: ${refs.coveringWalls || 'the walls shown, continuous behind the furniture'}.` : '') +
        (refs.coveringNotes ? ` Application notes: ${refs.coveringNotes}.` : ''),
    })
  }
  if (themeNote) parts.push({ text: `Package note: ${themeNote}` })
  if (refs.note) parts.push({ text: `Version note: ${refs.note}` })
  if (prompt) parts.push({ text: `Designer's instruction for this edit: ${prompt}` })
  if (fixNote) parts.push({ text: `Correction requested by the designer for this attempt: ${fixNote}` })

  parts.push({ text: mode === 'touchup' ? 'Visualization to correct:' : 'Source image (edit this one):' }, { inlineData: await loadImage(sourceUrl, ctx) })
  if (mode === 'paint' && refs.colorImage) parts.push({ text: 'Exact paint color reference:' }, { inlineData: await loadImage(refs.colorImage, ctx) })
  if ((mode === 'covering-replace' || mode === 'paint-to-covering') && refs.coveringImage) {
    parts.push({ text: 'Real wall covering reference — use exactly this pattern and color:' }, { inlineData: await loadImage(refs.coveringImage, ctx) })
  }
  for (const extra of (refs.extra || []).slice(0, 4)) parts.push({ text: 'Additional reference:' }, { inlineData: await loadImage(extra, ctx) })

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
