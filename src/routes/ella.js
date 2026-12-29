import { Router } from 'express'
import { requireAdmin, requireUser } from '../lib/auth.js'
import { getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { HttpError, route } from '../lib/http.js'
import { generateWithFallback } from '../lib/geminiModels.js'
import { getSetting, setSetting } from '../lib/settings.js'
import { ageToday, kidsOf } from '../lib/family.js'
import { rateLimiter } from '../lib/rateLimit.js'
import { siteTexts } from './help.js'
import { cornersOpen } from '../lib/guides/corners.js'
import { normalizeImage } from '../lib/roomVisualizer.js'
import { approveMany, checklistDone, decide, ellaAnswer, ellaPrompt, isOpen, knowledge, missingCore, savedChoices, SCREENS } from '../lib/ella/ella.js'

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
const publicRoom = (x) => ({ id: x.id, name: x.package_snapshot?.name || x.package_name || x.theme || '', children: x.kids.map((c) => c.name).filter(Boolean) })
const state = async () => (await getSetting('ella')) || {}

router.get('/status', requireUser, route(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const current = await state()
  const open = isOpen(current)
  if (!open && !(req.user.isAdmin && req.query.preview)) return res.json({ open: false, rooms: [] })
  res.json({ open, photos: current.photos === true || !!(req.user.isAdmin && req.query.preview), rooms: (await ownRooms(req.user)).map(publicRoom) })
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
  const photo = req.body?.photo ? await roomPhoto(req.body.photo, preview || current.photos === true) : null
  const workspace = room ? unwrap(await getAdmin().from('room_workspace').select('kind, payload').eq('user_id', req.user.id).eq('room_key', room.id).in('kind', ['basket', 'mix', 'checklist'])) : []
  const live = room ? { kids: room.kids, choices: savedChoices(room, workspace || []), done: checklistDone(room, workspace || []) } : {}
  if (Object.hasOwn(SCREENS, String(req.body?.screen))) live.screen = SCREENS[req.body.screen]
  const [texts, corners] = await Promise.all([siteTexts(), cornersOpen()])
  const contents = messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] }))
  // The photo goes with this one question only; it is not stored anywhere.
  if (photo) contents.at(-1).parts.push({ inlineData: photo })
  const { json } = await generateWithFallback(
    'text',
    {
      systemInstruction: { parts: [{ text: ellaPrompt({ state: current, item: room, live, preview, texts }) }] },
      contents,
      generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
    },
    { timeoutMs: 45000, timeoutMessage: 'לקח לי יותר מדי זמן לענות, נסו שוב', errorMessage: 'לא הצלחתי לענות כרגע, נסו שוב' },
  )
  const answer = ellaAnswer((json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''), room, { roomId: room?.roomId, corners })
  if (!answer.reply) throw new HttpError(502, 'לא הצלחתי לענות כרגע, נסו שוב')
  res.json(answer)
}))

const adminView = (current) => ({ enabled: current.enabled === true, photos: current.photos === true, open: isOpen(current), missing: missingCore(current), records: knowledge(current) })
router.get('/knowledge', requireAdmin, route(async (_req, res) => res.json(adminView(await state()))))
// Several at once: { seen: { id: revision } }. A record that changed since the screen was loaded stays a draft.
router.post('/knowledge/approve', requireAdmin, route(async (req, res) => {
  const seen = req.body?.seen && typeof req.body.seen === 'object' ? req.body.seen : {}
  const next = approveMany(await state(), seen, req.user.name || req.user.email)
  await setSetting('ella', next)
  res.json(adminView(next))
}))
router.post('/photos', requireAdmin, route(async (req, res) => {
  const next = { ...(await state()), photos: req.body?.enabled === true }
  await setSetting('ella', next)
  res.json(adminView(next))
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
