import { Router } from 'express'
import { getAdmin } from '../lib/supabaseAdmin.js'
import { HttpError, route } from '../lib/http.js'
import { generateWithFallback } from '../lib/geminiModels.js'
import { assistantPrompt, cleanReply, pageType, SUGGESTIONS } from '../lib/assistant/prompt.js'
import { rateLimiter } from '../lib/rateLimit.js'
import { faqText } from '../lib/assistant/faqText.js'
import { liveFeatures } from '../lib/liveFeatures.js'

/**
 * Petite Assistant — the site's customer-service bot (handoff V2, 20.12.2026).
 * Answers from the approved business knowledge (B) and the technical support module (T);
 * personal or technical issues go to the studio email only. It never reads account data
 * and never changes anything.
 */
const router = Router()

const MAX_TURNS = 16
const MAX_CHARS = 1200
const limited = rateLimiter(30, 10 * 60 * 1000)

let textsCache = { at: 0, texts: {} }
export async function siteTexts() {
  if (Date.now() - textsCache.at < 60_000) return textsCache.texts
  try {
    const { data } = await getAdmin().from('app_packages').select('data').eq('id', 'catalog:site-texts').maybeSingle()
    textsCache = { at: Date.now(), texts: data?.data?.texts || {} }
  } catch {
    textsCache = { at: Date.now(), texts: textsCache.texts }
  }
  return textsCache.texts
}

export { faqText }
export function systemPrompt({ texts = {}, page = '', live } = {}) {
  return assistantPrompt({ texts, page, live })
}

/** What is really open now, so texts that mention it appear only then. */
router.get(
  '/live',
  route(async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=60').json(await liveFeatures())
  }),
)

router.get(
  '/suggestions',
  route(async (req, res) => {
    res.json({ suggestions: SUGGESTIONS[pageType(String(req.query.page || ''))] || SUGGESTIONS.other })
  }),
)

router.post(
  '/chat',
  route(async (req, res) => {
    const raw = Array.isArray(req.body?.messages) ? req.body.messages.slice(-MAX_TURNS) : []
    const messages = raw
      .map((m) => ({ role: m?.role === 'assistant' ? 'model' : 'user', text: String(m?.text || '').trim().slice(0, MAX_CHARS) }))
      .filter((m) => m.text)
    if (!messages.length || messages[messages.length - 1].role !== 'user') throw new HttpError(400, 'נא לכתוב הודעה')
    const key = req.ip || 'anon'
    if (limited(key)) throw new HttpError(429, 'שלחתם הרבה הודעות ברצף. נסו שוב בעוד כמה דקות')

    const texts = await siteTexts()
    const page = String(req.body?.page || '').slice(0, 120)
    // Petite Assistant says a feature is available only when it really is.
    const live = await liveFeatures()
    const { json } = await generateWithFallback(
      'text',
      {
        systemInstruction: { parts: [{ text: systemPrompt({ texts, page, live }) }] },
        contents: messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
        generationConfig: { temperature: 0.2 },
      },
      { timeoutMs: 45000, timeoutMessage: 'לקח לי יותר מדי זמן לענות, נסו שוב', errorMessage: 'לא הצלחתי לענות כרגע, נסו שוב' },
    )
    const reply = cleanReply((json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''))
    if (!reply) throw new HttpError(502, 'לא הצלחתי לענות כרגע, נסו שוב')
    res.json({ reply })
  }),
)

export default router
