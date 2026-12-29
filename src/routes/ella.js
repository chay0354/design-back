import { Router } from 'express'
import { requireAdmin, requireUser } from '../lib/auth.js'
import { getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { HttpError, route } from '../lib/http.js'
import { generateWithFallback } from '../lib/geminiModels.js'
import { getSetting, setSetting } from '../lib/settings.js'
import { ageToday, kidsOf } from '../lib/family.js'
import { rateLimiter } from '../lib/rateLimit.js'
import { answerScenario, SCENARIOS } from '../lib/ella/qa.js'
import { siteTexts } from './help.js'
import { liveFeatures } from '../lib/liveFeatures.js'
import { normalizeImage } from '../lib/roomVisualizer.js'
import { approveMany, checklistDone, decide, ellaAnswer, ellaPrompt, isOpen, knowledge, missingCore, savedChoices, SCREENS, keepNote, keptNotes, ownPick } from '../lib/ella/ella.js'

/**
 * Ella — the design companion inside the personal area. Separate from Petite Assistant.
 * Closed to customers until the studio approves the core knowledge and turns her on; admins can preview.
 * Which room she talks about, and what is in it, is read here from the buyer's own order.
 */
const router = Router()
const limited = rateLimiter(30, 10 * 60 * 1000)
const COLUMNS = 'id, package_id, package_name, theme, age_group, children, wall_design_option, package_snapshot, created_at'

/** The rooms this account really owns: active orders whose package is still in the account. */
async function ownRooms(user) {
  const db = getAdmin()
  const [items, profile] = await Promise.all([
    db.from('order_items').select(COLUMNS).eq('user_id', user.id).is('archived_at', null).order('created_at', { ascending: false }).then(unwrap),
    db.from('petite_profiles').select('purchased_packages, children').eq('id', user.id).maybeSingle().then(unwrap),
  ])
  const owned = new Set(Array.isArray(profile?.purchased_packages) ? profile.purchased_packages : [])
  // Who lives in the room today comes from My Family, not from the day of the purchase.
  const records = Array.isArray(profile?.children) ? profile.children : []
  return (items || [])
    .filter((x) => user.isAdmin || owned.has(x.package_id))
    .map((x) => {
      const record = records.find((c) => c.orderItemId === x.id)
      return { ...x, roomId: record?.roomId || '', kids: record ? kidsOf(record).map((k) => ({ name: k.name, age: ageToday(k, record.purchaseDate) })) : (x.children || []).map((c) => ({ name: c?.name, age: ageToday(c || {}, x.created_at) })) }
    })
}
/** A photo the customer attached: decoded and re-encoded here, which also drops its location and other hidden data. */
async function roomPhoto(value, allowed) {
  if (!allowed) throw new HttpError(403, 'צירוף תמונה עדיין לא זמין. אפשר לתאר את החדר במילים')
  const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(value))
  if (!match) throw new HttpError(400, 'אפשר לצרף תמונת JPG, PNG או WebP')
  return normalizeImage(Buffer.from(match[1], 'base64'), 'התמונה', 1280)
}
const FAILED = 'לא הצלחתי להשלים את התשובה. אפשר לנסות שוב.'
const publicRoom = (x) => ({ id: x.id, packageId: x.package_id, name: x.package_snapshot?.name || x.package_name || x.theme || '', children: x.kids.map((c) => c.name).filter(Boolean) })
/** Photos are on unless the studio turned them off. Dictation and reading aloud are switched separately, each after the studio's own check on real devices. */
const gates = (current, preview) => ({
  photos: preview || current.photos !== false,
  dictation: preview || (current.dictation ?? current.voice) === true,
  playback: preview || (current.playback ?? current.voice) === true,
})
const state = async () => (await getSetting('ella')) || {}

router.get('/status', requireUser, route(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const current = await state()
  const open = isOpen(current)
  if (!open && !(req.user.isAdmin && req.query.preview)) return res.json({ open: false, rooms: [] })
  res.json({ open, ...gates(current, !!(req.user.isAdmin && req.query.preview)), rooms: (await ownRooms(req.user)).map(publicRoom) })
}))

router.post('/chat', requireUser, route(async (req, res) => {
  const current = await state()
  const preview = req.user.isAdmin && req.body?.preview === true
  if (!preview && !isOpen(current)) throw new HttpError(403, 'ההתייעצות עם אלה עדיין לא נפתחה')
  const messages = (Array.isArray(req.body?.messages) ? req.body.messages.slice(-16) : [])
    .map((m) => ({ role: m?.role === 'assistant' ? 'model' : 'user', text: String(m?.text || '').trim().slice(0, 1200) }))
    .filter((m) => m.text)
  if (!messages.length || messages.at(-1).role !== 'user') throw new HttpError(400, 'נא לכתוב הודעה')
  if (limited(req.user.id)) throw new HttpError(429, 'שלחתם הרבה הודעות ברצף. נסו שוב בעוד כמה דקות')
  const rooms = await ownRooms(req.user)
  if (!rooms.length && !preview) throw new HttpError(403, 'ההתייעצות עם אלה זמינה לאחר רכישת חבילת עיצוב')
  const asked = String(req.body?.roomId || '')
  const room = asked ? rooms.find((x) => x.id === asked) : rooms.length === 1 ? rooms[0] : null
  if (asked && !room) throw new HttpError(403, 'החדר לא נמצא בחשבון שלכם')
  if (!room && rooms.length > 1 && !preview) throw new HttpError(400, 'נא לבחור על איזה חדר מדברים')
  const photo = req.body?.photo ? await roomPhoto(req.body.photo, gates(current, preview).photos) : null
  const workspace = room ? unwrap(await getAdmin().from('room_workspace').select('kind, payload').eq('user_id', req.user.id).eq('room_key', room.id).in('kind', ['basket', 'mix', 'checklist', 'notes'])) : []
  const live = room ? { kids: room.kids, choices: savedChoices(room, workspace || []), done: checklistDone(room, workspace || []), kept: keptNotes(workspace || []) } : {}
  if (Object.hasOwn(SCREENS, String(req.body?.screen))) live.screen = SCREENS[req.body.screen]
  const [texts, features] = await Promise.all([siteTexts(), liveFeatures()])
  const { corners } = features
  const contents = messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] }))
  // The photo goes with this one question only; it is not stored anywhere.
  if (photo) contents.at(-1).parts.push({ inlineData: photo })
  const { json } = await generateWithFallback(
    'advice',
    {
      systemInstruction: { parts: [{ text: ellaPrompt({ state: current, item: room, live, preview, texts, can: { ...features, ...gates(current, preview) } }) }] },
      contents,
      generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
    },
    { timeoutMs: 45000, timeoutMessage: FAILED, errorMessage: FAILED },
  )
  const answer = ellaAnswer((json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''), room, { roomId: room?.roomId, corners })
  if (!answer.reply) throw new HttpError(502, FAILED)
  res.json(answer)
}))

/** Keeps one recommendation in the room's notes. Only on the customer's own click, and only something that is really in this room's package. */
router.post('/keep', requireUser, route(async (req, res) => {
  const current = await state()
  const room = isOpen(current) || req.user.isAdmin ? (await ownRooms(req.user)).find((x) => x.id === String(req.body?.roomId || '')) : null
  if (!room) throw new HttpError(403, 'החדר לא נמצא בחשבון שלכם')
  const name = String(req.body?.name || '').trim()
  if (!ownPick(room, name)) throw new HttpError(400, 'הפריט אינו חלק מחבילת העיצוב הזאת')
  const db = getAdmin()
  const where = { user_id: req.user.id, room_key: room.id, kind: 'notes' }
  const row = unwrap(await db.from('room_workspace').select('payload').match(where).maybeSingle())
  const next = keepNote(row?.payload, name)
  unwrap(await db.from('room_workspace').upsert({ ...where, payload: next.payload, updated_at: new Date().toISOString() }, { onConflict: 'user_id,room_key,kind' }))
  res.json({ line: next.line })
}))

const adminView = (current) => ({ enabled: current.enabled === true, ...gates(current, false), scenarios: SCENARIOS.length, open: isOpen(current), missing: missingCore(current), records: knowledge(current) })
router.get('/knowledge', requireAdmin, route(async (_req, res) => res.json(adminView(await state()))))
// Several at once: { seen: { id: revision } }. A record that changed since the screen was loaded stays a draft.
router.post('/knowledge/approve', requireAdmin, route(async (req, res) => {
  const seen = req.body?.seen && typeof req.body.seen === 'object' ? req.body.seen : {}
  const next = approveMany(await state(), seen, req.user.name || req.user.email)
  await setSetting('ella', next)
  res.json(adminView(next))
}))
router.post('/gates', requireAdmin, route(async (req, res) => {
  const next = { ...(await state()) }
  for (const key of ['photos', 'dictation', 'playback']) if (typeof req.body?.[key] === 'boolean') next[key] = req.body[key]
  await setSetting('ella', next)
  res.json(adminView(next))
}))
// The studio's acceptance scenarios, one at a time, against the real model and the knowledge as it is now (drafts included).
router.get('/scenarios', requireAdmin, (_req, res) => res.json({ scenarios: SCENARIOS }))
router.post('/scenarios/:id', requireAdmin, route(async (req, res) => {
  const scenario = SCENARIOS.find((x) => x.id === req.params.id)
  if (!scenario) throw new HttpError(404, 'התרחיש לא נמצא')
  const [current, texts] = await Promise.all([state(), siteTexts()])
  res.json(await answerScenario(scenario, { state: current, texts }))
}))
router.post('/knowledge/:id', requireAdmin, route(async (req, res) => {
  const next = decide(await state(), req.params.id, req.body || {}, req.user.name || req.user.email)
  if (!next) throw new HttpError(400, 'רשומת הידע לא נמצאה או שהטקסט ריק')
  await setSetting('ella', next)
  res.json(adminView(next))
}))
router.post('/enabled', requireAdmin, route(async (req, res) => {
  const current = await state()
  const enabled = req.body?.enabled === true
  const missing = missingCore(current)
  if (enabled && missing.length) throw new HttpError(409, 'לפני הפתיחה ללקוחות צריך לאשר: ' + missing.join(', '))
  const next = { ...current, enabled }
  await setSetting('ella', next)
  res.json(adminView(next))
}))

export default router
