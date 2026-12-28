import test from 'node:test'
import assert from 'node:assert/strict'
import { voucherBuyerEmail, voucherRecipientEmail, voucherValidUntil } from '../src/lib/email.js'

const voucher = { code: 'PD-GIFT4827', packages_count: 1, recipient_names: 'דנה <ויובל>', giver_name: 'הגר', recipient_phone: '050-1234567', delivery_method: 'self', created_at: '2026-12-17T10:00:00Z' }

test('the validity date is the one on the voucher record, by Israel time; vouchers sold before keep five years', () => {
  assert.equal(voucherValidUntil({ created_at: '2026-12-28T10:00:00Z', valid_until: '2028-12-28T21:59:59Z' }), '28.12.2028')
  assert.equal(voucherValidUntil({ created_at: '2026-12-17T10:00:00Z' }), '17.12.2031')
  assert.equal(voucherValidUntil({ created_at: '2026-12-31T23:00:00Z' }), '01.01.2032')
  assert.equal(voucherValidUntil({ created_at: 'nope' }), '')
})

test('buyer email: approved details, delivery wording by method, escaped names, WhatsApp share', () => {
  const self = voucherBuyerEmail(voucher, { orderNumber: 1018, total: 540, shareText: 'שלום' })
  for (const part of ['המתנה שלכם מוכנה!', 'פרטי המתנה', 'חבילת עיצוב אחת', '17.12.2031', '540 ₪', 'בזמן שתבחרו', 'דנה &lt;ויובל&gt;', 'לצפייה בשובר המתנה', 'https://wa.me/972501234567?text=']) assert.ok(self.html.includes(part), part)
  assert.match(self.subject, /1018/)
  const direct = voucherBuyerEmail({ ...voucher, delivery_method: 'email', packages_count: 3 }, { orderNumber: 1, total: 1458 })
  assert.ok(direct.html.includes('שובר המתנה נשלח למקבלי המתנה במייל.'))
  assert.ok(direct.html.includes('3 חבילות עיצוב') && direct.html.includes('1,458 ₪'))
})

test('recipient email never shows a price or the voucher code as text', () => {
  const { html, text } = voucherRecipientEmail(voucher, null)
  assert.ok(html.includes('לפתיחת המתנה') && html.includes('<strong>הגר</strong>'))
  assert.ok(!html.includes('₪') && !text.includes('₪'))
  assert.ok(!html.replace(/href="[^"]*"/g, '').includes('PD-GIFT4827'))
})
