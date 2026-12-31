import { ageFromBirthDate, settleAfterPurchase } from '../lib/family.js'
import { adjustAgeShared, resolveShoppingCategories, versionForPackageId } from '../lib/themeProducts.js'
import { displayPalette, exactPalette } from '../lib/paletteDisplay.js'
import { Router } from 'express'
import { sealPreview, openPreview, previewSecret } from '../lib/previewLock.js'
import { optionalUser, requireUser } from '../lib/auth.js'
import { getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { HttpError, requireString, route } from '../lib/http.js'
import { commissionFor, quoteOrder } from '../lib/pricing.js'
import { getRoomPrice } from '../lib/settings.js'
import { AGE_SHARED_IDS, mergeAgeShared } from '../lib/ageShared.js'
import { charge } from '../lib/payments.js'
import { randomUUID } from 'node:crypto'
import { FRIEND_DISCOUNT_PERCENT, FRIEND_ERRORS, FRIEND_REWARD_PERCENT, availableRewards, friendsSummary, holdRewards, isOwnPhone, lookupFriendCode, recordReferral, releaseRewards } from '../lib/friends.js'
import { orderConfirmationEmail, sendEmail, siteContacts } from '../lib/email.js'
import {
  COUPON_ERRORS,
  VOUCHER_ERRORS,
  chooseAttribution,
  lookupCoupon,
  lookupVoucher,
  publicCoupon,
  resolveReferral,
  voucherExpiry,
} from '../lib/commerce.js'

import { guardVoucherGuess, noteVoucherMiss } from './vouchers.js'
import { clientIp } from '../lib/rateLimit.js'

const router = Router()
const MAX_ROOMS = 10
const UUID = /^[0-9a-f-]{36}$/i
const GENDERS = new Set(['boy', 'girl', 'unisex'])
const AGE_GROUPS = new Set(['0-2', '3-5', '6-10', '11-17'])

function cleanChild(child) {
  const birthDate = (ageFromBirthDate(child?.birthDate) ?? 99) <= 18 ? child.birthDate : ''
  const age = birthDate ? ageFromBirthDate(birthDate) : Number(child?.age)
  return {
    name: requireString(child?.name, 'child name', { max: 60 }),
    age: Number.isFinite(age) && age >= 0 && age <= 18 ? Math.round(age) : 0,
    gender: GENDERS.has(child?.gender) ? child.gender : '',
    ...(birthDate ? { birthDate } : {}),
  }
}

function cleanRoom(room, index) {
  if (!room || typeof room !== 'object') throw new HttpError(400, `Invalid room ${index + 1}`)
  const children = Array.isArray(room.children) ? room.children.slice(0, 6).map(cleanChild) : []
  if (children.length === 0) throw new HttpError(400, `Room ${index + 1} has no children`)
  const roomId = typeof room.roomId === 'string' && UUID.test(room.roomId) ? room.roomId : null
  return {
    roomId,
    children,
    designGender: GENDERS.has(room.designGender) ? room.designGender : '',
    ageChoice: room.ageChoice && typeof room.ageChoice === 'object' ? room.ageChoice : null,
    ageGroup: AGE_GROUPS.has(room.ageGroup) ? room.ageGroup : '',
    ageTrack: room.ageTrack === 'cross-age' ? 'cross-age' : room.ageTrack === 'shared' ? 'shared' : 'child',
    packageId: requireString(room.packageId, 'packageId', { max: 200 }),
    packageName: requireString(room.packageName, 'packageName', { max: 300, optional: true }),
    theme: requireString(room.theme, 'theme', { max: 120, optional: true }),
    colorPreference: requireString(room.colorPreference, 'colorPreference', { max: 120, optional: true }),
    wallDesignOption: requireString(room.wallDesignOption, 'wallDesignOption', { max: 40, optional: true }),
    displayName: requireString(room.displayName, 'displayName', { max: 200, optional: true }),
    // Used only when the package is not in app_packages (static default variant).
    packageSnapshot: room.packageSnapshot && typeof room.packageSnapshot === 'object' ? room.packageSnapshot : null,
    designAge: Number.isFinite(Number(room.designAge)) ? Number(room.designAge) : children[0].age,
  }
}

/** Indexes of the rooms that already belong to this customer — a new design for them is an upgrade. */
async function ownedRoomIndexes(userId, roomIds) {
  const ids = roomIds.filter((id) => typeof id === 'string' && UUID.test(id))
  if (!userId || ids.length === 0) return []
  const rows = unwrap(await getAdmin().from('petite_rooms').select('id').eq('user_id', userId).in('id', ids))
  const owned = new Set(rows.map((row) => row.id))
  return roomIds.flatMap((id, index) => (owned.has(id) ? [index] : []))
}

/** A customer who already has a paid package (buying a gift voucher is not one) gets the returning-customer rate on a real additional room. */
async function isReturningCustomer(userId) {
  if (!userId) return false
  const { count } = await getAdmin().from('orders').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'paid').eq('kind', 'packages')
  return (count || 0) > 0
}

async function buildQuote({ roomCount, couponCode, voucherCode, upgradeIndexes = [], returningCustomer = false, userId = null, email = '' }) {
  const roomPrice = await getRoomPrice()
  let coupon = null
  let couponError = null
  // The same field takes a coupon or a Petite Friends code.
  let friend = null
  const friendResult = couponCode ? await lookupFriendCode(couponCode, { userId, returningCustomer }) : null
  if (friendResult?.error) couponError = { code: `friend_${friendResult.error}`, message: FRIEND_ERRORS[friendResult.error] }
  else if (friendResult) friend = friendResult.friend
  else if (couponCode) {
    const result = await lookupCoupon(couponCode)
    if (result.error) couponError = { code: result.error, message: COUPON_ERRORS[result.error] }
    else coupon = result.coupon
  }

  let voucher = null
  let voucherRemaining = 0
  let voucherError = null
  if (voucherCode) {
    const result = await lookupVoucher(voucherCode, { email })
    if (result.error) voucherError = { code: result.error, message: VOUCHER_ERRORS[result.error] }
    else {
      voucher = result.voucher
      voucherRemaining = result.remaining
    }
  }

  const rewards = await availableRewards(userId)
  const quote = quoteOrder({
    roomCount,
    roomPrice,
    couponPercent: friend ? FRIEND_DISCOUNT_PERCENT : coupon ? Number(coupon.discount_percent) : 0,
    codeKind: friend ? 'friend' : 'coupon',
    rewards: rewards.length,
    rewardPercent: FRIEND_REWARD_PERCENT,
    voucherPackages: voucherRemaining,
    upgradeIndexes,
    returningCustomer,
  })

  return { quote, coupon, friend, rewards, couponError, voucher, voucherRemaining, voucherError, roomPrice }
}

function quoteResponse({ quote, coupon, friend, couponError, voucher, voucherRemaining, voucherError, roomPrice }) {
  return {
    roomPrice,
    ...quote,
    coupon: friend ? { code: friend.code, discountPercent: FRIEND_DISCOUNT_PERCENT, friend: true } : coupon ? publicCoupon(coupon) : null,
    couponError,
    voucher: voucher
      ? { code: voucher.code, studio: voucher.source === 'studio', packagesRemaining: voucherRemaining, packagesCount: voucher.packages_count, validUntil: voucherExpiry(voucher)?.toISOString() ?? null }
      : null,
    voucherError,
  }
}

/** Price preview for the cart: room count + optional coupon / voucher codes and the rooms being redesigned. */
router.post(
  '/quote',
  optionalUser,
  route(async (req, res) => {
    if (req.body?.voucherCode) guardVoucherGuess(clientIp(req))
    const roomCount = Math.min(MAX_ROOMS, Math.max(1, Number.parseInt(req.body?.roomCount, 10) || 1))
    const roomIds = Array.isArray(req.body?.roomIds) ? req.body.roomIds.slice(0, roomCount) : []
    const result = await buildQuote({
      roomCount,
      couponCode: req.body?.couponCode,
      voucherCode: req.body?.voucherCode,
      upgradeIndexes: await ownedRoomIndexes(req.user?.id, roomIds),
      returningCustomer: await isReturningCustomer(req.user?.id),
      userId: req.user?.id ?? null,
      email: req.user?.authEmail,
    })
    if (result.voucherError?.code === 'not_found') noteVoucherMiss(clientIp(req))
    res.json(quoteResponse(result))
  }),
)

/** The contact details of the customer's own last order, so a returning customer is not asked for them again. */
router.get(
  '/contact',
  requireUser,
  route(async (req, res) => {
    const { data, error } = await getAdmin()
      .from('orders')
      .select('*')
      .eq('user_id', req.user.id)
      .eq('status', 'paid')
      .neq('phone', '')
      .order('created_at', { ascending: false })
      .limit(1)
    if (error) throw error
    const last = data?.[0]
    res.set('Cache-Control', 'private, no-store')
    res.json({ name: last?.customer_name || '', phone: last?.phone || '' })
  }),
)

/** Petite Friends: the member's own code to share, and the rewards waiting. Opens with the first design package. */
router.get(
  '/friends',
  requireUser,
  route(async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    res.json((await isReturningCustomer(req.user.id)) ? await friendsSummary(req.user.id) : { code: null })
  }),
)

/**
 * The package as customers saw it when buying — the published version wins over the
 * browser copy. Products come from the theme's list (for the wall type chosen),
 * when the theme has one.
 */
export async function packageSnapshots(rooms) {
  const ids = [...new Set(rooms.map((room) => room.packageId))]
  const versions = rooms.map((room) => versionForPackageId(room.packageId))
  const themeRowIds = [...new Set(versions.filter(Boolean).map((v) => v.rowId))]
  const mediaIds = [...new Set(versions.filter(Boolean).map(v => 'theme-media:' + v.gender + ':' + v.ageId + ':' + v.themeId))]
  const rows = unwrap(
    await getAdmin()
      .from('app_packages')
      .select('id, data')
      .in('id', [...ids, ...AGE_SHARED_IDS, ...themeRowIds, ...mediaIds]),
  )
  const published = new Map(rows.map((row) => [row.id, row.data]))
  const scaleIds = [...new Set(versions.filter(Boolean).map((v) => v.scaleId))]
  const scales = scaleIds.length
    ? new Map(unwrap(await getAdmin().from('app_color_scales').select('id, data').in('id', scaleIds)).map((row) => [row.id, row.data]))
    : new Map()
  const sharedByAge = {}
  for (const id of AGE_SHARED_IDS) sharedByAge[id.split(':')[1]] = published.get(id)?.shoppingCategories || []

  return rooms.map((room, index) => {
    const version = versions[index]
    const themeRow = version ? published.get(version.rowId) : null
    const original = published.get(room.packageId) || room.packageSnapshot || null
    const media = version ? published.get('theme-media:' + version.gender + ':' + version.ageId + ':' + version.themeId)?.media : null
    const wall = room.wallDesignOption === 'covering' ? 'covering' : 'paint'
    const versionKey = version ? version.scaleId + ':' + wall : ''
    const render = media?.renders?.[versionKey]
    const details = media?.roomDetails?.[versionKey]
    const base = original ? { ...original,
      ...(scales.get(version?.scaleId)?.colors?.length ? { colorPalette: displayPalette(version.scaleId, scales.get(version.scaleId).colors) } : {}),
      ...(render?.hero ? { heroImage: render.hero, galleryImages: render.gallery || [] } : room.packageSnapshot ? { heroImage: room.packageSnapshot.heroImage || '', galleryImages: room.packageSnapshot.galleryImages || [] } : {}),
      // The collection's own six colours, exactly as the teaser and the package page show them.
      ...(exactPalette(details) ? { colorPalette: details.palette } : {}),
      ...(details?.stills?.length ? { galleryImages: details.stills } : {}),
      ...(room.packageSnapshot ? { frozenRoomDetails: details || {}, frozenTeaser: media?.teasers?.[versionKey] || media?.teasers?.[version?.scaleId] || room.packageSnapshot.previewImage || '' } : {}),
    } : null
    if (themeRow?.products && base) {
      const { ageSharedMerged: _merged, ...pkg } = base
      const shoppingCategories = resolveShoppingCategories(themeRow.products, version.scaleId, room.wallDesignOption, scales.get(version.scaleId))
      const shared = { ...sharedByAge, [version.ageId]: adjustAgeShared(sharedByAge[version.ageId] || [], themeRow.products) }
      return mergeAgeShared({ ...pkg, shoppingCategories }, shared)
    }
    // The browser copy already has the age-wide products.
    if (!published.get(room.packageId) && base?.ageSharedMerged) {
      const { ageSharedMerged: _merged, ...pkg } = base
      return pkg
    }
    return mergeAgeShared(base, sharedByAge)
  })
}

// This endpoint uses the same authoritative product/room resolution as checkout.
router.post('/freeze', route(async (req, res) => {
  const raw = req.body?.rooms
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_ROOMS) throw new HttpError(400, 'Invalid rooms')
  const rooms = raw.map(room => {
    const packageId = requireString(room?.packageId, 'packageId', { max: 200 })
    const packageSnapshot = room?.packageSnapshot
    if (!packageSnapshot || packageSnapshot.id !== packageId || Array.isArray(packageSnapshot) || !Array.isArray(packageSnapshot.shoppingCategories)) throw new HttpError(400, 'Invalid package preview')
    if (Object.keys(packageSnapshot).length > 60) throw new HttpError(400, 'Invalid package preview')
    return { packageId, wallDesignOption: room.wallDesignOption === 'covering' ? 'covering' : 'paint', packageSnapshot }
  })
  const snapshots = await packageSnapshots(rooms)
  const token = sealPreview(rooms, snapshots.map(snapshot => ({...snapshot, frozenAt: new Date().toISOString()})), previewSecret())
  if (token.length > 140000) throw new HttpError(413, 'תצוגת החבילה גדולה מדי — נסו שוב')
  res.set('Cache-Control', 'no-store').json({ token, previews: snapshots.map(s=>({id:s.id,teaser:s.frozenTeaser||'',colors:s.colorPalette||[],englishName:s.frozenRoomDetails?.englishName||s.englishName||''})) })
}))

async function upsertRoom(userId, room) {
  const db = getAdmin()
  const fields = {
    label: room.displayName,
    children: room.children,
    design_gender: room.designGender,
    age_choice: room.ageChoice,
    age_group: room.ageGroup,
    age_track: room.ageTrack,
    updated_at: new Date().toISOString(),
  }
  if (room.roomId) {
    const existing = unwrap(
      await db.from('petite_rooms').select('id').eq('id', room.roomId).eq('user_id', userId).maybeSingle(),
    )
    if (existing) {
      unwrap(await db.from('petite_rooms').update(fields).eq('id', room.roomId))
      return { id: room.roomId, existed: true }
    }
  }
  const created = unwrap(await db.from('petite_rooms').insert({ user_id: userId, ...fields }).select('id').single())
  return { id: created.id, existed: false }
}

/** Gives packages back to a voucher. Written only over the balance that was read, so a redemption made meanwhile is never lost. */
async function revertVoucher(voucherId, packages) {
  if (!voucherId || packages <= 0) return
  const db = getAdmin()
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const voucher = unwrap(await db.from('gift_vouchers').select('*').eq('id', voucherId).single())
    const redeemed = Math.max(0, voucher.packages_redeemed - packages)
    const status = voucher.status === 'cancelled' ? 'cancelled' : redeemed > 0 ? 'partially_redeemed' : voucher.sent_at ? 'sent' : 'pending_send'
    const changed = unwrap(
      await db
        .from('gift_vouchers')
        .update({ packages_redeemed: redeemed, status, updated_at: new Date().toISOString() })
        .eq('id', voucherId)
        .eq('packages_redeemed', voucher.packages_redeemed)
        .select('id'),
    )
    if (changed.length) return
  }
  throw new Error(`Voucher ${voucherId} balance could not be restored`)
}

/** Adds the purchase to the profile the personal area reads, archiving replaced room packages. */
async function recordOnProfile(userId, entries) {
  // A change made meanwhile in My Family (another tab or phone) is read again and never overwritten.
  for (let attempt = 0; attempt < 5; attempt += 1) if (await tryRecordOnProfile(userId, entries)) return
  throw new Error(`Purchase could not be recorded on profile ${userId}`)
}
async function tryRecordOnProfile(userId, entries) {
  const db = getAdmin()
  const profile = unwrap(
    await db.from('petite_profiles').select('purchased_packages, children, family, updated_at').eq('id', userId).single(),
  )
  const purchased = new Set(profile.purchased_packages || [])
  const children = Array.isArray(profile.children) ? [...profile.children] : []
  const now = new Date().toISOString()

  const newRecords = []
  for (const entry of entries) {
    purchased.add(entry.packageId)
    if (entry.replacesRoom) {
      for (const child of children) {
        if (child.roomId === entry.roomId && !child.archivedAt) child.archivedAt = now
      }
    }
    children.push({
      name: entry.name,
      age: entry.age,
      packageId: entry.packageId,
      purchaseDate: now,
      gender: entry.gender,
      theme: entry.theme,
      colorPreference: entry.colorPreference,
      ...(entry.wallDesignOption ? { wallDesignOption: entry.wallDesignOption } : {}),
      roomId: entry.roomId,
      orderItemId: entry.orderItemId,
      roomChildren: entry.roomChildren,
    })
    newRecords.push(children[children.length - 1])
  }
  // My Family: a child who got a new room leaves the shared room it came from (that room stays active
  // with the others) and the "no active room" list. Only after the payment succeeded.
  const settled = settleAfterPurchase({ children, family: Array.isArray(profile.family) ? profile.family : [] }, newRecords, now)
  const write = db
    .from('petite_profiles')
    .update({ purchased_packages: [...purchased], children, family: settled.family, updated_at: now })
    .eq('id', userId)
  const saved = unwrap(await (profile.updated_at ? write.eq('updated_at', profile.updated_at) : write).select('id'))
  if (!saved.length) return false
  if (settled.archived.length) {
    unwrap(await db.from('order_items').update({ archived_at: now }).eq('user_id', userId).in('id', settled.archived).is('archived_at', null))
  }
  return true
}

/** An Israeli mobile number as 05XXXXXXXX; '' when none was given, null when it is not valid. */
export function israeliMobile(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return ''
  if (typeof value !== 'string') return null
  let digits = value.replace(/[\s\-().]/g, '')
  if (!/^\+?\d+$/.test(digits)) return null
  digits = digits.replace(/^\+/, '')
  if (digits.startsWith('972')) digits = `0${digits.slice(3).replace(/^0/, '')}`
  return /^05\d{8}$/.test(digits) ? digits : null
}

const orderResponse = (order, items) => ({
  order: {
    id: order.id,
    orderNumber: order.order_number,
    total: Number(order.total),
    discountTotal: Number(order.discount_total),
    voucherPackagesUsed: order.voucher_packages_used || 0,
  },
  items: items.map((item) => ({ id: item.id, roomId: item.room_id, packageId: item.package_id })),
})

router.post(
  '/orders',
  requireUser,
  route(async (req, res) => {
    const db = getAdmin()
    const user = req.user
    // One press of the button is one order: a repeated send (double tap, retry after a lost connection) gets the order already made.
    const orderId = UUID.test(req.body?.requestId || '') ? req.body.requestId.toLowerCase() : randomUUID()
    const answerWithExisting = async () => {
      const found = unwrap(await db.from('orders').select('*').eq('id', orderId).maybeSingle())
      if (!found) return false
      if (found.user_id !== user.id || found.kind !== 'packages') throw new HttpError(409, 'לא ניתן להשלים את ההזמנה. רעננו את העמוד ונסו שוב')
      const saved = unwrap(await db.from('order_items').select('*').eq('order_id', orderId))
      res.status(200).json(orderResponse(found, saved))
      return true
    }
    if (await answerWithExisting()) return
    if (req.body?.voucherCode) guardVoucherGuess(clientIp(req))
    const rawRooms = Array.isArray(req.body?.rooms) ? req.body.rooms : []
    if (rawRooms.length === 0 || rawRooms.length > MAX_ROOMS) throw new HttpError(400, 'Invalid rooms')
    const customerName = requireString(req.body?.fullName, 'fullName', { max: 120, optional: true })

    // Both purchase confirmations ("ידוע לי כי…") are required for every order.
    const consentTexts = (Array.isArray(req.body?.acceptedConsents) ? req.body.acceptedConsents : []).filter(
      (text) => typeof text === 'string' && text.trim(),
    )
    if (req.body?.acceptedTerms !== true || consentTexts.length < 2) {
      throw new HttpError(400, 'יש לסמן את שני האישורים כדי להשלים את ההזמנה')
    }
    const orderPhone = israeliMobile(req.body?.phone)
    if (!orderPhone) throw new HttpError(400, 'יש להזין מספר טלפון נייד ישראלי תקין')
    const rooms = rawRooms.map(cleanRoom)
    // Validate and resolve the version BEFORE reserving vouchers or charging.
    let snapshots
    if (req.body?.previewLock) {
      try { snapshots = openPreview(req.body.previewLock, rooms, previewSecret()) }
      catch { throw new HttpError(409, 'תוקף העיצוב שנבחר פג או שהוא השתנה. חזרו לתוצאות השאלון לפני התשלום.') }
      // Metadata displayed in the account should follow the frozen design.
      rooms.forEach((room, i) => { if (snapshots[i].name) room.packageName = snapshots[i].name })
    } else {
      snapshots = await packageSnapshots(rooms)
    }

    const quoteResult = await buildQuote({
      roomCount: rooms.length,
      couponCode: req.body?.couponCode,
      voucherCode: req.body?.voucherCode,
      upgradeIndexes: await ownedRoomIndexes(
        user.id,
        rooms.map((room) => room.roomId),
      ),
      returningCustomer: await isReturningCustomer(user.id),
      userId: user.id,
      email: user.authEmail,
    })
    if (quoteResult.voucherError?.code === 'not_found') noteVoucherMiss(clientIp(req))
    if (quoteResult.couponError) throw new HttpError(409, quoteResult.couponError.message, quoteResult.couponError)
    if (quoteResult.voucherError) throw new HttpError(409, quoteResult.voucherError.message, quoteResult.voucherError)
    // The sum the customer approved. Paying for rooms beyond a gift is never assumed, and a sum that changed meanwhile is shown first.
    const approved = req.body?.acceptedTotal
    const approvedMatches = typeof approved === 'number' && Math.abs(approved - quoteResult.quote.total) < 0.005
    if (approved != null && !approvedMatches) throw new HttpError(409, 'הסכום או יתרת המתנה התעדכנו. בדקו את הסיכום ואשרו שוב')
    if (quoteResult.quote.voucherPackagesUsed > 0 && quoteResult.quote.total > 0 && !approvedMatches) throw new HttpError(409, 'המתנה מכסה חלק מההזמנה. רעננו את העמוד ואשרו את התשלום על החדרים הנוספים')
    const { quote, coupon, friend, rewards, voucher } = quoteResult
    if (friend && (await isOwnPhone(friend.referrerId, orderPhone))) throw new HttpError(409, FRIEND_ERRORS.own, { code: 'friend_own' })

    const referralInfluencer = await resolveReferral(req.body?.referral?.visitorId)
    const { influencer, attribution } = chooseAttribution({ coupon, referralInfluencer })

    // Reserve voucher packages atomically before charging.
    let voucherUsed = 0
    if (voucher && quote.voucherPackagesUsed > 0) {
      voucherUsed = unwrap(
        await db.rpc('redeem_gift_voucher', { p_voucher_id: voucher.id, p_packages: quote.voucherPackagesUsed }),
      )
      if (voucherUsed !== quote.voucherPackagesUsed) {
        await revertVoucher(voucher.id, voucherUsed)
        throw new HttpError(409, 'השובר עודכן בינתיים — רעננו את העמוד ונסו שוב')
      }
    }

    // Petite Friends rewards are held for this order the same way, and given back if it does not go through.
    const undo = async () => {
      await revertVoucher(voucher?.id, voucherUsed)
      if (quote.rewardsUsed) await releaseRewards(orderId)
    }
    if (quote.rewardsUsed && (await holdRewards(rewards.slice(0, quote.rewardsUsed), orderId)) !== quote.rewardsUsed) {
      await undo()
      throw new HttpError(409, 'הטבת Petite Friends עודכנה בינתיים. רעננו את העמוד ונסו שוב')
    }

    let payment
    try {
      payment = await charge({
        idempotencyKey: orderId,
        amount: quote.total,
        description: `Petite Dreams — ${rooms.length} room package(s)`,
        customerEmail: user.email,
      })
    } catch (err) {
      await undo()
      throw err
    }

    const commissionPercent = influencer ? Number(influencer.commission_percent) : 0
    const orderFields = {
      id: orderId,
      user_id: user.id,
      email: user.email,
      kind: 'packages',
      status: 'paid',
      subtotal: quote.subtotal,
      discount_total: quote.discountTotal,
      total: quote.total,
      payment_option: req.body?.paymentOption === 'installments' ? 'installments' : 'full',
      // A studio gift is not a payment: the order says so instead of showing a payment that never was.
      payment_provider: payment.provider === 'none' && voucherUsed > 0 && voucher.source === 'studio' ? 'studio_gift' : payment.provider,
      payment_reference: payment.reference,
      coupon_id: quote.couponApplied && coupon ? coupon.id : null,
      coupon_code: quote.couponApplied ? (friend ?? coupon).code : '',
      coupon_percent: quote.couponApplied ? (friend ? FRIEND_DISCOUNT_PERCENT : Number(coupon.discount_percent)) : 0,
      influencer_id: influencer?.id ?? null,
      attribution,
      commission_percent: commissionPercent,
      commission_amount: commissionFor(quote.total, commissionPercent),
      voucher_id: voucherUsed > 0 ? voucher.id : null,
      voucher_packages_used: voucherUsed,
      phone: orderPhone,
      marketing_opt_in: req.body?.marketingOptIn === true,
      customer_name: customerName,
      // The exact confirmation texts the customer approved, as worded at that moment.
      accepted_consents: (Array.isArray(req.body?.acceptedConsents) ? req.body.acceptedConsents : [])
        .filter((text) => typeof text === 'string' && text.trim())
        .slice(0, 4)
        .map((text) => text.trim().slice(0, 1000)),
    }
    let orderResult = await db.from('orders').insert(orderFields).select('*').single()
    // Until the customer_name migration runs, save the order without the name rather than failing.
    // Until a newer column's migration runs, save the order without it rather than failing.
    for (let attempt = 0; attempt < 2 && orderResult.error; attempt += 1) {
      const column = ['accepted_consents', 'customer_name'].find((c) => c in orderFields && (orderResult.error.message || '').includes(c))
      if (!column) break
      delete orderFields[column]
      orderResult = await db.from('orders').insert(orderFields).select('*').single()
    }
    // No order was saved: the gift packages go back to the voucher.
    if (orderResult.error) {
      await undo()
      if (orderResult.error.code === '23505' && (await answerWithExisting())) return
    }
    const order = unwrap(orderResult)

    if (voucherUsed > 0) {
      unwrap(
        await db.from('voucher_redemptions').insert({
          voucher_id: voucher.id,
          order_id: order.id,
          user_id: user.id,
          packages_used: voucherUsed,
        }),
      )
    }

    // The member's reward opens only for a friend's completed purchase that really used the code.
    if (friend && quote.couponApplied && quote.total > 0) {
      await recordReferral({ referrerId: friend.referrerId, friendId: user.id, orderId: order.id }).catch((err) => console.error('[friends] referral not saved', err))
    }

    const items = []
    const profileEntries = []
    for (let index = 0; index < rooms.length; index += 1) {
      const room = rooms[index]
      const line = quote.lines[index]
      const savedRoom = await upsertRoom(user.id, room)

      // A new package for a room that already has one replaces it; the old one moves to the archive.
      const previous = savedRoom.existed
        ? unwrap(
            await db
              .from('order_items')
              .select('id')
              .eq('room_id', savedRoom.id)
              .is('archived_at', null),
          )
        : []

      const item = unwrap(
        await db
          .from('order_items')
          .insert({
            order_id: order.id,
            user_id: user.id,
            room_id: savedRoom.id,
            package_id: room.packageId,
            package_name: room.packageName,
            theme: room.theme,
            age_group: room.ageGroup,
            design_gender: room.designGender,
            color_preference: room.colorPreference,
            wall_design_option: room.wallDesignOption,
            children: room.children,
            package_snapshot: snapshots[index],
            list_price: line.listPrice,
            discount_type: line.discountType,
            discount_amount: line.discountAmount,
            price: line.price,
            paid_by_voucher: line.paidByVoucher,
            is_upgrade: previous.length > 0,
          })
          .select('*')
          .single(),
      )
      items.push(item)

      if (previous.length > 0) {
        unwrap(
          await db
            .from('order_items')
            .update({ archived_at: new Date().toISOString(), replaced_by_item_id: item.id })
            .in(
              'id',
              previous.map((p) => p.id),
            ),
        )
      }

      profileEntries.push({
        name: room.displayName || room.children.map((c) => c.name).join(' ו'),
        age: room.designAge,
        gender: room.designGender,
        theme: room.theme,
        colorPreference: room.colorPreference,
        wallDesignOption: room.wallDesignOption,
        packageId: room.packageId,
        roomId: savedRoom.id,
        orderItemId: item.id,
        roomChildren: room.children,
        replacesRoom: savedRoom.existed,
      })
    }

    await recordOnProfile(user.id, profileEntries)

    // The name from the contact step becomes the profile name shown in the personal area.
    if (customerName) {
      await db.from('petite_profiles').update({ name: customerName }).eq('id', user.id)
    }

    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.slice(0, 100) : ''
    if (sessionId) {
      await db.from('questionnaire_events').insert({ session_id: sessionId, user_id: user.id, event: 'purchase' })
    }

    try {
      // Sent only here, after the payment succeeded; the order id as key means it never goes out twice.
      const email = orderConfirmationEmail({ order, items, lines: quote.lines, studioGift: voucher?.source === 'studio', contacts: await siteContacts() })
      await sendEmail({ to: user.email, ...email, idempotencyKey: `order-confirmation:${order.id}` })
    } catch (err) {
      console.error('[orders] confirmation email failed', err)
    }

    res.status(201).json(orderResponse(order, items))
  }),
)

export { revertVoucher }
export default router

