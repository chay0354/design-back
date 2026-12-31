import { getAdmin, unwrap } from './supabaseAdmin.js'
import { normalizeCode } from './codes.js'

export const REFERRAL_WINDOW_DAYS = 30

export const COUPON_ERRORS = {
  not_found: 'קוד הקופון לא קיים',
  inactive: 'קוד הקופון אינו פעיל',
  not_started: 'קוד הקופון עדיין לא בתוקף',
  expired: 'תוקף קוד הקופון פג',
  max_uses: 'קוד הקופון נוצל עד תום',
}

export const VOUCHER_ERRORS = {
  not_found: 'קוד השובר לא קיים',
  cancelled: 'השובר בוטל',
  used: 'השובר כבר מומש במלואו',
  expired: 'תוקף השובר הסתיים',
  personal: 'השובר הזה אישי, ואפשר לממש אותו רק בחשבון עם המייל שאליו הוא נשלח',
}

/** Paid uses only — cancelled and refunded orders give the use back. */
export async function couponUses(couponId) {
  const { count, error } = await getAdmin()
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .eq('coupon_id', couponId)
    .eq('status', 'paid')
  if (error) throw error
  return count || 0
}

export async function lookupCoupon(rawCode, now = new Date()) {
  const code = normalizeCode(rawCode)
  if (!code) return { error: 'not_found' }

  const coupon = unwrap(
    await getAdmin().from('coupons').select('*, influencer:influencers(*)').eq('code', code).maybeSingle(),
  )
  if (!coupon) return { error: 'not_found' }
  if (!coupon.active || (coupon.influencer && !coupon.influencer.active)) return { error: 'inactive', coupon }
  if (coupon.valid_from && new Date(coupon.valid_from) > now) return { error: 'not_started', coupon }
  if (coupon.valid_until && new Date(coupon.valid_until) < now) return { error: 'expired', coupon }
  if (coupon.max_uses && (await couponUses(coupon.id)) >= coupon.max_uses) return { error: 'max_uses', coupon }
  return { coupon }
}

/** Vouchers issued before the expiry date was stored on the record keep the five years printed on them. */
const LEGACY_VOUCHER_YEARS = 5

/** The last moment a voucher can be used: the date on its own record, never a general period. */
export function voucherExpiry(voucher) {
  if (voucher?.valid_until) return new Date(voucher.valid_until)
  const date = new Date(voucher?.created_at ?? NaN)
  if (Number.isNaN(date.getTime())) return null
  date.setUTCFullYear(date.getUTCFullYear() + LEGACY_VOUCHER_YEARS)
  return date
}

/** Why a voucher cannot be redeemed ('cancelled' | 'used' | 'expired'), or null when it can. */
export function voucherProblem(voucher, now = new Date()) {
  if (voucher.status === 'cancelled') return 'cancelled'
  if (voucher.packages_count - voucher.packages_redeemed <= 0) return 'used'
  const expiry = voucherExpiry(voucher)
  return expiry && expiry < now ? 'expired' : null
}

/** `email`: the signed-in account. A personal studio gift opens only for the address it was given to. */
export async function lookupVoucher(rawCode, { email = '' } = {}) {
  const code = normalizeCode(rawCode)
  if (!code) return { error: 'not_found' }
  const voucher = unwrap(await getAdmin().from('gift_vouchers').select('*').eq('code', code).maybeSingle())
  if (!voucher) return { error: 'not_found' }
  const error = voucherProblem(voucher)
  if (error) return { error, voucher }
  if (voucher.bound_email && voucher.bound_email !== String(email).toLowerCase()) return { error: 'personal' }
  return { voucher, remaining: voucher.packages_count - voucher.packages_redeemed }
}

/** The influencer whose referral link this visitor used in the last 30 days, if any. */
export async function resolveReferral(visitorId, now = new Date()) {
  if (!visitorId || typeof visitorId !== 'string' || visitorId.length > 100) return null
  const since = new Date(now.getTime() - REFERRAL_WINDOW_DAYS * 86400000).toISOString()
  const visit = unwrap(
    await getAdmin()
      .from('referral_visits')
      .select('influencer_id, created_at, influencer:influencers(*)')
      .eq('visitor_id', visitorId)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  )
  if (!visit?.influencer?.active) return null
  return visit.influencer
}

/**
 * One attribution per order. A coupon that belongs to an influencer wins;
 * otherwise a referral link from the last 30 days; otherwise none.
 */
export function chooseAttribution({ coupon, referralInfluencer }) {
  if (coupon?.influencer_id && coupon.influencer) {
    return { influencer: coupon.influencer, attribution: 'coupon' }
  }
  if (referralInfluencer) {
    return { influencer: referralInfluencer, attribution: 'link' }
  }
  return { influencer: null, attribution: '' }
}

export function publicCoupon(coupon) {
  return { code: coupon.code, discountPercent: Number(coupon.discount_percent) }
}
