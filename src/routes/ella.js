import { Router } from 'express'
import { requireAdmin, requireUser } from '../lib/auth.js'
import { getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { HttpError, route } from '../lib/http.js'
import { generateWithFallback } from '../lib/geminiModels.js'
import { getSetting, mutateSetting } from '../lib/settings.js'
import { ageToday, kidsOf } from '../lib/family.js'
import { rateLimiter } from '../lib/rateLimit.js'
import { answerRecordScenario, answerScenario, SCENARIOS, TEST_ROOM } from '../lib/ella/qa.js'
import { siteTexts, publicPrice } from './help.js'
import { liveFeatures } from '../lib/liveFeatures.js'
import { observe, report, syntheticResult, suiteKey, versionKey, gapsView, normalizeGap, updateGap } from '../lib/ella/improvement.js'
import { buildManifest, mixGroups, cleanChoices, readRoom } from '../lib/yourRoom.js'
import { normalizeImage } from '../lib/roomVisualizer.js'
import { approveMany, createGapRecord, checklistDone, decide, ellaAnswer, ellaPrompt, isOpen, knowledge, missingCore, missingPublished, releaseReady, recordQA, publishRecord, withdrawRecord, publishedRecords, savedChoices, SCREENS, keepNote, keptNotes, ownPick } from '../lib/ella/ella.js'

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
    .filter((x) => owned.has(x.package_id))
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
  photos: preview || current.photos === true,
  dictation: preview || (current.dictation ?? current.voice) === true,
  playback: preview || (current.playback ?? current.voice) === true,
})
const state = async () => (await getSetting('ella')) || {}

router.get('/status', requireUser, route(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const current = await state()
  const open = isOpen(current)
  if (!open && !(req.user.isAdmin && req.query.preview)) return res.json({ open: false, rooms: [] })
  res.json({ open, ...gates(current, !!(req.user.isAdmin && req.query.preview)), rooms: (req.user.isAdmin && req.query.preview ? [{...TEST_ROOM,kids:TEST_ROOM.children}] : await ownRooms(req.user)).map(publicRoom) })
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
  const rooms = preview ? [{...TEST_ROOM,kids:TEST_ROOM.children}] : await ownRooms(req.user)
  if (!rooms.length && !preview) throw new HttpError(403, 'ההתייעצות עם אלה זמינה לאחר רכישת חבילת עיצוב')
  const asked = String(req.body?.roomId || '')
  const room = asked ? rooms.find((x) => x.id === asked) : rooms.length === 1 ? rooms[0] : null
  if (asked && !room) throw new HttpError(403, 'החדר לא נמצא בחשבון שלכם')
  if (!room && rooms.length > 1 && !preview) throw new HttpError(400, 'נא לבחור על איזה חדר מדברים')
  const photo = req.body?.photo ? await roomPhoto(req.body.photo, gates(current, preview).photos) : null
  const workspace = room && !preview ? unwrap(await getAdmin().from('room_workspace').select('kind, payload').eq('user_id', req.user.id).eq('room_key', room.id).in('kind', ['basket', 'mix', 'checklist', 'notes'])) : []
  const live = room ? { kids: room.kids, choices: savedChoices(room, workspace || []), done: checklistDone(room, workspace || []), kept: keptNotes(workspace || []) } : {}
  if(room && !preview) {
    const snapshot=room.package_snapshot || {}
    const groups=mixGroups(snapshot.shoppingCategories,snapshot.frozenRoomDetails)
    const mix=readRoom((workspace||[]).find(x=>x.kind==='mix')?.payload?.[room.package_id])
    live.manifest=buildManifest({packageId:room.package_id,name:snapshot.name,categories:snapshot.shoppingCategories,details:snapshot.frozenRoomDetails,groups,choices:cleanChoices(mix.choices,groups)})
    live.choiceRevision=mix.revision
  }
  if (Object.hasOwn(SCREENS, String(req.body?.screen))) live.screen = SCREENS[req.body.screen]
  const [texts, features, price] = await Promise.all([siteTexts(), liveFeatures(), publicPrice()])
  const { corners } = features
  const contents = messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] }))
  // The photo goes with this one question only; it is not stored anywhere.
  if (photo) contents.at(-1).parts.push({ inlineData: photo })
  const { json } = await generateWithFallback(
    'advice',
    {
      systemInstruction: { parts: [{ text: ellaPrompt({ price, state: current, item: room, live, preview, texts, can: { ...features, ...gates(current, preview) } }) }] },
      contents,
      generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
    },
    { privateContext:true, timeoutMs: 45000, timeoutMessage: FAILED, errorMessage: FAILED },
  )
  const raw=(json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('')
  const answer = ellaAnswer(raw, room, { roomId: room?.roomId, corners })
  if (!answer.reply) throw new HttpError(502, FAILED)
  if(!preview && current.improvement === true) {
    try {
      const parsed=JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g,''))
      const gap=normalizeGap(parsed.gap,publishedRecords(current).map(x=>x.id),{usedIds:Array.isArray(parsed.sources)?parsed.sources:[]})
      const publications=publishedRecords(current),version=versionKey(publications)
      await mutateSetting('ella_improvement',s=>observe(s,{event:req.body.eventId,version,publications,gap,fallback:parsed.fallback}))
    } catch { /* no customer content or error payload is logged */ }
  }
  res.json(answer)
}))

/** Keeps one recommendation in the room's notes. Only on the customer's own click, and only something that is really in this room's package. */
router.post('/keep', requireUser, route(async (req, res) => {
  const current = await state()
  const room = isOpen(current) ? (await ownRooms(req.user)).find((x) => x.id === String(req.body?.roomId || '')) : null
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

const canApprove = user => user?.isAdmin && user.authEmail === 'studio@petite-dreams.com'
const hagar = req => { if(!canApprove(req.user))throw new HttpError(403,'רק הגר רשאית לאשר ולפרסם ידע מקצועי') }
const adminView = async (current,user) => {
  const improvement=await getSetting('ella_improvement') || {}
  return {report:report(improvement), enabled: current.enabled === true, ...gates(current, false), scenarios: SCENARIOS.length, open:isOpen(current), missing:missingCore(current),missingPublished:missingPublished(current), releaseReady:releaseReady(), canApprove:canApprove(user), improvement:current.improvement===true,records:knowledge(current),gaps:gapsView(improvement)}
}
const sendView=async(res,req,next)=>res.json(await adminView(next,req.user))
const checked = next => {if(!next)throw new HttpError(409,'הרשומה השתנתה או שחסרה ראיית אישור/בדיקה. יש לרענן.');return next}
router.get('/knowledge', requireAdmin, route(async (req,res)=>sendView(res,req,await state())))
router.post('/knowledge/approve', requireAdmin, route(async(req,res)=>{
  hagar(req)
  const seen=req.body?.seen&&typeof req.body.seen==='object'?req.body.seen:{}
  await sendView(res,req,await mutateSetting('ella',s=>approveMany(s,seen,req.user.email)))
}))
router.post('/gates',requireAdmin,route(async(req,res)=>{
  if(!releaseReady() && ['photos','dictation','playback','improvement'].some(k=>req.body?.[k]===true))throw new HttpError(409,'נדרש אישור בדיקות קבלה לפני פתיחת היכולת')
  await sendView(res,req,await mutateSetting('ella',s=>{
    const next={...s}; for(const key of ['photos','dictation','playback','improvement'])if(typeof req.body?.[key]==='boolean')next[key]=req.body[key];return next
  }))
}))
router.get('/scenarios', requireAdmin,(_req,res)=>res.json({scenarios:SCENARIOS}))
router.post('/scenarios/:id',requireAdmin,route(async(req,res)=>{
  const scenario=SCENARIOS.find(x=>x.id===req.params.id)
  if(!scenario)throw new HttpError(404,'התרחיש לא נמצא')
  const [current,texts]=await Promise.all([state(),siteTexts()])
  const result=await answerScenario(scenario,{state:current,texts})
  if(current.improvement===true)await mutateSetting('ella_improvement',s=>syntheticResult(s,knowledge(current),scenario,result,suiteKey(SCENARIOS)))
  res.json(result)
}))
router.post('/knowledge/:id/qa',requireAdmin,route(async(req,res)=>{
  const current=await state(),record=knowledge(current).find(x=>x.id===req.params.id&&x.revision===req.body?.revision)
  if(!record)throw new HttpError(409,'הרשומה השתנתה')
  const result=await answerRecordScenario(record,{state:current,texts:await siteTexts()})
  const next=await mutateSetting('ella',s=>checked(recordQA(s,record.id,record.revision,result)))
  res.json({...await adminView(next,req.user),testReply:result.reply||'',testRecordId:record.id})
}))
router.post('/knowledge/:id/publish',requireAdmin,route(async(req,res)=>{
  hagar(req)
  const current=await state()
  const candidate=checked(publishRecord(current,req.params.id,req.body||{},req.user.email))
  const record=knowledge(candidate).find(x=>x.id===req.params.id)
  const runtime=await answerRecordScenario(record,{state:candidate,texts:await siteTexts(),preview:false})
  if(!runtime.pass||!runtime.sourceUsed)throw new HttpError(409,'בדיקת שימוש בגרסה המיועדת לפרסום לא עברה; לא פורסם ידע.')
  await sendView(res,req,await mutateSetting('ella',s=>{
    const next=checked(publishRecord(s,req.params.id,req.body||{},req.user.email))
    const stored=next.records[record.id]
    stored.published.runtimeQA={pass:true,sourceUsed:true,model:runtime.model||'',at:new Date().toISOString(),revision:record.revision}
    return next
  }))
}))
router.post('/knowledge/:id/withdraw',requireAdmin,route(async(req,res)=>{
  if(req.body?.rollback===true)hagar(req)
  await sendView(res,req,await mutateSetting('ella',s=>checked(withdrawRecord(s,req.params.id,req.body?.revision,req.body?.rollback===true))))
}))
router.post('/gaps/:id/suggest',requireAdmin,route(async(req,res)=>{
  hagar(req)
  const gap=gapsView(await getSetting('ella_improvement')).find(x=>x.gap_id===req.params.id)
  const current=await state()
  const record=knowledge(current).find(x=>x.id===gap?.linkedRecord)
  if(!gap||!record||!['design','safety'].includes(gap.category))throw new HttpError(400,'יש לקשר רשומת ידע מקצועית')
  if(record.revision!==req.body?.revision)throw new HttpError(409,'הרשומה השתנתה')
  const {json}=await generateWithFallback('advice',{
    systemInstruction:{parts:[{text:'נסחי טיוטת ידע מקצועי לבדיקה אנושית בלבד על בסיס שאלה סינתטית והמידע המאושר. אין להמציא מקור, הוראת בטיחות, מידות, נתון מוצר, מדיניות או עובדה. אם חסר מקור, צייני מה צריך לאמת בטיוטה. JSON בלבד {text:string,never:string,example:string}.'}]},
    contents:[{role:'user',parts:[{text:JSON.stringify({question:gap.sanitized_question,approved:publishedRecords(current).filter(x=>x.id===record.id).map(x=>({text:x.text,never:x.never,example:x.example}))})}]}],
    generationConfig:{temperature:0.2,responseMimeType:'application/json'}
  },{timeoutMs:45000,privateContext:true})
  let draft
  try{draft=JSON.parse((json?.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join(''))}catch{}
  if(!draft||!['text','never','example'].every(k=>typeof draft[k]==='string'&&draft[k].trim()))throw new HttpError(502,'לא התקבלה טיוטת ניסיון תקינה')
  res.json({id:record.id,revision:record.revision,draft:{text:draft.text.slice(0,12000),never:draft.never.slice(0,2000),example:draft.example.slice(0,2000)}})
}))
router.post('/gaps/:id/draft',requireAdmin,route(async(req,res)=>{
  hagar(req)
  const gap=gapsView(await getSetting('ella_improvement')).find(x=>x.gap_id===req.params.id)
  const next=await mutateSetting('ella',s=>checked(createGapRecord(s,gap)))
  const id='GAP-'+gap.topic_key.toUpperCase().replace(/_/g,'-')
  await mutateSetting('ella_improvement',s=>checked(updateGap(s,gap.gap_id,{status:'draft_new_or_update',linkedRecord:id},knowledge(next))))
  await sendView(res,req,next)
}))
router.post('/gaps/:id',requireAdmin,route(async(req,res)=>{
  const current=await state()
  if(['resolved','dismissed'].includes(req.body?.status))hagar(req)
  await mutateSetting('ella_improvement',s=>checked(updateGap(s,req.params.id,req.body||{},knowledge(current))))
  await sendView(res,req,current)
}))
router.post('/knowledge/:id',requireAdmin,route(async(req,res)=>{
  if(req.body?.status==='approved')hagar(req)
  if(typeof req.body?.revision!=='string')throw new HttpError(409,'חסרה גרסת רשומה')
  await sendView(res,req,await mutateSetting('ella',s=>checked(decide(s,req.params.id,req.body||{},req.user.email))))
}))
router.post('/enabled',requireAdmin,route(async(req,res)=>{
  const enabled=req.body?.enabled===true
  if(enabled)hagar(req)
  await sendView(res,req,await mutateSetting('ella',s=>{
    if(enabled&&(!releaseReady()||missingPublished(s).length))throw new HttpError(409,'נדרש פרסום ידע מאושר ובדיקות קבלה לפני פתיחה')
    return {...s,enabled}
  }))
}))
export default router
