import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { Router } from 'express'
import { requireUser } from '../lib/auth.js'
import { getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { HttpError, requireString, route } from '../lib/http.js'
import { isAllowedOrigin } from '../lib/origins.js'
import { ageToday, kidsOf } from '../lib/family.js'
import { fetchPackageImage, normalizeImage, parseImageDataUrl, resolvePackageImageUrl } from '../lib/roomVisualizer.js'
import { renderRoom } from '../lib/yourRoomRender.js'
import { PROMPT_VERSION } from '../lib/yourRoomPrompt.js'
import { buildManifest, changedGroups, cleanChoices, cleanProfile, JOB_MS, manifestHash, missing, preflight, mixGroups, pickedNames, readRoom, roomHash, SAMPLES } from '../lib/yourRoom.js'
import { getSetting, mutateSetting } from '../lib/settings.js'
import { addGap, normalizeGap } from '../lib/ella/improvement.js'
import { packageSnapshots } from './checkout.js'

/**
 * Mix & Match + Your Room (V9.3). The choices, the room's details, the photo and the visualizations of one purchase.
 * Saved in room_workspace (kind "mix"), the same row the shopping list, the budget, My Room Story and Ella read.
 * Every request is checked against the account's own purchase; every change says which revision it was made on.
 */
const router = Router()
const BUCKET = 'room-visualizations'
const SIGNED_SECONDS = 60 * 60 * 6
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i
const CONFLICT = 'הבחירות עודכנו בינתיים במכשיר אחר. הצגנו את המצב העדכני, אפשר לבחור שוב.'

/** The purchase this room belongs to, or a refusal. The products and shades are the ones that were bought. */
export async function openRoom(req) {
  const source = req.method === 'GET' ? req.query : req.body || {}
  const roomKey = requireString(source.roomKey, 'roomKey', { max: 200 })
  const packageId = requireString(source.packageId, 'packageId', { max: 200 })
  const db = getAdmin()
  const user = req.user
  const profile = unwrap(await db.from('petite_profiles').select('purchased_packages, children').eq('id', user.id).maybeSingle())
  const records = Array.isArray(profile?.children) ? profile.children : []
  let order = null
  if (UUID.test(roomKey)) order = unwrap(await db.from('order_items').select('id, package_id, package_name, age_group, children, wall_design_option, package_snapshot, created_at').eq('id', roomKey).eq('user_id', user.id).is('archived_at',null).maybeSingle())
  const record = order ? records.find((c) => c.orderItemId === order.id) : records.find((c) => c.packageId === packageId && (c.roomId || `${c.name}|${c.packageId}|${c.purchaseDate}`) === roomKey)
  const owned = (profile?.purchased_packages || []).includes(packageId) && (order ? order.package_id === packageId : !UUID.test(roomKey) && Boolean(record) && !record.archivedAt)
  if (!owned) throw new HttpError(403, 'החדר לא נמצא בחשבון שלכם')

  const snapshot = order?.package_snapshot || null
  const wallDesignOption = record?.wallDesignOption || order?.wall_design_option || 'paint'
  let live = null
  if (!snapshot?.frozenAt) [live] = await packageSnapshots([{ packageId, wallDesignOption, packageSnapshot: { id: packageId, shoppingCategories: [] } }])
  const details = (snapshot?.frozenAt ? snapshot.frozenRoomDetails : live?.frozenRoomDetails) || {}
  const categories = snapshot?.shoppingCategories || live?.shoppingCategories || []
  const knownAge=(k,at)=>k?.birthDate || (k?.age!==null&&k?.age!==undefined&&k?.age!=='') ? ageToday(k,at):null
  const people = record ? kidsOf(record).map((k) => knownAge(k, record.purchaseDate)) : (order?.children || []).map((c) => knownAge(c, order.created_at))
  const ages = people.map(a=>Number.isFinite(a)?a:null)
  return { db, user, roomKey, packageId, details, categories, ages, ageGroup:order?.age_group||record?.ageGroup||'', heroImage:snapshot?.heroImage||live?.heroImage||'', name: snapshot?.name || live?.name || '', groups: mixGroups(categories, details), where: { user_id: user.id, room_key: roomKey, kind: 'mix' } }
}

const readRow = async (ctx) => unwrap(await ctx.db.from('room_workspace').select('payload, updated_at').match(ctx.where).maybeSingle())
const roomOf = (ctx, row) => readRoom(row?.payload?.[ctx.packageId])

/**
 * One safe write: only if nobody wrote since it was read. `expected` is the revision the customer was looking at.
 * `change` returns the next room, or null to leave everything as it is.
 */
async function save(ctx, change, expected) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await readRow(ctx)
    const room = roomOf(ctx, row)
    if (expected !== undefined && expected !== room.revision) throw new HttpError(409, CONFLICT, { conflict: true, state: await view(ctx, room) })
    const next = change(room)
    if (!next) return room
    // `saved` is the name the shopping list, the budget and My Room Story already read.
    const entry = { ...next, saved: next.choices, picked: pickedNames(ctx.groups, next.choices) }
    const value = { payload: { ...(row?.payload || {}), [ctx.packageId]: entry }, updated_at: new Date().toISOString() }
    if (!row) {
      const { error } = await ctx.db.from('room_workspace').insert({ ...ctx.where, ...value })
      if (!error) return entry
      if (error.code !== '23505') throw error
    } else if (unwrap(await ctx.db.from('room_workspace').update(value).match(ctx.where).eq('updated_at', row.updated_at).select('room_key'))?.length) return entry
  }
  throw new HttpError(409, CONFLICT, { conflict: true })
}
const revisionOf = (req) => {
  const value = req.body?.revision
  if (!Number.isInteger(value) || value < 0) throw new HttpError(400, 'Missing revision')
  return value
}

const signed = async (ctx, path) => {
  if (!path) return ''
  const { data, error } = await ctx.db.storage.from(BUCKET).createSignedUrl(path, SIGNED_SECONDS)
  if (error) { console.error('your-room: sign failed', error.message); return '' }
  return data.signedUrl
}
export const manifestOf = (ctx, choices) => ({...buildManifest({ packageId: ctx.packageId, name: ctx.name, categories: ctx.categories, details: ctx.details, groups: ctx.groups, choices }),ageGroup:ctx.ageGroup})
const hashes = (ctx, room) => ({ room: roomHash(room, ctx.ages), manifest: manifestHash(manifestOf(ctx, room.choices)) })
const running = (job) => job?.status === 'running' && Date.now() - Date.parse(job.at) < JOB_MS

/** What the customer's screen needs; storage paths stay here. */
async function view(ctx, room) {
  const now = hashes(ctx, room)
  const [photoUrl, resultUrl, approvedUrl] = await Promise.all([signed(ctx, room.photo?.path), signed(ctx, room.result?.path), signed(ctx, room.approved?.path)])
  // current: made from exactly these choices and this room. sameRoom: only the choices changed since.
  const picture = (x, url) => (x ? { id: x.id, url, choices: x.choices || {}, sample: x.sample || '', at: x.at, current: x.room === now.room && x.manifest === now.manifest && x.prompt===PROMPT_VERSION && x.qa===true, sameRoom: x.room === now.room, assessment:x.assessment || 'APPROX_VISUAL_ONLY' } : null)
  return {
    revision: room.revision,
    choices: room.choices,
    picked: room.picked || [],
    profile: room.profile,
    photo: room.photo ? { source: room.photo.source, sample: room.photo.sample || '', url: photoUrl, width: room.photo.width || 0, height: room.photo.height || 0 } : null,
    missing: preflight(room,ctx.ages).status==='NEEDS_INPUT'||preflight(room,ctx.ages).status==='UNSUPPORTED'?preflight(room,ctx.ages).message:missing(room),
    assessment:preflight(room,ctx.ages),
    renderAvailable:process.env.YOUR_ROOM_RELEASE_REVISION===PROMPT_VERSION,
    job: running(room.job) ? { status: 'running' } : room.job ? { status: 'failed', message: room.job.message || 'ההדמיה לא הושלמה. התמונה והבחירות נשמרו, אפשר לנסות שוב.' } : null,
    result: picture(room.result, resultUrl),
    approved: picture(room.approved, approvedUrl),
  }
}
const send = (res, body) => res.set('Cache-Control', 'private, no-store').json(body)

router.get('/', requireUser, route(async (req, res) => {
  const ctx = await openRoom(req)
  send(res, await view(ctx, roomOf(ctx, await readRow(ctx))))
}))

/** The choices and / or the room's details. Saved at once; there is no separate "save" for the customer. */
router.post('/', requireUser, route(async (req, res) => {
  const ctx = await openRoom(req)
  const choices = req.body?.choices === undefined ? null : cleanChoices(req.body.choices, ctx.groups)
  const profile = req.body?.profile === undefined ? null : cleanProfile(req.body.profile, ctx.ages.length)
  if (!choices && !profile) throw new HttpError(400, 'Nothing to save')
  const room = await save(ctx, (x) => ({ ...x, revision: x.revision + 1, ...(choices ? { choices } : {}), ...(profile ? { profile } : {}), job: running(x.job) ? x.job : null }), revisionOf(req))
  send(res, await view(ctx, room))
}))

/** The photo of the room (re-encoded here: location and other hidden data are dropped), a sample room, or none. */
router.post('/photo', requireUser, route(async (req, res) => {
  const ctx = await openRoom(req)
  const revision = revisionOf(req)
  const sample = req.body?.sample === undefined ? '' : String(req.body.sample)
  if (sample && !SAMPLES.includes(sample)) throw new HttpError(400, 'חדר הדוגמה לא נמצא')
  let photo = null
  if (sample) photo = { source: 'sample', sample, at: new Date().toISOString() }
  else if (req.body?.image) {
    const raw = parseImageDataUrl(req.body.image)
    const image = Buffer.from((await normalizeImage(Buffer.from(raw.data, 'base64'), 'תמונת החדר', 1600)).data, 'base64')
    const { width, height } = await sharp(image).metadata()
    const path = `${ctx.user.id}/rooms/${randomUUID()}.jpg`
    const { error } = await ctx.db.storage.from(BUCKET).upload(path, image, { contentType: 'image/jpeg', upsert: false })
    if (error) throw error
    photo = { source: 'personal', path, width, height, at: new Date().toISOString() }
  }
  let old = null
  try {
    const room = await save(ctx, (x) => { old = x.photo; return { ...x, profile: {...x.profile, geometry: undefined}, revision: x.revision + 1, photo, job: running(x.job) ? x.job : null } }, revision)
    // The photo that was replaced or removed is really deleted. A failure here never hides the new state.
    if (old?.path) await ctx.db.storage.from(BUCKET).remove([old.path]).catch((err) => console.error('your-room: replaced photo cleanup failed'))
    send(res, await view(ctx, room))
  } catch (err) {
    if (photo?.path) await ctx.db.storage.from(BUCKET).remove([photo.path]).catch(() => {})
    throw err
  }
}))

const download = async (ctx, path) => {
  const { data, error } = await ctx.db.storage.from(BUCKET).download(path)
  if (error) throw error
  return Buffer.from(await data.arrayBuffer())
}
const dailyLimit = () => {
  const n = Number.parseInt(process.env.VISUALIZE_DAILY_LIMIT || '', 10)
  return (Number.isInteger(n) && n > 0 ? n : 30) * 2
}

/**
 * Creates the visualization of what is saved now. The same room and choices never create a second picture: a double
 * click joins the running one, and a finished one is returned as it is. The earlier picture stays until this succeeds.
 */
router.post('/render', requireUser, route(async (req, res) => {
  const ctx = await openRoom(req)
  if(process.env.YOUR_ROOM_RELEASE_REVISION!==PROMPT_VERSION)throw new HttpError(503,'ההדמיות ממתינות לבדיקות קבלה לפני פתיחת הגרסה החדשה')
  if (!process.env.GEMINI_API_KEY) throw new HttpError(503, 'שירות ההדמיה עדיין לא הוגדר')
  const jobId = randomUUID()
  let now
  let changed
  let previousPath = ''
  const claimed = await save(ctx, (x) => {
    const assessment=preflight(x,ctx.ages)
    if(['NEEDS_INPUT','UNSUPPORTED'].includes(assessment.status))throw new HttpError(400,assessment.message)
    now = hashes(ctx, x)
    if (x.result?.room === now.room && x.result?.manifest === now.manifest && x.result.prompt===PROMPT_VERSION && x.result.qa===true) return null
    if (running(x.job)) {
      if (x.job.room === now.room && x.job.manifest === now.manifest) return null
      throw new HttpError(409, 'ההדמיה הקודמת עדיין בהכנה. אפשר לעדכן אותה מיד כשתסתיים.')
    }
    changed = x.result?.prompt===PROMPT_VERSION && x.result?.qa===true && x.result.manifest===manifestHash(manifestOf(ctx,x.result.choices)) ? changedGroups(x, now.room, ctx.groups) : null
    previousPath = changed?.length ? x.result.path : ''
    return { ...x, job: { id: jobId, status: 'running', at: new Date().toISOString(), ...now } }
  }, revisionOf(req))
  if (claimed.job?.id !== jobId) return send(res, await view(ctx, claimed))

  let recordId = ''
  try {
    if (!ctx.user.isAdmin) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const { count, error } = await ctx.db.from('room_visualizations').select('id', { count: 'exact', head: true }).eq('user_id', ctx.user.id).gte('created_at', since)
      if (error) throw error
      if ((count ?? 0) >= dailyLimit()) throw new HttpError(429, 'הגעתם למספר ההדמיות היומי. התמונה והבחירות נשמרו, אפשר להמשיך מחר.')
    }
    recordId = unwrap(await ctx.db.from('room_visualizations').insert({ user_id: ctx.user.id, package_id: ctx.packageId, room_key: `room:${ctx.roomKey}`.slice(0, 200), status: 'tryon_pending' }).select('id').single()).id
    const source = claimed.photo.source === 'sample' ? await readFile(new URL(`../assets/rooms/room-${claimed.photo.sample}.jpg`, import.meta.url)) : await download(ctx, claimed.photo.path)
    const origin = req.headers.origin
    const siteOrigin = origin && isAllowedOrigin(origin) ? origin : (process.env.FRONTEND_URL || 'https://petite-dreams.com').replace(/\/$/, '')
    const [photo, hero, previous] = await Promise.all([
      normalizeImage(source, 'תמונת החדר', 1600),
      ctx.heroImage && !previousPath
        ? Promise.resolve().then(() => fetchPackageImage(resolvePackageImageUrl(ctx.heroImage, { siteOrigin, isAllowedOrigin }))).then((x) => normalizeImage(Buffer.from(x.data, 'base64'), 'תמונת החבילה', 1280)).catch((err) => { console.warn('your-room: no package reference', err?.message); return null })
        : null,
      previousPath ? download(ctx, previousPath).then((x) => normalizeImage(x, 'ההדמיה הקודמת', 1600)) : null,
    ])
    const output = await renderRoom({ manifest: manifestOf(ctx, claimed.choices), room: claimed, ages: ctx.ages, photo, hero, previous, changed: previousPath ? changed : null,assessment:preflight(claimed,ctx.ages), previousManifest:previousPath?manifestOf(ctx,claimed.result.choices):null })
    const fresh=await openRoom(req)
    const latest=roomOf(fresh,await readRow(fresh))
    if(latest.revision!==claimed.revision||latest.job?.id!==jobId||hashes(fresh,latest).manifest!==now.manifest||hashes(fresh,latest).room!==now.room)throw new HttpError(409,'הבחירות השתנו במהלך ההדמיה. ההדמיה הקודמת נשמרה.')
    const extension = output.mimeType === 'image/jpeg' ? 'jpg' : output.mimeType === 'image/webp' ? 'webp' : 'png'
    const path = `${ctx.user.id}/mix/${recordId}.${extension}`
    const { error } = await ctx.db.storage.from(BUCKET).upload(path, output.buffer, { contentType: output.mimeType, upsert: true })
    if (error) throw error
    unwrap(await ctx.db.from('room_visualizations').update({ status: 'tryon', image_path: path, model: output.model }).eq('id', recordId))
    const result = { id: recordId, path, at: new Date().toISOString(), choices: claimed.choices, sample: claimed.photo.sample || '', ...now, prompt: PROMPT_VERSION, model: output.model, edit: output.edit, qa:output.qa===true, assessment:preflight(claimed,ctx.ages).status }
    if(!result.qa)throw new HttpError(502,'ההדמיה לא עברה בקרת איכות')
    send(res, await view(ctx, await save(ctx, (x) => {if(x.job?.id!==jobId||x.revision!==claimed.revision||hashes(ctx,x).room!==now.room||hashes(ctx,x).manifest!==now.manifest)throw new HttpError(409,'הבחירות השתנו במהלך ההדמיה. ההדמיה הקודמת נשמרה.');return {...x,job:null,result}},claimed.revision)))
  } catch (err) {
    const message = err instanceof HttpError ? err.message : 'לא הצלחנו ליצור את ההדמיה. התמונה והבחירות שלכם נשמרו, אפשר לנסות שוב.'
    await save(ctx, (x) => (x.job?.id === jobId ? { ...x, job: { status: 'failed', at: x.job.at, message } } : null)).catch((e) => console.error('your-room: job state', e?.message))
    if(recordId && (err?.details?.rejected===true || !(err instanceof HttpError))) {
      try {if((await getSetting('ella'))?.improvement===true)await mutateSetting('ella_improvement',s=>addGap(s,normalizeGap({topic_key:'render_quality',reason_code:'RENDER_QA_FAILURE'},[],{operational:true})))} catch {/* no raw logs */}
    }
    if (recordId) await ctx.db.from('room_visualizations').update({ status: 'failed', error: err instanceof HttpError ? 'RENDER_REJECTED_OR_BLOCKED' : 'RENDER_FAILED' }).eq('id', recordId)
    if (err instanceof HttpError) throw err
    console.error('your-room: render failed')
    throw new HttpError(502, message)
  }
}))

/** The family's own click: keeps this exact picture, with the choices it shows, in My Room Story. Never by itself. */
router.post('/approve', requireUser, route(async (req, res) => {
  const ctx = await openRoom(req)
  const id = requireString(req.body?.resultId, 'resultId', { max: 64 })
  const room = await save(ctx, (x) => {
    if (x.approved?.id === id) return null
    if (x.result?.id !== id) throw new HttpError(409, 'ההדמיה הזאת כבר התחלפה. רעננו את העמוד כדי לראות את העדכנית.')
    const now = hashes(ctx, x)
    if (x.result.room !== now.room || x.result.manifest !== now.manifest || x.result.prompt!==PROMPT_VERSION || x.result.qa!==true) throw new HttpError(409, 'הבחירות השתנו מאז ההדמיה. עדכנו אותה לפני השמירה.')
    const { chosen, wall } = manifestOf(ctx, x.choices)
    const approved = { ...x.result, approvedAt: new Date().toISOString(), snapshot: { chosen, wall } }
    const earlier = [...(x.earlier || []), ...(x.approved ? [x.approved] : [])]
    return { ...x, approved, earlier }
  })
  send(res, await view(ctx, room))
}))

export default router
