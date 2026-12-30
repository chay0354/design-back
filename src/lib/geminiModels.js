import { HttpError } from './http.js'
import { openaiConfigured, openaiGenerate } from './openai.js'

/**
 * Picks Gemini models that really exist for this key, so a renamed or retired model
 * name never silently breaks the AI features. The configured model (env) is tried first,
 * then known image / text models in order; a model that answers "not found" is skipped
 * and the next one is used. The working model is remembered for the life of the server.
 */
const API = 'https://generativelanguage.googleapis.com/v1beta'

export const IMAGE_MODELS = ['gemini-3-pro-image-preview', 'gemini-2.5-flash-image', 'gemini-2.5-flash-image-preview', 'gemini-2.0-flash-preview-image-generation']
export const TEXT_MODELS = ['gemini-flash-latest', 'gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash']
/** For answers that need careful reasoning over a lot of data (the packages agent); falls back to the text models. */
export const REASONING_MODELS = ['gemini-pro-latest', 'gemini-3-pro-preview', 'gemini-2.5-pro', ...TEXT_MODELS]

/** Plain text-generation Gemini models (no image / speech / embedding / live variants). */
const isTextModel = (id) =>
  /^gemini-/.test(id) && !/image|tts|embedding|audio|live|native|robotics|computer-use|thinking-exp|exp-\d|learnlm|aqa/.test(id)
/** Newest first: by version number, then pro before flash for reasoning, flash before pro for text. */
function rankTextModels(ids, kind) {
  const version = (id) => parseFloat((id.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || '0')
  const tier = (id) => {
    const pro = /pro/.test(id) ? 0 : 1
    return kind === 'reasoning' ? pro : 1 - pro
  }
  return [...ids].sort((a, b) => version(b) - version(a) || tier(a) - tier(b) || a.localeCompare(b))
}

const working = { image: null, text: null }
let available = null // Set of model ids, from the models list (null = unknown)
let availableAt = 0

const apiKey = () => process.env.GEMINI_API_KEY

/** Model ids this key can call generateContent with (cached 1 hour). */
export async function listModels({ fresh = false } = {}) {
  if (!apiKey()) return null
  if (!fresh && available && Date.now() - availableAt < 3600000) return available
  try {
    const ids = new Set()
    let pageToken = ''
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`${API}/models?pageSize=200${pageToken ? `&pageToken=${pageToken}` : ''}`, {
        headers: { 'x-goog-api-key': apiKey() },
        signal: AbortSignal.timeout(15000),
      })
      if (!res.ok) return available
      const json = await res.json()
      for (const m of json.models || []) {
        if ((m.supportedGenerationMethods || []).includes('generateContent')) ids.add(String(m.name).replace(/^models\//, ''))
      }
      if (!json.nextPageToken) break
      pageToken = json.nextPageToken
    }
    available = ids
    availableAt = Date.now()
    return available
  } catch {
    return available
  }
}

/** The models to try, best first: the remembered working one, the env one, then the known ones that exist. */
export async function modelCandidates(kind) {
  const env =
    kind === 'image' ? process.env.GEMINI_IMAGE_MODEL : kind === 'reasoning' ? process.env.GEMINI_REASONING_MODEL : process.env.GEMINI_TEXT_MODEL
  const known = kind === 'image' ? IMAGE_MODELS : kind === 'reasoning' ? REASONING_MODELS : TEXT_MODELS
  const list = await listModels()
  let ordered = [...new Set([working[kind], env, ...known].filter(Boolean))]
  if (list && list.size) {
    const present = ordered.filter((m) => list.has(m))
    // Any other image-capable model the key has, as a last resort.
    // Any other model of the right kind the key has, as a last resort (Google retires names for new keys).
    const extra =
      kind === 'image'
        ? [...list].filter((m) => /image/.test(m) && !present.includes(m)).sort().reverse()
        : rankTextModels([...list].filter((m) => isTextModel(m) && !present.includes(m)), kind)
    ordered = present.length || extra.length ? [...present, ...extra] : ordered
  }
  return ordered
}

const isMissingModel = (status, message) =>
  status === 404 || (status === 400 && /not found|not supported|is not available|no longer available|deprecated|unknown model|does not support/i.test(String(message || '')))

/**
 * generateContent with model fallback. Returns { json, model }.
 * Throws HttpError with a clear Hebrew message on other failures.
 */
export async function generateWithFallback(kind, body, { timeoutMs = 90000, timeoutMessage = 'ה-AI לא ענה בזמן, נסו שוב', errorMessage = 'שירות ה-AI החזיר שגיאה', onlyModel = '', privateContext = false } = {}) {
  // Text answers go to OpenAI when its key is set (Google search grounding stays on Gemini).
  if (kind !== 'image' && openaiConfigured() && !body.tools) {
    try {
      return await openaiGenerate(kind, body, { timeoutMs, timeoutMessage, errorMessage, privateContext })
    } catch (err) {
      // With a Gemini key too, a failed OpenAI call falls back to Gemini (not after a timeout: no time left).
      if (!apiKey() || err?.status === 504) throw err
      console.error('OpenAI failed, falling back to Gemini:', privateContext ? 'private request failed' : err.message)
    }
  }
  if (!apiKey()) throw new HttpError(503, 'שירות ה-AI (Gemini) לא מוגדר בשרת')
  let candidates = await modelCandidates(kind)
  // An engine comparison asks for one exact model: it must be one this key can use, and it never falls back.
  if (onlyModel) {
    if (!candidates.includes(onlyModel)) throw new HttpError(400, `המנוע ${onlyModel} לא זמין למפתח הזה`)
    candidates = [onlyModel]
  }
  let lastError = ''
  for (const model of candidates) {
    const res = await fetch(`${API}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey() },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(body),
    }).catch((err) => {
      if (err?.name === 'TimeoutError') throw new HttpError(504, timeoutMessage)
      throw err
    })
    const json = await res.json().catch(() => ({}))
    if (res.ok) {
      working[kind] = model
      return { json, model }
    }
    const message = json?.error?.message
    console.error(`Gemini ${kind} request failed`, model, res.status, privateContext ? 'private request failed' : message)
    if (isMissingModel(res.status, message)) {
      if (working[kind] === model) working[kind] = null
      lastError = privateContext ? '' : message
      continue
    }
    if (res.status === 429) throw new HttpError(503, 'שירות ה-AI עמוס כרגע או שהמכסה נגמרה — נסו שוב בעוד כמה דקות')
    if (res.status === 400 && /api key|API_KEY/i.test(String(message))) throw new HttpError(503, 'מפתח ה-Gemini לא תקין')
    if (res.status === 403) throw new HttpError(503, 'למפתח ה-Gemini אין הרשאה לשירות הזה (בדקו חיוב / הפעלת ה-API)')
    throw new HttpError(502, errorMessage)
  }
  throw new HttpError(502, `לא נמצא מודל ${kind === 'image' ? 'תמונות' : 'טקסט'} זמין למפתח הזה${lastError ? ` (${String(lastError).slice(0, 120)})` : ''}`)
}

/** For the admin's connection check: key, models found, and a tiny live text call. */
export async function checkGemini() {
  if (!apiKey()) return { configured: false, ok: false, message: 'GEMINI_API_KEY לא מוגדר בשרת' }
  const list = await listModels({ fresh: true })
  if (!list) return { configured: true, ok: false, message: 'Google דחה את המפתח (לא תקין או ללא הרשאה)' }
  const image = (await modelCandidates('image'))[0] || null
  const text = (await modelCandidates('text'))[0] || null
  let textOk = false
  let message = ''
  try {
    const { json } = await generateWithFallback('text', { contents: [{ role: 'user', parts: [{ text: 'Reply with the single word: ok' }] }] }, { timeoutMs: 20000 })
    textOk = /ok/i.test((json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''))
  } catch (err) {
    message = err.message
  }
  const ok = textOk && Boolean(image)
  return {
    configured: true,
    ok,
    imageModel: image,
    textModel: working.text || text,
    imageModels: [...list].filter((m) => /image/.test(m)).sort(),
    message: ok ? 'מחובר ועובד' : message || (!image ? 'אין למפתח גישה למודל יצירת תמונות' : 'בדיקת הטקסט נכשלה'),
  }
}

/** Status word for the public health check (no keys, no model calls): ok / no-key / bad-key / no-image-model. */
export async function aiState() {
  if (!apiKey()) return 'no-key'
  const list = await listModels()
  if (!list) return 'bad-key'
  const image = (await modelCandidates('image')).find((m) => list.has(m))
  return image ? `ok:${image}` : 'no-image-model'
}
