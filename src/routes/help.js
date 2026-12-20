import { Router } from 'express'
import { getAdmin } from '../lib/supabaseAdmin.js'
import { HttpError, route } from '../lib/http.js'
import { generateWithFallback } from '../lib/geminiModels.js'
import { assistantPrompt, cleanReply, pageType, SUGGESTIONS } from '../lib/assistant/prompt.js'
import { FAQ } from '../lib/helpFaq.js'

/**
 * Petite Assistant — the site's customer-service bot (handoff V2, 20.12.2026).
 * Answers from the approved business knowledge (B) and the technical support module (T);
 * personal or technical issues go to the studio email only. It never reads account data
 * and never changes anything.
 */
const router = Router()

const MAX_TURNS = 16
const MAX_CHARS = 1200
const WINDOW_MS = 10 * 60 * 1000
const MAX_PER_WINDOW = 30
const hits = new Map()

function limited(key) {
  const now = Date.now()
  const recent = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS)
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k)
  return recent.length > MAX_PER_WINDOW
}

let textsCache = { at: 0, texts: {} }
async function siteTexts() {
  if (Date.now() - textsCache.at < 60_000) return textsCache.texts
  try {
    const { data } = await getAdmin().from('app_packages').select('data').eq('id', 'catalog:site-texts').maybeSingle()
    textsCache = { at: Date.now(), texts: data?.data?.texts || {} }
  } catch {
    textsCache = { at: Date.now(), texts: textsCache.texts }
  }
  return textsCache.texts
}

/** The FAQ as the site shows it now: the admin's edited wording wins over the built-in text. */
export function faqText(texts = {}) {
  return FAQ.map((section) => {
    const items = section.items.map((item, i) => {
      const key = `faq.${section.id}.${i}`
      const q = texts[`${key}.q`] || item.q
      const a = item.a.map((p, j) => texts[`${key}.a${j}`] || p).join(' ')
      return `ש: ${q}\nת: ${a}`
    })
    return `## ${section.title}\n${items.join('\n\n')}`
  }).join('\n\n')
}

export function systemPrompt({ texts = {}, page = '' } = {}) {
  return assistantPrompt({ texts, page })
}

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
    const { json } = await generateWithFallback(
      'text',
      {
        systemInstruction: { parts: [{ text: systemPrompt({ texts, page }) }] },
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
