import { HttpError } from './http.js'

/**
 * Small Gemini helpers for admin automation (classifying images, suggesting
 * product names). Uses the same GEMINI_API_KEY as the room visualizer.
 */

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models'
export const DEFAULT_TEXT_MODEL = 'gemini-2.5-flash'

export const geminiConfigured = () => Boolean(process.env.GEMINI_API_KEY)

/** Sends text and images, and returns the parsed JSON answer. */
export async function geminiJson(parts, { model = process.env.GEMINI_TEXT_MODEL || DEFAULT_TEXT_MODEL, timeoutMs = 45000 } = {}) {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new HttpError(503, 'שירות ה-AI (Gemini) לא מוגדר בשרת')
  const res = await fetch(`${GEMINI_URL}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    }),
  }).catch((err) => {
    if (err?.name === 'TimeoutError') throw new HttpError(504, 'ה-AI לא ענה בזמן, נסו שוב')
    throw err
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    console.error('Gemini request failed', res.status, json?.error?.message)
    if (res.status === 429) throw new HttpError(503, 'שירות ה-AI עמוס כרגע, נסו שוב בעוד כמה דקות')
    throw new HttpError(502, 'שירות ה-AI החזיר שגיאה')
  }
  const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('')
  try {
    return JSON.parse(text)
  } catch {
    throw new HttpError(502, 'תשובת ה-AI לא הייתה בפורמט הצפוי')
  }
}

/** `data:image/...;base64,...` → Gemini inline image part. */
export function imagePart(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''))
  if (!match) throw new HttpError(400, 'תמונה לא תקינה')
  return { inlineData: { mimeType: match[1], data: match[2] } }
}

/**
 * Suggests where each image belongs: which color scale, and teaser or room
 * visualization with paint or decorative covering. Unsure answers are marked so.
 */
export async function classifyThemeImages({ theme, scales, images }) {
  const scaleList = scales.map((s) => `- id "${s.id}": ${s.name} (גוונים: ${(s.colors || []).join(', ')})`).join('\n')
  const parts = [
    {
      text:
        `These are design images for the kids' room theme "${theme}". The theme is offered in these color scales:\n${scaleList}\n\n` +
        'For each image decide:\n' +
        '1. kind: "teaser" if it is a square 3x3 collage of nine photos, otherwise "render" (a room visualization).\n' +
        '2. scaleId: which of the color scales above it matches, judged by the dominant colors of the walls, textiles and accents.\n' +
        '3. wall (for renders): "covering" if the main wall has a decorative wall covering / wallpaper / panels with a pattern or texture, "paint" if the main wall is plainly painted.\n' +
        'Set confident=false when two scales fit similarly, or the wall type is unclear — never guess.\n' +
        'Answer JSON: {"results":[{"index":0,"kind":"render","scaleId":"...","wall":"paint","confident":true,"note":"short reason in Hebrew"}]}',
    },
  ]
  images.forEach((image, index) => {
    parts.push({ text: `Image ${index}:` })
    parts.push(imagePart(image))
  })
  const answer = await geminiJson(parts)
  const ids = new Set(scales.map((s) => s.id))
  return (Array.isArray(answer?.results) ? answer.results : []).map((r) => ({
    index: Number(r.index),
    kind: r.kind === 'teaser' ? 'teaser' : 'render',
    scaleId: ids.has(r.scaleId) ? r.scaleId : null,
    wall: r.wall === 'covering' ? 'covering' : r.wall === 'paint' ? 'paint' : null,
    confident: Boolean(r.confident) && ids.has(r.scaleId),
    note: String(r.note || '').slice(0, 200),
  }))
}
