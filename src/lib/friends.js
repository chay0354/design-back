import { randomCode, normalizeCode } from './codes.js'
import { getAdmin, unwrap } from './supabaseAdmin.js'
import { testOrderIds } from './testOrders.js'

/**
 * Petite Friends (Hagar, 29.12): every club member has a personal code. A friend gets 5% off a first purchase, and once
 * that purchase is paid the member gets 15% off the next design package. One discount per room, never two together.
 */
export const FRIEND_DISCOUNT_PERCENT = 5
export const FRIEND_REWARD_PERCENT = 15
const CODE_RE = /^PF-[A-Z0-9]{6}$/
/** A reward held by a purchase in progress is not offered to another one meanwhile. */
const HOLD_MS = 15 * 60_000

export const FRIEND_ERRORS = {
  own: 'זה קוד החברים שלכם. הוא מיועד לחברים, ואי אפשר לממש אותו ברכישה שלכם',
  not_first: 'קוד חברים תקף לרכישה הראשונה בלבד',
}

/** Before the tables exist (migration 20261229000000) there are simply no friend codes. */
const missingTable = (error) => ['42P01', 'PGRST205', 'PGRST204', '42703'].includes(error?.code)
async function read(query, fallback) {
  const { data, error } = await query
  if (error && missingTable(error)) return fallback
  if (error) throw error
  return data ?? fallback
}

/** The member's code, created the first time it is asked for. Null until the tables exist. */
export async function memberCode(userId) {
  const db = getAdmin()
  const find = () => read(db.from('friend_codes').select('code').eq('user_id', userId).maybeSingle(), null)
  const found = await find()
  if (found) return found.code
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { data, error } = await db.from('friend_codes').insert({ user_id: userId, code: `PF-${randomCode(6)}` }).select('code').single()
    if (!error) return data.code
    if (missingTable(error)) return null
    if (error.code !== '23505') throw error
    // Either the code is taken or another tab created this member's code a moment ago.
    const now = await find()
    if (now) return now.code
  }
  throw new Error('Could not create a unique friend code')
}

/** The member behind a code, as this buyer may use it. `null` when it is not a friend code at all. */
export async function lookupFriendCode(rawCode, { userId, returningCustomer = false } = {}) {
  const code = normalizeCode(rawCode)
  if (!CODE_RE.test(code)) return null
  const row = await read(getAdmin().from('friend_codes').select('user_id, code').eq('code', code).maybeSingle(), null)
  if (!row) return null
  if (userId && row.user_id === userId) return { error: 'own' }
  if (returningCustomer) return { error: 'not_first' }
  return { friend: { code: row.code, referrerId: row.user_id } }
}

/** The same person under another account: the phone of this order is the phone the member ordered with. */
export async function isOwnPhone(referrerId, phone) {
  if (!phone) return false
  const rows = await read(getAdmin().from('orders').select('id').eq('user_id', referrerId).eq('phone', phone).limit(1), [])
  return rows.length > 0
}

/** This member's referrals with whether each one can be used now. Cancelled, refunded and test purchases give nothing. */
async function referralsOf(userId) {
  const db = getAdmin()
  const referrals = await read(db.from('friend_referrals').select('*').eq('referrer_id', userId).order('created_at'), [])
  if (!referrals.length) return []
  const ids = [...new Set(referrals.flatMap((r) => [r.order_id, r.reward_order_id]).filter(Boolean))]
  const orders = new Map(unwrap(await db.from('orders').select('id, status').in('id', ids)).map((o) => [o.id, o.status]))
  const tests = await testOrderIds()
  return referrals.map((r) => {
    const earned = orders.get(r.order_id) === 'paid' && !tests.has(r.order_id)
    const held = Boolean(r.reward_order_id) && !orders.has(r.reward_order_id) && Date.now() - new Date(r.reward_at).getTime() < HOLD_MS
    // An order that was cancelled later gives the reward back.
    const used = Boolean(r.reward_order_id) && (orders.get(r.reward_order_id) === 'paid' || held)
    return { ...r, earned, used, available: earned && !used }
  })
}

export async function availableRewards(userId) {
  return userId ? (await referralsOf(userId)).filter((r) => r.available) : []
}

/** Holds rewards for an order before the charge, each one only if nobody took it meanwhile. Returns how many were held. */
export async function holdRewards(rewards, orderId) {
  const held = []
  for (const reward of rewards) {
    const update = getAdmin().from('friend_referrals').update({ reward_order_id: orderId, reward_at: new Date().toISOString() }).eq('id', reward.id)
    const rows = unwrap(await (reward.reward_order_id ? update.eq('reward_order_id', reward.reward_order_id) : update.is('reward_order_id', null)).select('id'))
    if (rows.length) held.push(reward.id)
  }
  return held.length
}

export async function releaseRewards(orderId) {
  if (orderId) await getAdmin().from('friend_referrals').update({ reward_order_id: null, reward_at: null }).eq('reward_order_id', orderId)
}

/** Written after the friend's purchase was paid. One referral per friend: a later order replaces a cancelled first one. */
export async function recordReferral({ referrerId, friendId, orderId }) {
  unwrap(await getAdmin().from('friend_referrals').upsert({ referrer_id: referrerId, friend_id: friendId, order_id: orderId }, { onConflict: 'friend_id' }).select('id'))
}

/** What the member sees in the personal area: the code and how many rewards are waiting. No names of friends. */
export async function friendsSummary(userId) {
  const code = await memberCode(userId)
  if (!code) return { code: null }
  const referrals = await referralsOf(userId)
  return {
    code,
    friendPercent: FRIEND_DISCOUNT_PERCENT,
    rewardPercent: FRIEND_REWARD_PERCENT,
    joined: referrals.filter((r) => r.earned).length,
    available: referrals.filter((r) => r.available).length,
  }
}
