import test from 'node:test'
import assert from 'node:assert/strict'
import { quoteOrder, defaultVoucherPrice, commissionFor } from '../src/lib/pricing.js'

test('single room pays full price', () => {
  const q = quoteOrder({ roomCount: 1, roomPrice: 660 })
  assert.equal(q.total, 660)
  assert.equal(q.discountTotal, 0)
})

test('extra rooms in the same order get 15% off', () => {
  const q = quoteOrder({ roomCount: 3, roomPrice: 660 })
  assert.deepEqual(q.lines.map((l) => l.price), [660, 561, 561])
  assert.deepEqual(q.lines.map((l) => l.discountType), ['', 'sibling', 'sibling'])
  assert.equal(q.total, 1782)
})

test('a new design for a room the customer already owns gets 10% off, even as the only room', () => {
  const single = quoteOrder({ roomCount: 1, roomPrice: 660, upgradeIndexes: [0] })
  assert.equal(single.total, 594)
  assert.equal(single.lines[0].discountType, 'upgrade')

  // In a multi-room order the larger discount wins, never both.
  const mixed = quoteOrder({ roomCount: 2, roomPrice: 660, upgradeIndexes: [1] })
  assert.deepEqual(mixed.lines.map((l) => l.price), [660, 561])
  assert.deepEqual(mixed.lines.map((l) => l.discountType), ['', 'sibling'])
})

test('a real additional room for a returning customer gets 5% off; upgrades keep 10%', () => {
  const q = quoteOrder({ roomCount: 1, roomPrice: 540, returningCustomer: true })
  assert.equal(q.total, 513)
  assert.equal(q.lines[0].discountType, 'returning')
  const up = quoteOrder({ roomCount: 1, roomPrice: 540, returningCustomer: true, upgradeIndexes: [0] })
  assert.equal(up.total, 486)
  const two = quoteOrder({ roomCount: 2, roomPrice: 540, returningCustomer: true })
  assert.deepEqual(two.lines.map((l) => l.price), [513, 459])
})

test('upgrade discount does not stack with a coupon', () => {
  const q = quoteOrder({ roomCount: 1, roomPrice: 660, upgradeIndexes: [0], couponPercent: 30 })
  assert.equal(q.total, 462)
  assert.equal(q.lines[0].discountType, 'coupon')
})

test('coupon never stacks with the extra-room discount — best one wins', () => {
  const small = quoteOrder({ roomCount: 2, roomPrice: 660, couponPercent: 10 })
  assert.deepEqual(small.lines.map((l) => l.price), [594, 561])
  assert.deepEqual(small.lines.map((l) => l.discountType), ['coupon', 'sibling'])

  const big = quoteOrder({ roomCount: 2, roomPrice: 660, couponPercent: 30 })
  assert.deepEqual(big.lines.map((l) => l.price), [462, 462])
  assert.ok(big.couponApplied)
})

test('voucher pays for the most expensive rooms first', () => {
  const q = quoteOrder({ roomCount: 3, roomPrice: 660, voucherPackages: 1 })
  assert.equal(q.lines[0].paidByVoucher, true)
  assert.equal(q.voucherPackagesUsed, 1)
  assert.equal(q.total, 1122)
})

test('voucher larger than the order only uses what is needed', () => {
  const q = quoteOrder({ roomCount: 2, roomPrice: 660, voucherPackages: 3 })
  assert.equal(q.voucherPackagesUsed, 2)
  assert.equal(q.total, 0)
})

test('voucher + coupon: coupon applies only to the paid rooms', () => {
  const q = quoteOrder({ roomCount: 2, roomPrice: 660, voucherPackages: 1, couponPercent: 10 })
  assert.deepEqual(q.lines.map((l) => l.discountType), ['voucher', 'sibling'])
  assert.equal(q.total, 561)
})

test('voucher default price matches buying that many rooms', () => {
  assert.equal(defaultVoucherPrice(1, 660), 660)
  assert.equal(defaultVoucherPrice(3, 660), 1782)
})

test('commission is a percent of the amount actually paid', () => {
  assert.equal(commissionFor(561, 10), 56.1)
  assert.equal(commissionFor(0, 10), 0)
})

test('QA-04: the confirmation email shows each server discount and the total (486 / 513 / 459)', async () => {
  const { orderSummaryHtml } = await import('../src/lib/email.js')
  const { quoteOrder } = await import('../src/lib/pricing.js')
  const two = quoteOrder({ roomCount: 2, returningCustomer: true })
  const html = orderSummaryHtml({ subtotal: two.subtotal, total: two.total }, two.lines)
  assert.match(html, /הטבת חדר נוסף \(5%\)/)
  assert.match(html, /הנחת חדר נוסף באותה הזמנה \(15%\)/)
  assert.match(html, /972/)
  const up = quoteOrder({ roomCount: 1, upgradeIndexes: [0] })
  assert.match(orderSummaryHtml({ subtotal: up.subtotal, total: up.total }, up.lines), /עיצוב מחדש לחדר קיים \(10%\)[\s\S]*486/)
})
