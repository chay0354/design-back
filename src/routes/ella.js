import { Router } from 'express'
import { requireAdmin, requireUser } from '../lib/auth.js'
import { getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { HttpError, route } from '../lib/http.js'
import { generateWithFallback } from '../lib/geminiModels.js'
import { getSetting, setSetting } from '../lib/settings.js'
import { ageToday, kidsOf } from '../lib/family.js'
import { rateLimiter } from '../lib/rateLimit.js'
import { cleanEllaReply, decide, ellaPrompt, isOpen, knowledge, missingCore, roomLinks, savedChoices } from '../lib/ella/ella.js'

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
      return { ...x, kids: record ? kidsOf(record).map((k) => ({ name: k.name, age: ageToday(k, record.purchaseDate) })) : (x.children || []).map((c) => ({ name: c?.name, age: ageToday(c || {}, x.created_at) })) }
    })
}
const publicRoom = (x) => ({ id: x.id, name: x.package_snapshot?.name || x.package_name || x.theme || '', children: x.kids.map((c) => c.name).filter(Boolean) })
const state = async () => (await getSetting('ella')) || {}

router.get('/status', requireUser, route(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const current = await state()
  const open = isOpen(current)
  if (!open && !(req.user.isAdmin && req.query.preview)) return res.json({ open: false, rooms: [] })
  res.json({ open, rooms: (await ownRooms(req.user)).map(publicRoom) })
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
  const workspace = room ? unwrap(await getAdmin().from('room_workspace').select('kind, payload').eq('user_id', req.user.id).eq('room_key', room.id).in('kind', ['basket', 'mix'])) : []
  const live = room ? { kids: room.kids, choices: savedChoices(room, workspace || []) } : {}
  const { json } = await generateWithFallback(
    'text',
    {
      systemInstruction: { parts: [{ text: ellaPrompt({ state: current, item: room, live, preview }) }] },
      contents: messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
      generationConfig: { temperature: 0.3 },
    },
    { timeoutMs: 45000, timeoutMessage: 'לקח לי יותר מדי זמן לענות, נסו שוב', errorMessage: 'לא הצלחתי לענות כרגע, נסו שוב' },
  )
  const reply = cleanEllaReply((json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''), roomLinks(room))
  if (!reply) throw new HttpError(502, 'לא הצלחתי לענות כרגע, נסו שוב')
  res.json({ reply })
}))

const adminView = (current) => ({ enabled: current.enabled === true, open: isOpen(current), missing: missingCore(current), records: knowledge(current) })
router.get('/knowledge', requireAdmin, route(async (_req, res) => res.json(adminView(await state()))))
router.post('/knowledge/:id', requireAdmin, route(async (req, res) => {
  const next = decide(await state(), req.params.id, { status: req.body?.status, text: req.body?.text }, req.user.name || req.user.email)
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
