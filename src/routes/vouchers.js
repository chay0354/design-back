import { Router } from 'express'
import QRCode from 'qrcode'
import { optionalUser, requireUser } from '../lib/auth.js'
import { getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { HttpError, isEmail, requireString, route } from '../lib/http.js'
import { newVoucherCode, normalizeCode } from '../lib/codes.js'
import { voucherExpiry, voucherProblem } from '../lib/commerce.js'
import { charge } from '../lib/payments.js'
import { MAX_VOUCHER_PACKAGES, getSetting, getVoucherPrice } from '../lib/settings.js'
import {
  emailConfigured,
  escapeHtml,
  receivedPackagesLine,
  sendEmail,
  siteUrl,
  voucherBuyerEmail,
  voucherRecipientEmail,
  siteContacts,
  voucherRedeemUrl,
  voucherValidUntil,
} from '../lib/email.js'

const router = Router()
const CODE_RE = /^PD-[A-Z0-9]{4,12}$/

export function whatsappText(voucher) {
  const lines = [
    '🎁 מתנה קטנה, חלומות גדולים!',
    '',
    `${voucher.recipient_names} היקרים,`,
    '',
    voucher.giver_name ? `מחכה לכם מתנה מיוחדת מ${voucher.giver_name}! ♡` : 'מחכה לכם מתנה מיוחדת! ♡',
    '',
    `${receivedPackagesLine(voucher.recipient_names, voucher.packages_count)} מבית Petite Dreams.`,
    'מקום קטן לחלומות גדולים, לדמיון ולזיכרונות יפים. ✨',
    '',
  ]
  if (voucher.personal_message) lines.push(voucher.personal_message, '')
  lines.push('🎁 למימוש המתנה:', shareUrl(voucher.code), '', `קוד השובר: ${voucher.code}`)
  const until = voucherValidUntil(voucher)
  if (until) lines.push(`בתוקף עד ${until}`)
  // The signature exactly as typed, with nothing added to it (Hagar).
  if (voucher.giver_name) lines.push('', voucher.giver_name)
  return lines.join('\n')
}

/** Share link that renders a designed WhatsApp preview, then forwards to the redeem page. */
export function shareUrl(code) {
  return `${siteUrl()}/api/g/${encodeURIComponent(code)}`
}

/** A gift from the studio itself: nobody paid for it, and it is never counted with the sold vouchers. */
export const isStudioGift = (voucher) => voucher?.source === 'studio'

/** Issues free packages as a voucher with a unique code (admin only). The recipient redeems it like any gift. */
export async function issueStudioGift({ packagesCount, recipientNames, recipientEmail = '', personalMessage = '', internalNote = '', validUntil = null, giverName }) {
  const fields = {
    source: 'studio',
    packages_count: packagesCount,
    price_paid: 0,
    payment_provider: 'studio',
    recipient_names: recipientNames,
    recipient_email: recipientEmail,
    delivery_method: recipientEmail ? 'email' : 'self',
    giver_name: giverName || 'Petite Dreams',
    personal_message: personalMessage,
    internal_note: internalNote,
    ...(validUntil ? { valid_until: validUntil } : {}),
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { data, error } = await getAdmin().from('gift_vouchers').insert({ ...fields, code: newVoucherCode() }).select('*').single()
    if (!error) return data
    if (['PGRST204', '42703'].includes(error.code)) throw new HttpError(409, 'צריך קודם להריץ את עדכון מסד הנתונים (מיגרציה 20261229000000)')
    if (error.code !== '23505') throw error
  }
  throw new HttpError(500, 'Could not create a unique voucher code')
}

export function buyerView(voucher) {
  return {
    id: voucher.id,
    code: voucher.code,
    packagesCount: voucher.packages_count,
    packagesRedeemed: voucher.packages_redeemed,
    recipientNames: voucher.recipient_names,
    recipientEmail: voucher.recipient_email,
    recipientPhone: voucher.recipient_phone,
    giverName: voucher.giver_name,
    personalMessage: voucher.personal_message,
    deliveryMethod: voucher.delivery_method,
    status: voucher.status,
    redeemUrl: voucherRedeemUrl(voucher.code),
    shareUrl: shareUrl(voucher.code),
    whatsappText: whatsappText(voucher),
    createdAt: voucher.created_at,
    validUntil: voucherExpiry(voucher)?.toISOString() ?? null,
    problem: voucherProblem(voucher),
  }
}

export async function deliverVoucher(voucher, { orderNumber, total, resend = false }) {
  const template = await getSetting('gift_voucher_email')
  const contacts = await siteContacts()
  const results = {}
  const configured = emailConfigured()
  // One send per voucher and recipient; a resend clicked twice within a minute goes out once.
  const keyFor = (role) => (resend ? `voucher-resend:${voucher.id}:${role}:${Math.floor(Date.now() / 60000)}` : `voucher:${voucher.id}:${role}`)

  // Direct delivery: the gift goes to the recipients, without a price. Self delivery: nothing is sent to them.
  const direct = voucher.delivery_method === 'email'
  if (direct && isEmail(voucher.recipient_email)) {
    results.recipient = await sendEmail({ to: voucher.recipient_email, ...voucherRecipientEmail(voucher, template, contacts), idempotencyKey: keyFor('recipient') })
  }

  // The confirmation with the price is only for the buyer. A resend repeats the gift itself: to the recipients on
  // direct delivery, and to the buyer (whose email carries the voucher) on self delivery.
  if (voucher.buyer_email && (!resend || !direct)) {
    let number = orderNumber
    if (!number) {
      const order = unwrap(await getAdmin().from('orders').select('order_number').eq('purchased_voucher_id', voucher.id).maybeSingle())
      number = order?.order_number ?? ''
    }
    results.buyer = await sendEmail({
      to: voucher.buyer_email,
      ...voucherBuyerEmail(voucher, { orderNumber: number, total: total ?? Number(voucher.price_paid), shareText: whatsappText(voucher) }, contacts),
      idempotencyKey: keyFor('buyer'),
    })
  }

  // The gift counts as sent only when it reached whoever should hold it.
  const emailed = Boolean((direct ? results.recipient : results.buyer)?.sent)
  // WhatsApp/self can complete without email; pure email delivery stays pending until a send succeeds.
  if (emailed || voucher.delivery_method === 'whatsapp' || voucher.delivery_method === 'self') {
    const status = voucher.status === 'pending_send' ? 'sent' : voucher.status
    unwrap(
      await getAdmin()
        .from('gift_vouchers')
        .update({ status, sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', voucher.id),
    )
    voucher.status = status
  }
  return {
    ...results,
    emailConfigured: configured,
    emailed,
    recipientEmailed: Boolean(results.recipient?.sent),
    buyerEmailed: Boolean(results.buyer?.sent),
  }
}

router.get(
  '/prices',
  route(async (_req, res) => {
    const prices = {}
    for (let count = 1; count <= MAX_VOUCHER_PACKAGES; count += 1) prices[count] = await getVoucherPrice(count)
    res.json({ maxPackages: MAX_VOUCHER_PACKAGES, prices })
  }),
)

router.post(
  '/',
  // Gift buyers usually have no personal area: buying a voucher does not need an account (Hagar, 23.12).
  optionalUser,
  route(async (req, res) => {
    const body = req.body || {}
    const typedBuyerEmail = String(body.buyerEmail || '').trim().toLowerCase()
    const buyerEmail = isEmail(typedBuyerEmail) ? typedBuyerEmail : req.user?.email || ''
    if (!isEmail(buyerEmail)) throw new HttpError(400, 'יש למלא כתובת מייל תקינה של הרוכש')
    const packagesCount = Number.parseInt(body.packagesCount, 10)
    if (!Number.isInteger(packagesCount) || packagesCount < 1 || packagesCount > MAX_VOUCHER_PACKAGES) {
      throw new HttpError(400, 'Invalid packagesCount')
    }
    // Both gift confirmations (self-implementation + terms) are required, as on a regular order.
    const consents = (Array.isArray(body.acceptedConsents) ? body.acceptedConsents : []).filter((t) => typeof t === 'string' && t.trim())
    if (body.acceptedTerms !== true || consents.length < 2) {
      throw new HttpError(400, 'יש לסמן את שני האישורים כדי להשלים את ההזמנה')
    }
    const deliveryMethod = ['email', 'whatsapp', 'self'].includes(body.deliveryMethod) ? body.deliveryMethod : 'email'
    const recipientEmail = requireString(body.recipientEmail, 'recipientEmail', { max: 200, optional: true })
    if (deliveryMethod === 'email' && !isEmail(recipientEmail)) {
      throw new HttpError(400, 'כתובת המייל של מקבל המתנה אינה תקינה')
    }
    const recipientPhone = requireString(body.recipientPhone, 'recipientPhone', { max: 30, optional: true })
    const fields = {
      recipient_names: requireString(body.recipientNames, 'recipientNames', { max: 200 }),
      // On self delivery the gift goes to the buyer only, so an address typed before switching is not kept.
      recipient_email: deliveryMethod === 'email' ? recipientEmail.toLowerCase() : '',
      recipient_phone: recipientPhone.replace(/[^\d+]/g, ''),
      giver_name: requireString(body.giverName, 'giverName', { max: 120 }),
      personal_message: requireString(body.personalMessage, 'personalMessage', { max: 600, optional: true }),
      buyer_name:
        requireString(body.buyerName, 'buyerName', { max: 120, optional: true }) || req.user?.name || String(body.giverName || '').trim().slice(0, 120),
      // The buyer's email from the gift form (V15) receives the confirmation and invoice; else the account email.
      buyer_email: buyerEmail,
      buyer_user_id: req.user?.id ?? null,
      delivery_method: deliveryMethod,
      packages_count: packagesCount,
    }

    const price = await getVoucherPrice(packagesCount)
    const payment = await charge({
      amount: price,
      description: `Petite Dreams gift voucher — ${packagesCount} package(s)`,
      customerEmail: buyerEmail,
    })

    const db = getAdmin()
    let voucher = null
    for (let attempt = 0; attempt < 5 && !voucher; attempt += 1) {
      const { data, error } = await db
        .from('gift_vouchers')
        .insert({
          ...fields,
          code: newVoucherCode(),
          price_paid: price,
          payment_provider: payment.provider,
          payment_reference: payment.reference,
        })
        .select('*')
        .single()
      if (!error) voucher = data
      else if (error.code !== '23505') throw error
    }
    if (!voucher) throw new HttpError(500, 'Could not create a unique voucher code')

    const order = unwrap(
      await db
        .from('orders')
        .insert({
          user_id: req.user?.id ?? null,
          email: buyerEmail,
          kind: 'gift_voucher',
          status: 'paid',
          subtotal: price,
          total: price,
          payment_option: body.paymentOption === 'installments' ? 'installments' : 'full',
          payment_provider: payment.provider,
          payment_reference: payment.reference,
          purchased_voucher_id: voucher.id,
        })
        .select('order_number')
        .single(),
    )

    let delivery = {}
    try {
      delivery = await deliverVoucher(voucher, { orderNumber: order.order_number, total: price })
    } catch (err) {
      console.error('[vouchers] delivery failed', err)
      delivery = { error: 'email_failed', emailed: false, emailConfigured: emailConfigured() }
    }

    res.status(201).json({ voucher: buyerView(voucher), orderNumber: order.order_number, delivery })
  }),
)

/**
 * A voucher bought with an account: only that account. Bought as a guest: whoever holds its id (shown only to the
 * buyer on the confirmation screen).
 */
async function buyersVoucher(req) {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return null
  const found = unwrap(await getAdmin().from('gift_vouchers').select('*').eq('id', req.params.id).maybeSingle())
  return found && (!found.buyer_user_id || found.buyer_user_id === req.user?.id) ? found : null
}

/** Gifts this customer started to redeem and that still hold packages: shown in the personal area. */
router.get(
  '/mine',
  requireUser,
  route(async (req, res) => {
    const db = getAdmin()
    const used = unwrap(await db.from('voucher_redemptions').select('voucher_id').eq('user_id', req.user.id).is('reverted_at', null))
    const ids = [...new Set(used.map((row) => row.voucher_id))]
    const vouchers = ids.length ? unwrap(await db.from('gift_vouchers').select('*').in('id', ids)) : []
    res.set('Cache-Control', 'private, no-store')
    res.json({
      vouchers: vouchers
        .filter((v) => !voucherProblem(v))
        .map((v) => ({
          code: v.code,
          packagesCount: v.packages_count,
          packagesRemaining: v.packages_count - v.packages_redeemed,
          giverName: v.giver_name,
          validUntil: voucherExpiry(v)?.toISOString() ?? null,
        })),
    })
  }),
)

/** The buyer can reopen the confirmation page for vouchers they bought. */
router.get(
  '/purchased/:id',
  optionalUser,
  route(async (req, res) => {
    const voucher = await buyersVoucher(req)
    if (!voucher) throw new HttpError(404, 'Voucher not found')
    res.json({ voucher: buyerView(voucher) })
  }),
)

/** Buyer can retry sending the gift email (e.g. after RESEND was configured). */
router.post(
  '/purchased/:id/resend-email',
  optionalUser,
  route(async (req, res) => {
    if (!emailConfigured()) {
      throw new HttpError(503, 'שליחת מיילים עדיין לא הוגדרה בשרת. פנו לתמיכה.')
    }
    // The email goes only to the addresses stored on the voucher.
    const voucher = await buyersVoucher(req)
    if (!voucher) throw new HttpError(404, 'Voucher not found')
    if (voucher.status === 'cancelled') throw new HttpError(409, 'השובר בוטל')
    const delivery = await deliverVoucher(voucher, {
      resend: true,
    })
    if (!delivery.emailed) {
      throw new HttpError(502, 'שליחת המייל נכשלה. נסי שוב בעוד רגע.')
    }
    res.json({ delivery, voucher: buyerView(voucher) })
  }),
)

router.get(
  '/:code/qr.png',
  route(async (req, res) => {
    const code = normalizeCode(req.params.code)
    if (!CODE_RE.test(code)) throw new HttpError(400, 'Invalid code')
    // Only a voucher that was really issued (after its payment) has a QR.
    const issued = unwrap(await getAdmin().from('gift_vouchers').select('id').eq('code', code).maybeSingle())
    if (!issued) throw new HttpError(404, 'Voucher not found')
    const png = await QRCode.toBuffer(voucherRedeemUrl(code), {
      width: 480,
      margin: 2,
      color: { dark: '#3C3834', light: '#FFFFFF' },
    })
    res.setHeader('Content-Type', 'image/png')
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    res.send(png)
  }),
)

/** What the recipient sees on the redeem page. Never exposes the buyer or the price. */
router.get(
  '/:code',
  route(async (req, res) => {
    const code = normalizeCode(req.params.code)
    if (!CODE_RE.test(code)) {
      res.json({ valid: false, reason: 'not_found' })
      return
    }
    const voucher = unwrap(await getAdmin().from('gift_vouchers').select('*').eq('code', code).maybeSingle())
    if (!voucher) {
      res.json({ valid: false, reason: 'not_found' })
      return
    }
    const remaining = voucher.packages_count - voucher.packages_redeemed
    const reason = voucherProblem(voucher)
    res.set('Cache-Control', 'no-store')
    res.json({
      valid: !reason,
      reason,
      code: voucher.code,
      packagesCount: voucher.packages_count,
      packagesRemaining: Math.max(0, remaining),
      recipientNames: voucher.recipient_names,
      giverName: voucher.giver_name,
      personalMessage: voucher.personal_message,
      validUntil: voucherExpiry(voucher)?.toISOString() ?? null,
    })
  }),
)

export const shareRouter = Router()

shareRouter.get(
  '/:code',
  route(async (req, res) => {
    const code = normalizeCode(req.params.code)
    const target = voucherRedeemUrl(code)
    const image = `${siteUrl()}/assets/gift-voucher-og.png`
    const title = '🎁 מחכה לכם מתנה מ־Petite Dreams'
    const description = 'מתנה קטנה, חלומות גדולים — חבילות עיצוב לחדרי הילדים'
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'public, max-age=3600')
    res.send(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${escapeHtml(image)}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:url" content="${escapeHtml(target)}">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0;url=${escapeHtml(target)}">
</head><body><a href="${escapeHtml(target)}">למימוש המתנה</a>
<script>location.replace(${JSON.stringify(target)})</script></body></html>`)
  }),
)

export default router
