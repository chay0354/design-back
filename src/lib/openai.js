import { HttpError } from './http.js'

/**
 * OpenAI for the text AI features (packages agent, product names, image sorting, style answers…).
 * Callers keep building Gemini-style requests; this turns one into a Chat Completions call and
 * returns the answer in Gemini's shape, so every caller works unchanged. The key lives only in the
 * server's environment (OPENAI_API_KEY). Image generation stays on Gemini.
 */
const API = 'https://api.openai.com/v1/chat/completions'

// The gpt-5 family was shut down in December 2026. The first model is the one that answers today; when it is retired
// too, the next takes over by itself.
export const OPENAI_TEXT_MODELS = ['gpt-4.1-mini', 'gpt-6.1-terra', 'gpt-4o-mini']
export const OPENAI_REASONING_MODELS = ['gpt-4.1', 'gpt-6.2-sol', 'gpt-4o', ...OPENAI_TEXT_MODELS]
/** Ella's advice: the model that did best on the studio's own scenarios. */
export const OPENAI_ADVICE_MODELS = ['gpt-6.1-terra', ...OPENAI_TEXT_MODELS.filter((m) => m !== 'gpt-6.1-terra')]
/** Models that think before answering take an effort level instead of a temperature. */
export const isReasoningModel = (model) => /^(gpt-[5-9]|o\d)/.test(model)

export const openaiConfigured = () => Boolean(process.env.OPENAI_API_KEY)

const working = { text: null, reasoning: null, advice: null }

export function openaiCandidates(kind) {
  const env = { reasoning: process.env.OPENAI_REASONING_MODEL, advice: process.env.OPENAI_ADVICE_MODEL }[kind] || (kind === 'text' ? process.env.OPENAI_TEXT_MODEL : '')
  const known = { reasoning: OPENAI_REASONING_MODELS, advice: OPENAI_ADVICE_MODELS }[kind] || OPENAI_TEXT_MODELS
  return [...new Set([working[kind], env, ...known].filter(Boolean))]
}

/** Gemini parts → OpenAI message content (text and inline images). */
function toContent(parts = []) {
  const content = []
  for (const part of parts) {
    if (typeof part?.text === 'string') content.push({ type: 'text', text: part.text })
    else if (part?.inlineData?.data) {
      content.push({ type: 'image_url', image_url: { url: `data:${part.inlineData.mimeType || 'image/jpeg'};base64,${part.inlineData.data}` } })
    }
  }
  return content
}

/** A Gemini generateContent body → Chat Completions messages and options for one model. */
export function toOpenAIRequest(body, model) {
  const messages = []
  const system = (body.systemInstruction?.parts || []).map((p) => p.text || '').join('\n').trim()
  const wantsJson = body.generationConfig?.responseMimeType === 'application/json'
  if (system || wantsJson) messages.push({ role: 'system', content: [system, wantsJson ? 'Answer with valid JSON only.' : ''].filter(Boolean).join('\n\n') })
  for (const turn of body.contents || []) {
    const content = toContent(turn.parts)
    if (!content.length) continue
    const role = turn.role === 'model' ? 'assistant' : 'user'
    // Assistant turns are text only.
    messages.push({ role, content: role === 'assistant' ? content.map((c) => c.text || '').join('\n') : content })
  }
  const request = { model, messages }
  if (Number.isInteger(body.generationConfig?.maxOutputTokens)) request.max_completion_tokens=body.generationConfig.maxOutputTokens
  if (wantsJson) request.response_format = { type: 'json_object' }
  if (isReasoningModel(model)) request.reasoning_effort = 'low'
  else if (typeof body.generationConfig?.temperature === 'number') request.temperature = body.generationConfig.temperature
  return request
}

const isMissingModel = (status, error) =>
  status === 404 || error?.code === 'model_not_found' || /model .*(does not exist|not found)|do not have access to the model/i.test(String(error?.message || ''))

/** Same contract as generateWithFallback: returns { json (Gemini-shaped), model }. */
export async function openaiGenerate(kind, body, { timeoutMs = 90000, timeoutMessage = 'ה-AI לא ענה בזמן, נסו שוב', errorMessage = 'שירות ה-AI החזיר שגיאה', privateContext=false } = {}) {
  if (!openaiConfigured()) throw new HttpError(503, 'מפתח OpenAI לא מוגדר בשרת')
  const textKind = ['reasoning', 'advice'].includes(kind) ? kind : 'text'
  let lastError = ''
  for (const model of openaiCandidates(textKind)) {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(toOpenAIRequest(body, model)),
    }).catch((err) => {
      if (err?.name === 'TimeoutError') throw new HttpError(504, timeoutMessage)
      throw err
    })
    const json = await res.json().catch(() => ({}))
    if (res.ok) {
      working[textKind] = model
      const text = json.choices?.[0]?.message?.content || ''
      return { json: { candidates: [{ content: { role: 'model', parts: [{ text }] } }] }, model }
    }
    const error = json?.error
    console.error(`OpenAI ${textKind} request failed`, model, res.status, privateContext?'private request failed':error?.message)
    if (isMissingModel(res.status, error)) {
      if (working[textKind] === model) working[textKind] = null
      lastError = privateContext?'':error?.message || ''
      continue
    }
    if (res.status === 401) throw new HttpError(503, 'מפתח ה-OpenAI לא תקין')
    if (res.status === 429) {
      throw new HttpError(503, /quota|billing|credit/i.test(String(error?.message)) ? 'נגמר הקרדיט בחשבון ה-OpenAI. צריך להוסיף קרדיט בחשבון (platform.openai.com ← Billing) ואז לנסות שוב' : 'שירות ה-AI עמוס כרגע — נסו שוב בעוד דקה')
    }
    throw new HttpError(502, errorMessage)
  }
  throw new HttpError(502, `לא נמצא מודל OpenAI זמין למפתח הזה${lastError ? ` (${String(lastError).slice(0, 120)})` : ''}`)
}
