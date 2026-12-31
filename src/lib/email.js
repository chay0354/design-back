/**
 * Transactional email through Resend (https://resend.com) using plain fetch.
 * Without RESEND_API_KEY emails are skipped and logged, so local development
 * and the demo site keep working.
 */
import { voucherExpiry } from './commerce.js'
import { orderRef } from './codes.js'

export function siteUrl() {
  return (process.env.FRONTEND_URL || 'https://www.petite-dreams.com').replace(/\/$/, '')
}

/** Public URL of this API as seen from the browser (the site proxies /api). */
export function publicApiUrl() {
  return (process.env.PUBLIC_API_URL || `${siteUrl()}/api`).replace(/\/$/, '')
}

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY)
}

/** A clear Hebrew reason for a failed send (shown to the admin). Exported for tests. */
export function emailErrorReason(status, detail) {
  let message = ''
  try {
    message = JSON.parse(detail)?.message || ''
  } catch {
    message = String(detail || '')
  }
  if (status === 401) return 'מפתח שירות המיילים (RESEND_API_KEY) אינו תקין'
  if (status === 403 && /domain|verify/i.test(message)) return 'הדומיין של כתובת השולח עדיין לא אומת ב-Resend — יש לאמת אותו (DNS) או לשנות את EMAIL_FROM'
  if (status === 403) return `שירות המיילים סירב לשליחה: ${message}`
  if (status === 422) return `כתובת השולח או הנמען אינה תקינה: ${message}`
  if (status === 429) return 'נשלחו יותר מדי מיילים בזמן קצר — נסו שוב בעוד דקה'
  return `שליחת המייל נכשלה (${status})${message ? `: ${message}` : ''}`
}

export async function sendEmail({ to, subject, html, text, replyTo, idempotencyKey }) {
  const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean)
  if (recipients.length === 0) return { sent: false, reason: 'no recipient' }

  if (!emailConfigured()) {
    console.warn(`[email] RESEND_API_KEY missing — skipped "${subject}"`)
    return { sent: false, reason: 'email not configured' }
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      // The same key within 24 hours is sent once — a double click never sends twice.
      ...(idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey).slice(0, 256) } : {}),
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || 'Petite Dreams <hello@petite-dreams.com>',
      to: recipients,
      subject,
      html,
      text,
      reply_to: replyTo || process.env.EMAIL_REPLY_TO || undefined,
    }),
  })

  if (!response.ok) {
    const detail = await response.text()
    console.error('Email send failed', response.status, detail)
    const err = new Error(emailErrorReason(response.status, detail))
    err.status = response.status
    throw err
  }
  return { sent: true }
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const nl2br = (value) => escapeHtml(value).replace(/\n/g, '<br>')

/** Minimal, mobile-first RTL wrapper in the site palette. */
export function layout(inner, { preheader = '' } = {}) {
  return `<!doctype html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#F7F4EF;font-family:Arial,Helvetica,sans-serif;color:#3C3834;">
<span style="display:none;max-height:0;overflow:hidden;">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F7F4EF;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:16px;overflow:hidden;">
<tr><td style="padding:28px 24px 8px;text-align:center;">
<img src="${siteUrl()}/assets/logo-designed-to-grow.png" alt="Petite Dreams" width="160" style="max-width:160px;height:auto;">
</td></tr>
<tr><td style="padding:8px 24px 28px;text-align:right;font-size:15px;line-height:1.7;">${inner}</td></tr>
</table>
<p style="font-size:12px;color:#8A847C;margin:16px 0 0;">petite-dreams.com</p>
</td></tr></table>
</body></html>`
}

export function button(href, label) {
  return `<p style="text-align:center;margin:24px 0;">
<a href="${escapeHtml(href)}" style="display:inline-block;background:#C4B49A;color:#FFFFFF;text-decoration:none;padding:12px 28px;border-radius:999px;font-size:15px;">${escapeHtml(label)}</a>
</p>`
}

export function voucherRedeemUrl(code) {
  return `${siteUrl()}/gift/redeem/${encodeURIComponent(code)}`
}

/** Where the QR on the voucher leads: the home page with the gift kept, not the voucher the person is already holding. */
export function voucherStartUrl(code) {
  return `${siteUrl()}/gift/start/${encodeURIComponent(code)}`
}

export function voucherQrUrl(code) {
  // The version keeps pictures cached before the QR led to the home page from being shown.
  return `${publicApiUrl()}/vouchers/${encodeURIComponent(code)}/qr.png?v=2`
}

export function packagesPhrase(count) {
  return count === 1 ? 'חבילת עיצוב אחת' : `${count} חבילות עיצוב`
}

export function isPluralRecipients(names) {
  const n = String(names || '').trim()
  if (!n) return true
  if (/משפח|כולם|הילדים|הנכדים/.test(n)) return true
  if (/[,،/&+]/.test(n)) return true
  if (/\S\s+ו\S/.test(n) || /\S\s+ו\s+\S/.test(n)) return true
  return false
}

export function toRecipientLabel(names) {
  const n = String(names || '').trim()
  if (!n) return 'למקבלי המתנה'
  return `ל${n}`
}

export function receivedPackagesLine(names, count) {
  const verb = isPluralRecipients(names) ? 'קיבלתם' : 'קיבלת'
  return `${verb} ${packagesPhrase(count)} לחדרי הילדים`
}

// ── Brand emails (the new design language) ──────────────────────────────────────────────────────────
// Narrow, centered, table-based HTML that holds up in Gmail and Outlook on phone and desktop:
// warm stone background, the original logo, small spaced English titles, regular-weight Hebrew headings,
// the star-between-lines divider, rectangular brown buttons.

const STONE = '#F1EEE9'
const INK = '#3C3834'
const BODY = '#544D47'
const MUTED = '#7E7469'
const BROWN = '#7F5E40'
const FONT = "Assistant,'Segoe UI',Arial,Helvetica,sans-serif"

const asset = (path) => `${siteUrl()}${path}`

/** Absolute https address for a package image ("/assets/…" or a storage URL). */
export function absoluteImage(src) {
  const value = String(src || '').trim()
  if (/^https:\/\//.test(value)) return value
  if (value.startsWith('/')) return `${siteUrl()}${value}`
  return asset('/assets/hero-room.jpg')
}

/** Contact details and social links as the admin set them for the site footer. */
export async function siteContacts() {
  const contacts = { email: 'studio@petite-dreams.com', instagram: '', facebook: '' }
  try {
    const { getAdmin } = await import('./supabaseAdmin.js')
    const { data } = await getAdmin().from('app_packages').select('data').eq('id', 'catalog:site-texts').maybeSingle()
    const texts = data?.data?.texts || {}
    let footer = {}
    try {
      footer = texts['footer.config'] ? JSON.parse(texts['footer.config']) : {}
    } catch {
      footer = {}
    }
    const url = (v) => (/^https?:\/\/\S+$/.test(String(v || '').trim()) ? String(v).trim() : '')
    contacts.email = String(footer.email || '').trim() || contacts.email
    contacts.instagram = url(footer.instagram ?? texts['social.instagram'])
    contacts.facebook = url(footer.facebook ?? texts['social.facebook'])
  } catch {
    // defaults
  }
  return contacts
}

export function brandDivider() {
  return `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:18px auto;"><tr>
<td style="width:64px;border-top:1px solid #2F2B28;font-size:0;line-height:0;">&nbsp;</td>
<td style="padding:0 10px;color:#8B6A3E;font-size:16px;line-height:1;">&#10022;</td>
<td style="width:64px;border-top:1px solid #2F2B28;font-size:0;line-height:0;">&nbsp;</td>
</tr></table>`
}

/** "YOUR DESIGN JOURNEY": thin uppercase letters, spaced, with a clear gap between the words. */
export function spacedTitle(text, color = MUTED) {
  return `<p dir="ltr" style="margin:0;font-family:${FONT};font-size:13px;font-weight:300;letter-spacing:5px;word-spacing:10px;color:${color};text-align:center;text-transform:uppercase;">${escapeHtml(text)}</p>`
}

export function brandButton(href, label) {
  return `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:26px auto 0;"><tr>
<td bgcolor="${BROWN}" style="background:${BROWN};">
<a href="${escapeHtml(href)}" style="display:inline-block;padding:15px 44px;font-family:${FONT};font-size:17px;color:#FFFFFF;text-decoration:none;">${escapeHtml(label)}</a>
</td></tr></table>`
}

export function mailtoLink(email, subject) {
  return `mailto:${email}?subject=${encodeURIComponent(subject)}`
}

/** The page frame: stone background edge to edge, a 560px column, the logo linking to the home page. */
export function brandLayout(inner, { preheader = '' } = {}) {
  return `<!doctype html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Petite Dreams</title></head>
<body style="margin:0;padding:0;background:${STONE};">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${STONE}" style="background:${STONE};">
<tr><td align="center" style="padding:28px 16px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;direction:rtl;font-family:${FONT};color:${BODY};">
<tr><td align="center" style="padding-bottom:22px;">
<a href="${siteUrl()}/" style="text-decoration:none;"><img src="${asset('/assets/logo-designed-to-grow.png')}" alt="Petite Dreams" width="190" style="display:block;width:190px;max-width:70%;height:auto;border:0;"></a>
</td></tr>
${inner}
</table>
</td></tr></table>
</body></html>`
}

const row = (html, style = '') => `<tr><td style="text-align:center;${style}">${html}</td></tr>`

const hr = () => row('<div style="height:1px;background:#CFC6BA;line-height:1px;font-size:0;">&nbsp;</div>', 'padding:26px 0 0;')

function socialIcons(contacts) {
  const links = [
    contacts.instagram && `<a href="${escapeHtml(contacts.instagram)}" style="text-decoration:none;margin:0 8px;"><img src="${asset('/assets/email/instagram.png')}" alt="Instagram" width="22" height="22" style="border:0;"></a>`,
    contacts.facebook && `<a href="${escapeHtml(contacts.facebook)}" style="text-decoration:none;margin:0 8px;"><img src="${asset('/assets/email/facebook.png')}" alt="Facebook" width="22" height="22" style="border:0;"></a>`,
  ].filter(Boolean)
  return links.length ? row(links.join(''), 'padding:14px 0 0;') : ''
}

function namesList(children) {
  const names = (children || []).map((c) => String(c?.name || '').trim()).filter(Boolean)
  if (names.length <= 1) return names[0] || ''
  return `${names.slice(0, -1).join(', ')} ו${names[names.length - 1]}`
}

/** "ספארי — גוונים חמים" → "ספארי | גוונים חמים". */
function themeLine(item) {
  const name = String(item.package_snapshot?.name || item.package_name || item.theme || '').trim()
  return name.replace(/\s+—\s+|,\s+/, ' | ')
}

function packageCard(item, orderNumber) {
  const snapshot = item.package_snapshot || {}
  // The package's design media can be a video, which an email cannot show: use the first picture.
  const image = absoluteImage([snapshot.heroImage, ...(snapshot.galleryImages || [])].find((u) => u && !/\.(mp4|m4v|mov|webm|3gp|ogv)(?:[?#].*)?$/i.test(String(u).trim())))
  const names = namesList(item.children)
  return `<tr><td style="padding:0 0 18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#FFFFFF" style="background:#FFFFFF;">
<tr><td style="padding:14px 14px 0;"><img src="${escapeHtml(image)}" alt="${escapeHtml(`הדמיית החדר${names ? ` של ${names}` : ''}`)}" width="492" style="display:block;width:100%;height:auto;border:0;"></td></tr>
<tr><td style="padding:18px 20px 22px;text-align:center;">
<p style="margin:0;font-size:13px;color:${MUTED};">חבילת העיצוב שלכם</p>
<p style="margin:6px 0 0;font-size:22px;color:${INK};">${escapeHtml(names ? `החדר של ${names}` : 'החדר שלכם')}</p>
<p style="margin:6px 0 0;font-size:15px;color:${BODY};">${escapeHtml(themeLine(item))}</p>
<div style="height:1px;background:#E6DFD6;margin:14px 0;font-size:0;line-height:1px;">&nbsp;</div>
<p style="margin:0;font-size:13px;color:${MUTED};">הזמנה מס׳ <bdi>${escapeHtml(orderRef(orderNumber))}</bdi></p>
</td></tr></table>
</td></tr>`
}

/** Meet Ella — the studio's digital interior designer, as on the purchase screens (name, divider, role). */
export function ellaStrip() {
  return `<tr><td style="padding:22px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#FAF8F5" style="background:#FAF8F5;"><tr><td style="padding:16px 12px;text-align:center;font-family:${FONT};">
<table role="presentation" align="center" cellpadding="0" cellspacing="0" dir="rtl"><tr>
<td dir="ltr" style="border-left:1px solid #A08670;padding:1px 14px 1px 14px;text-align:center;"><span style="display:block;font-size:11px;letter-spacing:3px;color:${MUTED};">MEET</span><span style="display:block;font-family:Georgia,serif;font-size:28px;line-height:1.1;color:#7A5F44;">Ella</span></td>
<td dir="rtl" style="padding:0 14px;text-align:right;font-size:16px;line-height:1.35;color:${INK};">מעצבת הפנים<br>הדיגיטלית שלכם</td>
</tr></table>
</td></tr></table></td></tr>`
}

function infoStrip() {
  const cell = (icon, text) =>
    `<td width="33%" style="text-align:center;padding:16px 6px;vertical-align:top;"><img src="${asset(`/assets/email/${icon}.png`)}" alt="" width="26" height="26" style="border:0;"><p style="margin:6px 0 0;font-size:12.5px;line-height:1.5;color:${BODY};">${text}</p></td>`
  return `<tr><td style="padding:24px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#E6E0D8" style="background:#E6E0D8;"><tr>
${cell('visual', 'הדמיות<br>העיצוב')}${cell('list', 'רשימת קניות<br>עם קישורים')}${cell('guide', 'מדריכי<br>יישום')}
</tr></table></td></tr>`
}

/** After a design-package purchase (sent once per order, after payment). */
const DISCOUNT_LABELS = {
  sibling: 'הנחת חדר נוסף באותה הזמנה (15%)',
  upgrade: 'חידוש חדר קיים (10%)',
  returning: 'הטבת חדר נוסף (5%)',
  coupon: 'קוד הטבה',
  friend: 'הטבת חברים, Petite Friends (5%)',
  friend_reward: 'הטבת Petite Friends (15%)',
  voucher: 'שובר מתנה',
}
const shekel = (n) => `${Number(n || 0).toLocaleString('he-IL', { maximumFractionDigits: 2 })} ₪`

/** QA-04: the payment summary in the confirmation (list price, each discount as computed on the server, total). */
export function orderSummaryHtml(order, lines = [], { studioGift = false } = {}) {
  if (!order || order.total == null) return ''
  const byType = {}
  for (const line of lines) if (line.discountType && line.discountAmount > 0) byType[line.discountType] = (byType[line.discountType] || 0) + line.discountAmount
  const tr = (label, value, strong = false) =>
    `<tr><td style="padding:4px 0;text-align:right;font-size:14px;color:${strong ? INK : BODY};${strong ? 'font-weight:600;' : ''}">${escapeHtml(label)}</td><td dir="ltr" style="padding:4px 0;text-align:left;font-size:14px;color:${strong ? INK : BODY};${strong ? 'font-weight:600;' : ''}">${escapeHtml(value)}</td></tr>`
  const rows = [
    order.subtotal != null ? tr('מחיר מחירון', shekel(order.subtotal)) : '',
    ...Object.entries(byType).map(([type, amount]) => tr(type === 'voucher' && studioGift ? 'מתנה מטעם הסטודיו' : DISCOUNT_LABELS[type] || 'הנחה', `-${shekel(amount)}`)),
    tr('סה״כ שולם', shekel(order.total), true),
  ].join('')
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:340px;margin:0 auto;border-top:1px solid #DAD4CB;border-bottom:1px solid #DAD4CB;" data-order-summary>${rows}</table>`, 'padding:8px 0 20px;')
}

export function orderConfirmationEmail({ order, items, lines: quoteLines = [], studioGift = false, contacts = { email: 'studio@petite-dreams.com', instagram: '', facebook: '' } }) {
  const many = items.length > 1
  const support = mailtoLink(contacts.email, `פנייה לתמיכה טכנית | הזמנה מס׳ ${orderRef(order.order_number)}`)
  const inner = [
    row(spacedTitle('YOUR DESIGN JOURNEY'), 'padding:6px 0 0;'),
    row(`<h1 style="margin:14px 0 0;font-size:30px;font-weight:400;color:${INK};">הקסם מתחיל עכשיו.</h1>`),
    row(brandDivider()),
    row(`<p style="margin:0;font-size:16px;line-height:1.7;">תודה שבחרתם ב־Petite Dreams.</p>
<p style="margin:10px 0 0;font-size:16px;line-height:1.7;">${
      many
        ? 'חבילות העיצוב שלכם מוכנות ומחכות לכם באזור האישי. עכשיו אפשר להפוך את ההשראה לחדרים אמיתיים, שהם כולם שלכם.'
        : 'חבילת העיצוב שלכם מוכנה ומחכה לכם באזור האישי. עכשיו אפשר להפוך את ההשראה לחדר אמיתי, שהוא כולו שלכם.'
    }</p>`, 'padding:0 0 24px;'),
    ...items.map((item) => packageCard(item, order.order_number)),
    orderSummaryHtml(order, quoteLines, { studioGift }),
    row(brandButton(`${siteUrl()}/account`, 'כניסה לאזור האישי ←'), 'padding:0;'),
    row(`<p style="margin:0;font-size:13px;color:${MUTED};">${many ? 'חבילות העיצוב שלכם זמינות' : 'חבילת העיצוב שלכם זמינה'} עבורכם ללא הגבלת זמן.</p>`, 'padding:12px 0 0;'),
    infoStrip(),
    ellaStrip(),
    row(`<p style="margin:0;font-size:16px;line-height:1.7;">מאחלים לכם רגעים קטנים של יצירה והשראה,</p><p style="margin:4px 0 0;font-size:16px;color:#8B6A3E;">צוות Petite Dreams</p>`, 'padding:28px 0 0;'),
    hr(),
    row(`<p style="margin:0;font-size:13px;color:${MUTED};">נתקלתם בבעיה טכנית? נשמח לסייע.</p>
<p style="margin:6px 0 0;"><a href="${escapeHtml(support)}" style="font-size:13px;color:${INK};text-decoration:underline;">יצירת קשר</a>
&nbsp;<a href="${escapeHtml(support)}" style="text-decoration:none;"><img src="${asset('/assets/email/mail.png')}" alt="מייל" width="16" height="16" style="border:0;vertical-align:middle;"></a></p>`, 'padding:16px 0 0;'),
    socialIcons(contacts),
    row(`<p dir="ltr" style="margin:0;font-size:12px;letter-spacing:1px;color:${MUTED};">© Petite Dreams</p>`, 'padding:12px 0 0;'),
  ].join('\n')
  const lines = items.map((item) => `• ${namesList(item.children) ? `החדר של ${namesList(item.children)} — ` : ''}${themeLine(item)}`).join('\n')
  return {
    subject: 'הקסם מתחיל עכשיו! חבילת העיצוב שלכם מוכנה.',
    html: brandLayout(inner, { preheader: 'תודה שבחרתם ב־Petite Dreams. החבילה מחכה לכם באזור האישי.' }),
    text: `הקסם מתחיל עכשיו.\nתודה שבחרתם ב־Petite Dreams.\n\n${lines}\nהזמנה מס׳ ${orderRef(order.order_number)}\n\nכניסה לאזור האישי: ${siteUrl()}/account\n\nצוות Petite Dreams\nיצירת קשר: ${contacts.email}`,
    replyTo: contacts.email,
  }
}

/** The voucher card as it appears in emails — the same vertical card the buyer saw in the preview. */
export function voucherCardHtml(voucher) {
  const message = String(voucher.personal_message || '').trim() || 'כי לכל ילד מגיע מקום משלו לחלום, לדמיין ולגדול בו.'
  const count = Number(voucher.packages_count) || 1
  return `<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" bgcolor="#FBF7F1" style="max-width:340px;margin:0 auto;background:#FBF7F1;box-shadow:0 8px 24px rgba(60,56,52,.12);">
<tr><td style="padding:10px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #B9A895;">
<tr><td style="padding:22px 0 0;text-align:center;"><img src="${asset('/assets/logo-designed-to-grow.png')}" alt="Petite Dreams" width="150" style="width:150px;height:auto;border:0;"></td></tr>
<tr><td style="padding:12px 0 0;"><img src="${asset('/assets/gift/ribbon.png')}" alt="" width="318" style="display:block;width:100%;height:auto;border:0;"></td></tr>
<tr><td style="padding:16px 20px 22px;text-align:center;font-family:${FONT};color:${INK};">
<p style="margin:0;font-size:26px;">שובר מתנה</p>
<p style="margin:4px 0 0;font-size:13px;color:${MUTED};">מתנה קטנה, חלומות גדולים.</p>
<p style="margin:12px 0 0;color:#8B6A3E;font-size:12px;">&#10022;</p>
<p style="margin:10px 0 0;font-size:18px;">${escapeHtml(toRecipientLabel(voucher.recipient_names))},</p>
<p style="margin:10px 0 0;font-size:14px;line-height:1.75;color:${BODY};">${nl2br(message)}</p>
${String(voucher.giver_name || '').trim() ? `<p style="margin:10px 0 0;font-size:15px;">${nl2br(String(voucher.giver_name).trim())}</p>` : ''}
<p style="margin:18px 0 0;font-size:13px;color:${BODY};">${count === 1 ? 'חבילת עיצוב אחת לחדר ילדים' : `${count} חבילות עיצוב לחדרי ילדים`}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#EFE7DC" style="margin-top:14px;background:#EFE7DC;"><tr><td style="padding:10px;text-align:center;">
<p style="margin:0;font-size:12px;color:${MUTED};">קוד מימוש</p>
<p dir="ltr" style="margin:2px 0 0;font-size:20px;letter-spacing:3px;color:${INK};">${escapeHtml(voucher.code)}</p>
</td></tr></table>
<img src="${voucherQrUrl(voucher.code)}" alt="קוד QR למימוש השובר" width="120" height="120" style="margin-top:14px;border:0;background:#FFFFFF;padding:5px;">
${voucherValidUntil(voucher) ? `<p style="margin:8px 0 0;font-size:12px;color:${MUTED};">תוקף למימוש השובר: עד <span dir="ltr">${voucherValidUntil(voucher)}</span></p>` : ''}
<p dir="ltr" style="margin:8px 0 0;font-size:11.5px;letter-spacing:1px;color:${MUTED};">petite-dreams.com</p>
</td></tr></table>
</td></tr></table>`
}

const GIFT_BROWN = '#7A5F44'
const GIFT_FONT = 'Arial,Helvetica,sans-serif'

/** "17.12.2028": the last day the voucher can be used, by the date on its own record. */
export function voucherValidUntil(voucher) {
  const date = voucherExpiry(voucher)
  if (!date) return ''
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(date).map((p) => [p.type, p.value]))
  return `${part.day}.${part.month}.${part.year}`
}

/** Meet Ella inside the gift emails (Gift Journey V6): the two-line mark, a divider, the role, and one sentence. */
function giftElla(sentence) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="#FAF8F4" style="background:#FAF8F4;color:#403B35;" dir="rtl"><tr><td style="padding:13px 16px 5px;">
<table role="presentation" align="center" cellpadding="0" cellspacing="0" dir="rtl"><tr>
<td dir="ltr" style="text-align:left;border-left:1px solid #9A846D;padding:1px 13px 1px 14px;color:#795F46;"><div style="font:11px ${GIFT_FONT};letter-spacing:3px;">MEET</div><div style="font:27px Georgia,serif;">Ella</div></td>
<td dir="rtl" style="font:14px/1.4 ${GIFT_FONT};text-align:right;padding:0 13px;color:#403B35;">מעצבת הפנים<br>הדיגיטלית שלכם</td>
</tr></table></td></tr>
<tr><td dir="rtl" style="text-align:center;font:13px/1.55 ${GIFT_FONT};color:#524C44;padding:4px 8px 12px;">${sentence}</td></tr></table>`
}

const giftDocument = ({ title, preheader, background, body }) => `<!doctype html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${title}</title>
<style>@media only screen and (max-width:480px){.pad{padding-left:22px!important;padding-right:22px!important}.headline{font-size:27px!important}}</style></head>
<body style="margin:0;padding:0;background:${background};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
${body}
</body></html>`

/** To the person receiving the gift: a festive invitation to open it (approved V6). No message, code, price or payment details. */
export function voucherRecipientEmail(voucher, _template, contacts = { email: 'studio@petite-dreams.com' }) {
  const giver = String(voucher.giver_name || '').trim()
  const url = voucherRedeemUrl(voucher.code)
  const line = '<td width="54" style="width:54px;border-bottom:1px solid #A9A393;font-size:0;">&nbsp;</td>'
  const body = `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="#EEEBE5" style="background:#EEEBE5;"><tr><td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" width="600" bgcolor="#FCFBF8" style="width:100%;max-width:600px;background:#FCFBF8;text-align:center;direction:rtl;font-family:${GIFT_FONT};color:#3B3834;">
<tr><td bgcolor="#FFFFFF" style="padding:24px 20px 17px;background:#FFFFFF;border-bottom:1px solid #E8E1D8;"><a href="${siteUrl()}/" style="text-decoration:none;"><img src="${asset('/assets/logo-designed-to-grow.png')}" alt="Petite Dreams — Designed to Grow" width="160" style="display:block;width:160px;height:auto;margin:auto;border:0;"></a></td></tr>
<tr><td class="pad" style="padding:26px 34px 13px;">
<p dir="ltr" style="font-size:11px;letter-spacing:3.8px;color:${GIFT_BROWN};margin:0 0 12px;">A GIFT FOR YOU</p>
<h1 class="headline" style="font-size:30px;font-weight:500;line-height:1.3;margin:0 0 13px;color:#3B3834;">מתנה קטנה, חלומות גדולים.</h1>
<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:0 auto 18px;"><tr>${line}<td style="font:18px Georgia,serif;color:#8A6C4C;padding:0 10px;line-height:18px;">&#10022;</td>${line}</tr></table>
<p style="font-size:19px;font-weight:bold;line-height:1.5;margin:0 0 7px;">איזו הפתעה מרגשת!</p>
<p style="font-size:17px;line-height:1.55;margin:0 0 9px;">קיבלתם מתנה מיוחדת${giver ? ` מאת<br><strong>${escapeHtml(giver)}</strong>` : ''}</p>
</td></tr>
<tr><td bgcolor="#E1D8CE" style="background:#E1D8CE;"><a href="${escapeHtml(url)}" style="text-decoration:none;"><img src="${asset('/assets/email/gift-voucher.jpg')}" alt="כרטיס מתנה Petite Dreams בגוון שנהב עם סרט פשתן" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;"></a></td></tr>
<tr><td style="padding:12px 24px 16px;">${giftElla('הכוונה דיגיטלית ליישום העיצוב בבית. כלולה במתנה.')}</td></tr>
<tr><td class="pad" style="padding:22px 34px 25px;"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td align="center" bgcolor="${GIFT_BROWN}" style="background:${GIFT_BROWN};"><a href="${escapeHtml(url)}" style="display:block;padding:15px 12px;line-height:1.3;font-size:17px;color:#FFFFFF;text-decoration:none;font-weight:500;">לפתיחת המתנה &nbsp;←</a></td></tr></table></td></tr>
<tr><td class="pad" style="padding:20px 34px 25px;">
<p style="font-size:14px;line-height:1.65;margin:0 0 12px;"><strong>יש שאלות?</strong> נשמח לעזור.<br><a href="${escapeHtml(mailtoLink(contacts.email, 'שאלה לגבי שובר מתנה'))}" style="text-decoration:underline;color:${GIFT_BROWN};">יצירת קשר</a></p>
<div style="height:1px;background:#DCD4CB;margin:0 0 14px;font-size:0;line-height:1px;">&nbsp;</div>
<p dir="ltr" style="font-size:11px;letter-spacing:2px;color:#75695D;margin:0;">© Petite Dreams</p>
</td></tr></table></td></tr></table>`
  return {
    subject: 'מתנה מיוחדת מחכה לכם | Petite Dreams',
    html: giftDocument({ title: 'מתנה מחכה לכם | Petite Dreams', preheader: giver ? `מחכה לכם מתנה מיוחדת מאת ${giver}.` : 'מחכה לכם מתנה מיוחדת.', background: '#EEEBE5', body }),
    text: `מתנה קטנה, חלומות גדולים.\nאיזו הפתעה מרגשת! קיבלתם מתנה מיוחדת${giver ? ` מאת ${giver}` : ''}.\nMeet Ella, מעצבת הפנים הדיגיטלית שלכם: הכוונה דיגיטלית ליישום העיצוב בבית. כלולה במתנה.\n\nלפתיחת המתנה: ${url}\n\nיש שאלות? ${contacts.email}\n© Petite Dreams`,
    replyTo: contacts.email,
  }
}

/** To the buyer: the approved V6 confirmation — what was bought, until when it can be used, and how to pass it on. */
export function voucherBuyerEmail(voucher, { orderNumber, total, shareText }, contacts = { email: 'studio@petite-dreams.com' }) {
  const url = voucherRedeemUrl(voucher.code)
  const direct = voucher.delivery_method === 'email'
  const packages = packagesPhrase(Number(voucher.packages_count) || 1)
  const validUntil = voucherValidUntil(voucher)
  const delivery = direct
    ? 'שובר המתנה נשלח למקבלי המתנה במייל. תוכלו גם לשתף אותו באופן אישי בוואטסאפ.'
    : 'שובר המתנה שלכם מוכן! תוכלו לשתף אותו בוואטסאפ או באמצעות קישור אישי, בזמן שתבחרו.'
  const phone = String(voucher.recipient_phone || '').replace(/\D/g, '').replace(/^0/, '972')
  const whatsapp = `https://wa.me/${phone}?text=${encodeURIComponent(shareText || `מתנה קטנה, חלומות גדולים!\n${url}`)}`
  const cell = 'padding:5px 8px;font-size:14px;line-height:1.5;color:#514740;'
  const detail = (label, value) => `<tr><td style="${cell}text-align:right;">${label}</td><td style="${cell}text-align:left;">${value}</td></tr>`
  const cta = (href, label, filled) =>
    `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 9px;"><tr><td align="center" ${filled ? 'bgcolor="#87715E"' : ''} style="${filled ? 'background:#87715E;' : ''}border:1px solid #87715E;"><a href="${escapeHtml(href)}" style="display:block;padding:11px 10px;font-size:15px;line-height:1.3;color:${filled ? '#FFFFFF' : '#5C4A3D'};text-decoration:none;">${label}</a></td></tr></table>`
  const rule = (margin) => `<div style="height:1px;background:#D9D3C7;margin:${margin};font-size:0;line-height:1px;">&nbsp;</div>`
  const body = `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="#EEE9E3" style="background:#EEE9E3;"><tr><td align="center" style="padding:18px 19px 24px;">
<table role="presentation" cellpadding="0" cellspacing="0" width="560" bgcolor="#FBFAF6" style="width:100%;max-width:560px;background:#FBFAF6;border:1px solid #DDD6C8;text-align:center;direction:rtl;font-family:${GIFT_FONT};color:#514740;">
<tr><td class="pad" style="padding:25px 34px 4px;">
<a href="${siteUrl()}/" style="text-decoration:none;"><img src="${asset('/assets/logo-designed-to-grow.png')}" alt="Petite Dreams — Designed to Grow" width="184" style="display:block;width:184px;height:auto;margin:0 auto;border:0;"></a>
${rule('18px 0 20px')}
<p dir="ltr" style="font-size:10px;letter-spacing:2.2px;color:#5C4A3D;margin:0 0 8px;">A GIFT TO REMEMBER</p>
<h1 style="font-size:25px;font-weight:400;line-height:1.35;margin:0 0 9px;color:#514740;">המתנה שלכם מוכנה!</h1>
<p style="font-size:14.5px;line-height:1.6;margin:0 0 22px;">תודה שבחרתם להעניק מתנה שתמשיך ללוות את המשפחה גם כשהילדים גדלים.</p>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid #DDDACB;" dir="rtl">
<tr><td colspan="2" style="padding:11px 10px;font-size:14.5px;line-height:1.4;font-weight:bold;text-align:center;border-bottom:1px solid #DDDACB;color:#514740;">פרטי המתנה</td></tr>
${detail('מקבלי המתנה', escapeHtml(voucher.recipient_names))}
${detail('המתנה שנרכשה', packages)}
${validUntil ? detail('תוקף למימוש', `<span dir="ltr">${validUntil}</span>`) : ''}
<tr><td style="${cell}text-align:right;border-top:1px solid #DDDACB;">סה״כ שולם</td><td style="${cell}text-align:left;border-top:1px solid #DDDACB;font-weight:bold;">${escapeHtml(shekel(total))}</td></tr>
</table>
<p style="font-size:14.5px;line-height:1.6;margin:21px 0 10px;">${delivery}</p>
</td></tr>
<tr><td>${giftElla('הכוונה דיגיטלית ליישום העיצוב בבית, כחלק מהמועדון.')}</td></tr>
<tr><td class="pad" style="padding:6px 34px 26px;">
${cta(url, 'לצפייה בשובר המתנה', true)}
${cta(whatsapp, 'שיתוף בוואטסאפ', false)}
${rule('22px 0 16px')}
<p style="font-size:12px;line-height:1.6;margin:0 0 11px;">המסמך החשבונאי יישלח אליכם במייל נפרד באמצעות מערכת Cardcom.</p>
<p style="font-size:12px;line-height:1.6;margin:0;">לשאלות נוספות אנחנו כאן בשבילכם.<br><a href="${escapeHtml(mailtoLink(contacts.email, `שובר מתנה | הזמנה מס׳ ${orderRef(orderNumber)}`))}" style="text-decoration:underline;color:#7A6552;">יצירת קשר</a></p>
</td></tr></table></td></tr></table>`
  return {
    subject: `אישור רכישת שובר מתנה | הזמנה מס׳ ${orderRef(orderNumber)}`,
    html: giftDocument({ title: 'המתנה שלכם מוכנה | Petite Dreams', preheader: 'המתנה שלכם מוכנה!', background: '#EEE9E3', body }),
    text: `המתנה שלכם מוכנה!\nמקבלי המתנה: ${voucher.recipient_names}\nהמתנה שנרכשה: ${packages}\n${validUntil ? `תוקף למימוש: ${validUntil}\n` : ''}סה״כ שולם: ${shekel(total)}\nהזמנה מס׳ ${orderRef(orderNumber)}\n\n${delivery}\nהמתנה כוללת גם Meet Ella, מעצבת הפנים הדיגיטלית, עם הכוונה דיגיטלית ליישום העיצוב בבית.\n\nלצפייה בשובר המתנה: ${url}\n\nשאלות? ${contacts.email}`,
    replyTo: contacts.email,
  }
}
