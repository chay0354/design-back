import { getAdmin } from './supabaseAdmin.js'
import { DEFAULT_ROOM_PRICE, defaultVoucherPrice } from './pricing.js'

export const MAX_VOUCHER_PACKAGES = 5

export const DEFAULT_VOUCHER_EMAIL = {
  subject: '🎁 מחכה לכם מתנה מיוחדת מ־Petite Dreams!',
  intro: 'מתנה קטנה, חלומות גדולים ✨',
  body:
    'כי לכל ילד מגיע מקום משלו לחלום, לדמיין ולגדול בו.\nאנחנו שמחים לעזור להפוך את החלומות הקטנים למציאות.',
  defaultBlessing: 'באהבה',
  signature: 'צוות Petite Dreams',
}

export const DEFAULT_SETTINGS = {
  room_price: DEFAULT_ROOM_PRICE,
  gift_voucher_prices: Object.fromEntries(
    Array.from({ length: MAX_VOUCHER_PACKAGES }, (_, i) => [String(i + 1), defaultVoucherPrice(i + 1)]),
  ),
  gift_voucher_email: DEFAULT_VOUCHER_EMAIL,
  // Masterclass lessons in the personal area: [{ id, title, description, image, videoUrl }]
  guide_videos: [],
  // Application guides in the personal area toolbox: [{ id, title, subtitle, summary, body }]
  application_guides: [],
  // Admin "חבילות ותוכן": bookmark mapping per theme ({ themes: { 'gender:age:themeId': {...} }, extras: [] }).
  // null = use the defaults shipped with the site.
  package_mapping: null,
  // Admin "חבילות ותוכן": color scales per theme ({ 'gender:age:themeId': ['warm-natural', ...] }). Public.
  theme_color_scales: {},
  // Admin › קישורים: email the admin when a product changes status (broken, out of stock, no shipping to Israel…).
  link_alerts: { email: true },
  // Products replaced while temporarily unavailable — still checked, to offer bringing them back.
  watched_products: [],
  // Design studio (/studio): saved products, images and notes in folders and packages.
  studio: { items: [], folders: [] },
  // Designed Corners guide: closed until the studio reviewed the uploaded file and opened it.
  corners_guide: { open: false, at: '' },
  // Ella: the studio's decisions on her knowledge, and whether customers may talk to her.
  ella: { enabled: false, records: {} },
}

export async function getSetting(key) {
  const { data, error } = await getAdmin().from('app_settings').select('value').eq('key', key).maybeSingle()
  if (error) throw error
  if (data?.value === undefined || data?.value === null) return DEFAULT_SETTINGS[key]
  if (DEFAULT_SETTINGS[key] && typeof DEFAULT_SETTINGS[key] === 'object' && !Array.isArray(DEFAULT_SETTINGS[key])) {
    return { ...DEFAULT_SETTINGS[key], ...data.value }
  }
  return data.value
}

export async function setSetting(key, value) {
  const { error } = await getAdmin()
    .from('app_settings')
    .upsert({ key, value, updated_at: new Date().toISOString() })
  if (error) throw error
}

export async function getRoomPrice() {
  const value = Number(await getSetting('room_price'))
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_ROOM_PRICE
}

export async function getVoucherPrice(packagesCount) {
  const prices = await getSetting('gift_voucher_prices')
  const value = Number(prices?.[String(packagesCount)])
  if (Number.isFinite(value) && value > 0) return value
  return defaultVoucherPrice(packagesCount, await getRoomPrice())
}

// CAS protects independent edits, approval and publication from stale admin screens.
export async function mutateSetting(key, change) {
  const db = getAdmin()
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: row, error } = await db.from('app_settings').select('value, updated_at').eq('key', key).maybeSingle()
    if (error) throw error
    const next = change({ ...(DEFAULT_SETTINGS[key] || {}), ...(row?.value || {}) })
    const value = { value: next, updated_at: new Date(Math.max(Date.now(), (Date.parse(row?.updated_at) || 0) + 1)).toISOString() }
    if (!row) {
      const { error: insertError } = await db.from('app_settings').insert({ key, ...value })
      if (!insertError) return next
      if (insertError.code !== '23505') throw insertError
    } else {
      const { data, error: updateError } = await db.from('app_settings').update(value).eq('key', key).eq('updated_at', row.updated_at).select('key')
      if (updateError) throw updateError
      if (data?.length) return next
    }
  }
  const { HttpError } = await import('./http.js')
  throw new HttpError(409, 'הנתונים השתנו. רעננו ונסו שוב.')
}
