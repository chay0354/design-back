import { getAdmin, unwrap } from './supabaseAdmin.js'
import { escapeHtml, sendEmail } from './email.js'

const clip = (v, n = 300) => String(v ?? '').trim().slice(0, n)

/**
 * Shopping V5 §02: "לא הצלחתי למצוא את המוצר – [שם]". One open report per customer, package and item
 * (the unique index makes ten clicks one report); the studio is emailed once, when the report is created.
 */
export async function createProductReport(user, body, { send = sendEmail } = {}) {
  const row = {
    user_id: user.id,
    email: clip(user.email, 200),
    customer_name: clip(body?.customerName, 120),
    package_id: clip(body?.packageId, 200),
    room_key: clip(body?.roomKey, 200),
    item_id: clip(body?.itemId, 400),
    item_name: clip(body?.itemName, 300),
    category: clip(body?.category, 120),
    variant: clip(body?.variant, 300),
    supplier: clip(body?.supplier, 120),
    link: clip(body?.link, 2000),
  }
  if (!row.package_id || !row.item_id || !row.item_name) return { error: 'missing' }
  const db = getAdmin()
  const existing = unwrap(
    await db.from('product_reports').select('id').eq('user_id', row.user_id).eq('package_id', row.package_id).eq('item_id', row.item_id).eq('status', 'open').maybeSingle(),
  )
  if (existing) return { id: existing.id, duplicate: true }
  const { data, error } = await db.from('product_reports').insert(row).select('id').single()
  if (error) {
    // Two clicks at once: the unique index kept one; report it as the same request.
    if (String(error.code) === '23505') return { duplicate: true }
    throw error
  }
  const to = (process.env.ADMIN_EMAIL || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (to.length) {
    const subject = `לא הצלחתי למצוא את המוצר – ${row.item_name}`
    const lines = [
      ['מוצר', row.item_name],
      ['קטגוריה', row.category],
      ['דגם/וריאנט', row.variant],
      ['ספק', row.supplier],
      ['חבילה', row.package_id],
      ['חדר', row.room_key],
      ['מזהה פריט', row.item_id],
      ['קישור קודם', row.link],
      ['לקוח', [row.customer_name, row.email].filter(Boolean).join(' · ')],
    ].filter(([, v]) => v)
    const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:14px;"><p>${escapeHtml(subject)}</p><table>${lines
      .map(([k, v]) => `<tr><td style="padding:3px 8px;color:#777;">${escapeHtml(k)}</td><td style="padding:3px 8px;">${escapeHtml(v)}</td></tr>`)
      .join('')}</table><p>לאחר מציאת הקישור הנכון יש לעדכן את הלקוח במייל.</p></div>`
    try {
      await send({ to, subject, html, text: lines.map(([k, v]) => `${k}: ${v}`).join('\n'), replyTo: row.email || undefined, idempotencyKey: `product-report:${data.id}` })
    } catch (err) {
      console.error('[product-report] email failed', err)
    }
  }
  return { id: data.id, duplicate: false }
}

export async function listProductReports() {
  return unwrap(await getAdmin().from('product_reports').select('*').order('created_at', { ascending: false }).limit(300))
}

export async function markProductReport(id, status) {
  return unwrap(
    await getAdmin()
      .from('product_reports')
      .update({ status: status === 'open' ? 'open' : 'handled', handled_at: status === 'open' ? null : new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single(),
  )
}
