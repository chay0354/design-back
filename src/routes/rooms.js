import { Router } from 'express'
import { requireUser } from '../lib/auth.js'
import { getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { HttpError, requireString, route } from '../lib/http.js'
import { isAllowedOrigin } from '../lib/origins.js'
import {
  collectProductImages,
  copiedPackageRoom,
  fetchPackageImage,
  fetchProductImage,
  generateMixMatch,
  MAX_MIX_MATCH_PRODUCTS,
  generateRoomVisualization,
  normalizeImage,
  parseImageDataUrl,
  resolvePackageImageUrl,
} from '../lib/roomVisualizer.js'

import { getSetting } from '../lib/settings.js'
import { applyComposition, applyProfileRemoval, applyRoomRemoval } from '../lib/family.js'
import { createProductReport } from '../lib/productReports.js'
import { guidesFor, guideAsset } from '../lib/guideAccess.js'
const router = Router()

// Guides: personal area only, entitlement checked on the server (no public copy of the content).
router.get('/guide-asset/:guide/:file', requireUser, route(async (req, res) => {
  const asset = await guideAsset(req.user, req.params.guide, req.params.file)
  if (!asset) throw new HttpError(404, 'Not found')
  if (asset.forbidden) throw new HttpError(403, 'המדריך זמין לאחר רכישת חבילת עיצוב')
  res.setHeader('Cache-Control', 'private, max-age=3600')
  res.type('image/webp').send(asset.body)
}))
router.get('/guides', requireUser, route(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store')
  res.json(await guidesFor(req.user))
}))

// Shopping list: "לא הצלחנו לאתר קישור חלופי" → one report to the studio per customer and item (V5 §02).
router.post('/product-report', requireUser, route(async (req, res) => {
  const result = await createProductReport(req.user, req.body)
  if (result.error) throw new HttpError(400, 'Missing product details')
  res.json({ ok: true, duplicate: result.duplicate === true })
}))

router.get('/magazine/subscription',requireUser,route(async(req,res)=>{const row=unwrap(await getAdmin().from('magazine_subscriptions').select('subscribed').eq('user_id',req.user.id).maybeSingle());res.json({subscribed:row?.subscribed===true})}))
router.put('/magazine/subscription',requireUser,route(async(req,res)=>{if(typeof req.body?.subscribed!=='boolean')throw new HttpError(400,'Invalid subscription');const db=getAdmin();if(req.body.subscribed&&!req.user.isAdmin){const profile=unwrap(await db.from('petite_profiles').select('purchased_packages').eq('id',req.user.id).maybeSingle());if(!profile?.purchased_packages?.length)throw new HttpError(403,'Members only')}unwrap(await db.from('magazine_subscriptions').upsert({user_id:req.user.id,subscribed:req.body.subscribed,updated_at:new Date().toISOString()},{onConflict:'user_id'}));res.json({subscribed:req.body.subscribed})}))
router.get('/magazine/unsubscribe',route(async(req,res)=>{const token=String(req.query.token||'');if(!/^[0-9a-f-]{36}$/i.test(token))throw new HttpError(400,'Invalid token');res.type('html').send('<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><title>Petite Dreams</title><form method="post" action="?token='+token+'"><button type="submit">אישור הסרה מהניוזלטר</button></form></html>')}))
router.post('/magazine/unsubscribe',route(async(req,res)=>{const token=String(req.query.token||'');if(!/^[0-9a-f-]{36}$/i.test(token))throw new HttpError(400,'Invalid token');unwrap(await getAdmin().from('magazine_subscriptions').update({subscribed:false,updated_at:new Date().toISOString()}).eq('unsubscribe_token',token));res.type('html').send('<html lang="he" dir="rtl"><meta charset="utf-8">ההסרה מהניוזלטר בוצעה.</html>')}))

router.get('/magazine', requireUser, route(async (req,res)=>{
  const db=getAdmin()
  const profile=unwrap(await db.from('petite_profiles').select('children,purchased_packages').eq('id',req.user.id).maybeSingle())
  if(!req.user.isAdmin&&!profile?.purchased_packages?.length) throw new HttpError(403,'Members only')
  const ages=(profile?.children||[]).flatMap(c=>c.roomChildren?.length?c.roomChildren.map(k=>k.age):[c.age]).filter(Number.isFinite)
  const articles=(await getSetting('magazine_articles'))||[]
  const now=Date.now()
  const published=articles.filter(a=>a.status!=='draft'&&a.publishAt&&new Date(a.publishAt).getTime()<=now&&(a.minAge==null&&a.maxAge==null||ages.some(age=>(a.minAge==null||age>=a.minAge)&&(a.maxAge==null||age<=a.maxAge)))).sort((a,b)=>Date.parse(b.publishAt)-Date.parse(a.publishAt))
  res.json({articles:published})
}))

const VISUALIZATION_BUCKET = 'room-visualizations'
const SIGNED_URL_SECONDS = 60 * 60 * 24 * 7

function dailyVisualizationLimit() {
  const limit = Number.parseInt(process.env.VISUALIZE_DAILY_LIMIT || '', 10)
  return Number.isInteger(limit) && limit > 0 ? limit : 30
}

async function signedVisualizationUrl(db, path) {
  const { data, error } = await db.storage.from(VISUALIZATION_BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS)
  if (error) throw error
  return data.signedUrl
}

/**
 * Dresses the purchased package onto a photo of the buyer's own room (Gemini image model).
 * Body: { packageId, packageImageUrl, roomKey?, image: data:image/jpeg;base64,... }
 */
router.post(
  '/visualize',
  requireUser,
  route(async (req, res) => {
    const db = getAdmin()
    const user = req.user
    const packageId = requireString(req.body?.packageId, 'packageId', { max: 120 })
    const roomKey = requireString(req.body?.roomKey, 'roomKey', { max: 120, optional: true })
    const roomImage = parseImageDataUrl(req.body?.image)

    if (!user.isAdmin) {
      const purchases = unwrap(await db.from('order_items').select('id').eq('user_id', user.id).limit(1))
      if (purchases.length === 0) throw new HttpError(403, 'ההדמיה זמינה לאחר רכישת חבילת עיצוב')

      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const { count, error } = await db
        .from('room_visualizations')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .neq('status', 'failed')
        .gte('created_at', since)
      if (error) throw error
      if ((count ?? 0) >= dailyVisualizationLimit()) {
        throw new HttpError(429, 'הגעתם למספר ההדמיות היומי. אפשר לנסות שוב מחר')
      }
    }

    const origin = req.headers.origin
    const siteOrigin =
      origin && isAllowedOrigin(origin) ? origin : (process.env.FRONTEND_URL || 'https://petite-dreams.com').replace(/\/$/, '')
    const packageImageUrl = resolvePackageImageUrl(req.body?.packageImageUrl, { siteOrigin, isAllowedOrigin })

    const record = unwrap(
      await db
        .from('room_visualizations')
        .insert({ user_id: user.id, package_id: packageId, room_key: roomKey })
        .select('id')
        .single(),
    )

    try {
      const packageImage = await fetchPackageImage(packageImageUrl)
      const started = Date.now()
      let result = await generateRoomVisualization({ packageImage, roomImage, timeoutMs: 50000 })
      let verdict = await copiedPackageRoom({ output: result, packageImage, roomImage }).catch((err) => {
        console.error('visualization compare failed', err?.message)
        return { copied: false }
      })
      if (verdict.copied) {
        console.warn('visualization copied the package room', verdict)
        const retryBudget = 105000 - (Date.now() - started)
        if (retryBudget > 20000) {
          result = await generateRoomVisualization({
            packageImage,
            roomImage,
            retry: true,
            timeoutMs: Math.min(50000, retryBudget),
          })
          verdict = await copiedPackageRoom({ output: result, packageImage, roomImage }).catch(() => ({ copied: false }))
        }
      }
      if (verdict.copied) {
        throw new HttpError(502, 'ההדמיה חזרה על תמונת החבילה במקום החדר. נסו שוב')
      }
      const extension = result.mimeType === 'image/jpeg' ? 'jpg' : result.mimeType === 'image/webp' ? 'webp' : 'png'
      const path = `${user.id}/${record.id}.${extension}`
      const { error: uploadError } = await db.storage
        .from(VISUALIZATION_BUCKET)
        .upload(path, result.buffer, { contentType: result.mimeType, upsert: true })
      if (uploadError) throw uploadError

      unwrap(
        await db
          .from('room_visualizations')
          .update({ status: 'done', image_path: path, model: result.model })
          .eq('id', record.id),
      )
      res.json({ id: record.id, imageUrl: await signedVisualizationUrl(db, path) })
    } catch (err) {
      await db
        .from('room_visualizations')
        .update({ status: 'failed', error: String(err?.message || err).slice(0, 500) })
        .eq('id', record.id)
      throw err
    }
  }),
)

let packageImagesCache = { at: 0, urls: new Set() }

/** Every product image URL in the published packages (cached for 5 minutes). */
async function publishedProductImages(db) {
  if (Date.now() - packageImagesCache.at < 5 * 60 * 1000) return packageImagesCache.urls
  const rows = unwrap(await db.from('app_packages').select('data'))
  packageImagesCache = { at: Date.now(), urls: collectProductImages(rows.map((r) => r.data)) }
  return packageImagesCache.urls
}

/**
 * Mix & match: the client uploads the original photo of the room and picks products from the
 * shopping list; the AI dresses exactly those products onto the original room.
 * Body: { packageId, image: data:image/jpeg;base64,..., products: [{ imageUrl, name? }] }
 */
router.post(
  '/mix-match',
  requireUser,
  route(async (req, res) => {
    const db = getAdmin()
    const user = req.user
    const packageId = requireString(req.body?.packageId, 'packageId', { max: 120 })
    const photo = parseImageDataUrl(req.body?.image)
    const raw = Array.isArray(req.body?.products) ? req.body.products : []
    const products = []
    for (const item of raw) {
      const imageUrl = String(item?.imageUrl || '').trim()
      if (!imageUrl || products.some((p) => p.imageUrl === imageUrl)) continue
      products.push({ imageUrl: imageUrl.slice(0, 2000), name: String(item?.name || '').slice(0, 200) })
    }
    const rawWall = req.body?.wallColor
    const wallColor = rawWall && /^#[0-9a-f]{6}$/i.test(String(rawWall.hex || '')) ? { name: String(rawWall.name || '').slice(0, 60), hex: String(rawWall.hex) } : undefined
    const layoutNote = typeof req.body?.layoutNote === 'string' ? req.body.layoutNote.trim().slice(0, 400) : ''
    if (products.length === 0 && !wallColor) throw new HttpError(400, 'בחרו לפחות מוצר אחד')
    if (products.length > MAX_MIX_MATCH_PRODUCTS) throw new HttpError(400, `אפשר לבחור עד ${MAX_MIX_MATCH_PRODUCTS} מוצרים בכל פעם`)

    if (!user.isAdmin) {
      const purchases = unwrap(await db.from('order_items').select('package_snapshot').eq('user_id', user.id))
      if (purchases.length === 0) throw new HttpError(403, 'ההדמיה זמינה לאחר רכישת חבילת עיצוב')
      // Only product photos that are part of a package (or of this buyer's orders) are fetched.
      const published = await publishedProductImages(db)
      const own = collectProductImages(purchases.map((o) => o.package_snapshot))
      if (products.some((p) => !published.has(p.imageUrl) && !own.has(p.imageUrl))) {
        throw new HttpError(400, 'אחד המוצרים לא נמצא בחבילה')
      }
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const { count, error } = await db
        .from('room_visualizations')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .neq('status', 'failed')
        .gte('created_at', since)
      if (error) throw error
      if ((count ?? 0) >= dailyVisualizationLimit() * 2) {
        throw new HttpError(429, 'הגעתם למספר ההדמיות היומי. אפשר לנסות שוב מחר')
      }
    }

    const record = unwrap(
      await db
        .from('room_visualizations')
        .insert({ user_id: user.id, package_id: packageId, room_key: `mix:${products.length}`, status: 'tryon_pending' })
        .select('id')
        .single(),
    )
    try {
      const [roomImage, ...images] = await Promise.all([
        normalizeImage(Buffer.from(photo.data, 'base64'), 'תמונת החדר', 1600),
        ...products.map((p) => fetchProductImage(p.imageUrl)),
      ])
      const withImages = products.map((p, i) => ({ name: p.name, image: images[i] }))
      const started = Date.now()
      let result
      try {
        result = await generateMixMatch({ roomImage, products: withImages, wallColor, layoutNote, timeoutMs: 75000 })
      } catch (err) {
        // One more try when the model answered without an image and there is still time.
        if (!(err instanceof HttpError) || err.status !== 502 || Date.now() - started > 45000) throw err
        console.warn('mix&match retry', err.message)
        result = await generateMixMatch({ roomImage, products: withImages, wallColor, layoutNote, timeoutMs: 100000 - (Date.now() - started) })
      }
      const extension = result.mimeType === 'image/jpeg' ? 'jpg' : result.mimeType === 'image/webp' ? 'webp' : 'png'
      const path = `${user.id}/mix/${record.id}.${extension}`
      const { error: uploadError } = await db.storage
        .from(VISUALIZATION_BUCKET)
        .upload(path, result.buffer, { contentType: result.mimeType, upsert: true })
      if (uploadError) throw uploadError
      unwrap(
        await db
          .from('room_visualizations')
          .update({ status: 'tryon', image_path: path, model: result.model })
          .eq('id', record.id),
      )
      res.json({ id: record.id, imageUrl: await signedVisualizationUrl(db, path) })
    } catch (err) {
      await db
        .from('room_visualizations')
        .update({ status: 'failed', error: String(err?.message || err).slice(0, 500) })
        .eq('id', record.id)
      throw err
    }
  }),
)

/** A saved visualization of this account, signed again (Mix & Match keeps the id, not the expiring URL). */
router.get(
  '/visualization/:id',
  requireUser,
  route(async (req, res) => {
    const db = getAdmin()
    const id = requireString(req.params.id, 'id', { max: 64 })
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, 'ההדמיה לא נמצאה')
    const { data, error } = await db.from('room_visualizations').select('image_path,user_id').eq('id', id).maybeSingle()
    if (error) throw error
    if (!data?.image_path || data.user_id !== req.user.id) throw new HttpError(404, 'ההדמיה לא נמצאה')
    res.set('Cache-Control', 'no-store').json({ imageUrl: await signedVisualizationUrl(db, data.image_path) })
  }),
)

/** Latest finished visualization for this package (and room, when given). */
router.get(
  '/visualizations/latest',
  requireUser,
  route(async (req, res) => {
    const db = getAdmin()
    const packageId = requireString(req.query.packageId, 'packageId', { max: 120 })
    const roomKey = requireString(req.query.roomKey, 'roomKey', { max: 120, optional: true })
    const since = requireString(req.query.since, 'since', { max: 40, optional: true })
    let query = db
      .from('room_visualizations')
      .select('id, image_path, created_at')
      .eq('user_id', req.user.id)
      .eq('package_id', packageId)
      .eq('status', 'done')
      .order('created_at', { ascending: false })
      .limit(1)
    if (roomKey) query = query.eq('room_key', roomKey)
    if (since) query = query.gt('created_at', since)
    const [latest] = unwrap(await query)
    if (!latest?.image_path) {
      res.json({ visualization: null })
      return
    }
    res.json({
      visualization: {
        id: latest.id,
        createdAt: latest.created_at,
        imageUrl: await signedVisualizationUrl(db, latest.image_path),
      },
    })
  }),
)

/** Whole years between a YYYY-MM-DD birth date and today; null when the date is missing, malformed or in the future. */
export function ageFromBirthDate(value, today = new Date()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [y, m, d] = value.split('-').map(Number)
  const born = new Date(Date.UTC(y, m - 1, d))
  if (born.getUTCFullYear() !== y || born.getUTCMonth() !== m - 1 || born.getUTCDate() !== d) return null
  if (born.getTime() > today.getTime()) return null
  let age = today.getUTCFullYear() - y
  if (today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < d)) age -= 1
  return age
}

export function cleanAllocationChild(raw, index) {
  const name = String(raw?.name || '').trim()
  if (!name) throw new HttpError(400, `חסר שם לילד מספר ${index + 1}`)
  const gender = raw?.gender === 'girl' || raw?.gender === 'boy' ? raw.gender : ''
  // A birth date (required for a new child in My Family V3) wins over a typed age: the age is derived from it.
  if (raw?.birthDate) {
    const fromBirth = ageFromBirthDate(raw.birthDate)
    if (fromBirth === null || fromBirth > 18) throw new HttpError(400, `תאריך לידה לא תקין עבור ${name}`)
    return { name: name.slice(0, 80), age: fromBirth, gender, birthDate: raw.birthDate }
  }
  const age = Number.parseInt(raw?.age, 10)
  if (!Number.isInteger(age) || age < 0 || age > 18) throw new HttpError(400, `גיל לא תקין עבור ${name}`)
  return { name: name.slice(0, 80), age, gender }
}

/**
 * Updates ages / children / room grouping for the buyer's active rooms
 * before they choose a new design package.
 */
router.post(
  '/allocation',
  requireUser,
  route(async (req, res) => {
    const db = getAdmin()
    const userId = req.user.id
    const rooms = Array.isArray(req.body?.rooms) ? req.body.rooms : null
    if (!rooms || rooms.length === 0) throw new HttpError(400, 'לא התקבלה חלוקת חדרים')

    const profile = unwrap(await db.from('petite_profiles').select('children').eq('id', userId).single())
    const children = Array.isArray(profile.children) ? [...profile.children] : []
    const now = new Date().toISOString()

    for (const room of rooms) {
      const roomChildren = (Array.isArray(room.children) ? room.children : []).map(cleanAllocationChild)
      if (roomChildren.length === 0) continue

      const roomId = room.roomId ? String(room.roomId) : null
      const orderItemId = room.orderItemId ? String(room.orderItemId) : null
      let target = null
      if (roomId) target = children.find((child) => child.roomId === roomId && !child.archivedAt)
      if (!target && orderItemId) {
        target = children.find((child) => child.orderItemId === orderItemId && !child.archivedAt)
      }
      if (!target) continue

      target.roomChildren = roomChildren
      target.name = roomChildren.map((child) => child.name).join(' ו')
      target.age = roomChildren[0].age
      target.gender = roomChildren[0].gender || target.gender
      if (roomChildren[0].birthDate) target.birthDate = roomChildren[0].birthDate
    }

    unwrap(await db.from('petite_profiles').update({ children, updated_at: now }).eq('id', userId))
    res.json({ ok: true })
  }),
)

/** Reads the room records and family list, applies one My Family change and saves both together. */
async function changeFamily(userId, change) {
  const db = getAdmin()
  const profile = unwrap(await db.from('petite_profiles').select('children, family, updated_at').eq('id', userId).single())
  const now = new Date().toISOString()
  const state = {
    children: Array.isArray(profile.children) ? profile.children.map((c) => ({ ...c })) : [],
    family: Array.isArray(profile.family) ? profile.family.map((f) => ({ ...f })) : [],
  }
  const result = change(state, now)
  // Optimistic lock: if the profile changed meanwhile (another tab, a purchase), nothing is written.
  const saved = unwrap(
    await db
      .from('petite_profiles')
      .update({ children: result.children, family: result.family, updated_at: now })
      .eq('id', userId)
      .eq('updated_at', profile.updated_at)
      .select('id'),
  )
  if (!saved.length) throw new HttpError(409, 'החדרים עודכנו בינתיים. רעננו את הדף ונסו שוב.')
  if (result.archived?.length) {
    unwrap(await db.from('order_items').update({ archived_at: now }).eq('user_id', userId).in('id', result.archived).is('archived_at', null))
  }
  return { children: result.children, family: result.family }
}

/** Removes a child with no active room from active management (never deletes history). */
router.post(
  '/family/remove-profile',
  requireUser,
  route(async (req, res) => {
    const kid = cleanAllocationChild(req.body?.child, 0)
    const out = await changeFamily(req.user.id, (state, now) => applyProfileRemoval(state, kid, now))
    res.json({ ok: true, family: out.family })
  }),
)

/** My Family: the children of one room (add an existing / new child, remove an assignment). Free of charge. */
router.post(
  '/:roomId/composition',
  requireUser,
  route(async (req, res) => {
    const roomId = requireString(req.params.roomId, 'roomId', { max: 60 })
    const raw = Array.isArray(req.body?.children) ? req.body.children.slice(0, 8) : []
    const kids = raw.map(cleanAllocationChild)
    const out = await changeFamily(req.user.id, (state, now) => applyComposition(state, roomId, kids, now))
    res.json({ ok: true, children: out.children, family: out.family })
  }),
)

/** My Family: remove a room from the active rooms; its kids join another room or stay without a room. */
router.post(
  '/:roomId/remove',
  requireUser,
  route(async (req, res) => {
    const roomId = requireString(req.params.roomId, 'roomId', { max: 60 })
    const moveTo = req.body?.moveTo ? requireString(req.body.moveTo, 'moveTo', { max: 60 }) : null
    const out = await changeFamily(req.user.id, (state, now) => applyRoomRemoval(state, roomId, moveTo, now))
    res.json({ ok: true, children: out.children, family: out.family })
  }),
)

/**
 * Brings an archived package back as the room's current package.
 * The package that was current moves to the archive, so nothing is ever lost.
 */
router.post(
  '/:roomId/restore',
  requireUser,
  route(async (req, res) => {
    const db = getAdmin()
    const userId = req.user.id
    const roomId = req.params.roomId
    const orderItemId = requireString(req.body?.orderItemId, 'orderItemId', { max: 60 })

    const restored = unwrap(
      await db
        .from('order_items')
        .select('id, room_id, archived_at')
        .eq('id', orderItemId)
        .eq('user_id', userId)
        .maybeSingle(),
    )
    if (!restored || restored.room_id !== roomId) throw new HttpError(404, 'Package not found for this room')
    if (!restored.archived_at) {
      res.json({ ok: true, unchanged: true })
      return
    }

    const now = new Date().toISOString()
    unwrap(
      await db
        .from('order_items')
        .update({ archived_at: now, replaced_by_item_id: restored.id })
        .eq('room_id', roomId)
        .eq('user_id', userId)
        .is('archived_at', null),
    )
    unwrap(
      await db.from('order_items').update({ archived_at: null, replaced_by_item_id: null }).eq('id', restored.id),
    )

    const profile = unwrap(await db.from('petite_profiles').select('children').eq('id', userId).single())
    const children = (Array.isArray(profile.children) ? profile.children : []).map((child) => {
      if (child.roomId !== roomId) return child
      if (child.orderItemId === restored.id) {
        const { archivedAt: _archivedAt, ...active } = child
        return active
      }
      return child.archivedAt ? child : { ...child, archivedAt: now }
    })
    unwrap(await db.from('petite_profiles').update({ children, updated_at: now }).eq('id', userId))

    res.json({ ok: true })
  }),
)

/**
 * The customer moves the current design of a room to the archive (after confirming).
 * Nothing is deleted: the purchase, its content and the room's story stay and can be restored.
 */
router.post(
  '/:roomId/archive',
  requireUser,
  route(async (req, res) => {
    const db = getAdmin()
    const userId = req.user.id
    const roomId = req.params.roomId
    const orderItemId = requireString(req.body?.orderItemId, 'orderItemId', { max: 60 })
    const item = unwrap(
      await db.from('order_items').select('id, room_id, archived_at').eq('id', orderItemId).eq('user_id', userId).maybeSingle(),
    )
    if (!item || item.room_id !== roomId) throw new HttpError(404, 'Package not found for this room')
    if (item.archived_at) {
      res.json({ ok: true, unchanged: true })
      return
    }
    const now = new Date().toISOString()
    unwrap(await db.from('order_items').update({ archived_at: now }).eq('id', item.id).eq('user_id', userId))
    const profile = unwrap(await db.from('petite_profiles').select('children').eq('id', userId).single())
    const children = (Array.isArray(profile.children) ? profile.children : []).map((child) =>
      child.roomId === roomId && child.orderItemId === item.id && !child.archivedAt ? { ...child, archivedAt: now } : child,
    )
    unwrap(await db.from('petite_profiles').update({ children, updated_at: now }).eq('id', userId))
    res.json({ ok: true, archivedAt: now })
  }),
)

export default router
